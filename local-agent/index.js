/**
 * JobTrackr Local Browser Agent
 * Runs on the user's Windows laptop and connects to the Vercel-hosted backend.
 * Uses Playwright for browser automation with a dedicated profile.
 *
 * Security:
 * - Never transfers browser cookies or portal passwords to the cloud
 * - Uses short-lived session tokens
 * - Only communicates with the configured backend URL
 * - Restricts access to localhost for control commands
 */

import { chromium } from "playwright";
import axios from "axios";
import WebSocket from "ws";
import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import os from "os";
import { fileURLToPath } from "url";
import { searchLinkedInJobs, applyToLinkedInJob } from "./linkedinAutomation.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({
  path: process.env.JOBTRACKR_ENV_PATH || path.join(__dirname, ".env"),
});

const CONFIG = {
  backendUrl: process.env.BACKEND_URL || "https://j-tracker-tool.vercel.app",
  email: process.env.JOBTRACKR_EMAIL || "",
  password: process.env.JOBTRACKR_PASSWORD || "",
  browserProfilePath: process.env.BROWSER_PROFILE_PATH || path.join(os.homedir(), ".jobtrackr-browser-profile"),
  heartbeatInterval: Number(process.env.HEARTBEAT_INTERVAL) || 30000,
  commandTimeout: Number(process.env.COMMAND_TIMEOUT) || 120000,
  controlPort: Number(process.env.CONTROL_PORT) || 3456,
  chromeDebugPort: Number(process.env.CHROME_DEBUG_PORT) || 9222,
  useExistingChrome: process.env.USE_EXISTING_CHROME !== "false", // default true
};

// ──────────────────────────────────────────────────────────────────────────────
// State
// ──────────────────────────────────────────────────────────────────────────────
let browser = null;
let context = null;
let page = null;
let ws = null;
let sessionId = null;
let sessionToken = null;
let authToken = null; // JWT token for API auth
let agentId = null;
let status = "disconnected";
let currentJob = null;
let heartbeatTimer = null;
let processingTasks = false;
let pollAgain = false;

// ──────────────────────────────────────────────────────────────────────────────
// Utility functions
// ──────────────────────────────────────────────────────────────────────────────
function generateAgentId() {
  return `agent-${os.hostname()}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function log(level, message, meta = {}) {
  const timestamp = new Date().toISOString();
  console.log(`[${timestamp}] [${level.toUpperCase()}] ${message}`, Object.keys(meta).length ? meta : "");
}

// ──────────────────────────────────────────────────────────────────────────────
// Browser management
// ──────────────────────────────────────────────────────────────────────────────
async function launchBrowser() {
  // Try to connect to an existing Chrome instance first
  if (CONFIG.useExistingChrome) {
    try {
      log("info", `Attempting to connect to existing Chrome on port ${CONFIG.chromeDebugPort}...`);
      const cdpUrl = `http://127.0.0.1:${CONFIG.chromeDebugPort}`;
      browser = await chromium.connectOverCDP(cdpUrl);
      const contexts = browser.contexts();
      if (contexts.length > 0) {
        context = contexts[0];
      } else {
        context = await browser.newContext();
      }
      const pages = context.pages();
      page = pages.length > 0 ? pages[0] : await context.newPage();

      // Add anti-detection
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "webdriver", { get: () => undefined });
        window.chrome = { runtime: {} };
      });

      log("info", "Connected to existing Chrome browser");
      log("info", "Using your existing Chrome with all your logins (LinkedIn, Google, etc.)");
      return true;
    } catch (err) {
      log("warn", "Could not connect to existing Chrome on debug port.");
      log("warn", "Your Chrome is probably running WITHOUT --remote-debugging-port=9222");
      log("info", "To use your existing Chrome with all logins, follow these steps:");
      log("info", "  1. Close ALL Chrome windows");
      log("info", "  2. Open Command Prompt and run:");
      log("info", `     "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --remote-debugging-port=${CONFIG.chromeDebugPort}`);
      log("info", "  3. Log into LinkedIn, Naukri, Indeed in that Chrome window");
      log("info", "  4. Run 'npm start' again");
      log("info", "Launching a new Chrome with dedicated profile instead...");
    }
  }

  // Launch new browser with dedicated profile
  log("info", "Launching new browser with dedicated profile");

  // Ensure profile directory exists
  if (!fs.existsSync(CONFIG.browserProfilePath)) {
    fs.mkdirSync(CONFIG.browserProfilePath, { recursive: true });
  }

  try {
    browser = await chromium.launchPersistentContext(CONFIG.browserProfilePath, {
      headless: false, // User wants to see the browser
      channel: "chrome", // Use installed Chrome if available
      args: [
        "--disable-blink-features=AutomationControlled",
        "--disable-features=IsolateOrigins,site-per-process",
        "--no-first-run",
        "--no-default-browser-check",
        "--start-maximized",
        `--remote-debugging-port=${CONFIG.chromeDebugPort}`,
      ],
      viewport: null,
    });

    // Get or create the first page
    const pages = browser.pages();
    page = pages.length > 0 ? pages[0] : await browser.newPage();
    context = browser;

    // Add anti-detection
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => undefined });
      window.chrome = { runtime: {} };
    });

    log("info", "Browser launched successfully");
    log("info", `Chrome remote debugging available on port ${CONFIG.chromeDebugPort}`);
    return true;
  } catch (err) {
    log("error", "Failed to launch browser", { error: err.message });
    return false;
  }
}

async function closeBrowser() {
  if (browser) {
    // Don't close an existing Chrome instance the user was already using
    if (CONFIG.useExistingChrome && browser.isConnected()) {
      try {
        // Check if this is a CDP connection (existing browser)
        const contexts = browser.contexts();
        if (contexts.length > 0 && contexts[0] !== browser) {
          // This is a connected browser, just disconnect
          await browser.close();
          log("info", "Disconnected from existing Chrome (browser left running)");
        } else {
          await browser.close();
          log("info", "Browser closed");
        }
      } catch (err) {
        log("warn", "Error closing browser", { error: err.message });
      }
    } else {
      await browser.close();
      log("info", "Browser closed");
    }
    browser = null;
    context = null;
    page = null;
  }
}

/**
 * Stream live progress + thinking to the backend UI (never calls heartbeat recursively)
 */
async function reportProgress(jobInfo) {
  if (!sessionId || !authToken) return;
  currentJob = { ...(currentJob || {}), ...jobInfo };
  try {
    await axios.patch(
      `${CONFIG.backendUrl}/api/agent/session/progress`,
      { sessionId, currentJob },
      { headers: { Authorization: `Bearer ${authToken}` }, timeout: 10000 }
    );
  } catch (err) {
    // Progress updates are best-effort; never interrupt an application for them.
  }
}

/**
 * Ask the backend AI to answer an unknown application form question from the
 * candidate's real profile. Returns null when the AI is not confident.
 */
async function askAgentQuestion({ question, fieldType, options, jobId }) {
  try {
    const response = await axios.post(
      `${CONFIG.backendUrl}/api/agent/session/answer-question`,
      { question, fieldType, options, jobId },
      { headers: { Authorization: `Bearer ${authToken}` }, timeout: 45000 }
    );
    if (response.data?.confident && response.data.answer) {
      log("info", `AI answered form question "${String(question).slice(0, 60)}" → "${response.data.answer}"`);
      return response.data.answer;
    }
    return null;
  } catch (err) {
    log("warn", `AI question answering failed: ${err.message}`);
    return null;
  }
}

/**
 * Download the selected resume from Cloudinary to a temp file for upload.
 */
async function downloadResumeFile(profile, selectedResumeId) {
  if (!selectedResumeId || !profile?.resumes) return null;
  const resume = profile.resumes.find((r) => String(r._id) === String(selectedResumeId));
  if (!resume) return null;
  if (resume.isDisabled) {
    log("warn", `Selected resume "${resume.originalName || resume.fileName}" is disabled — skipping resume upload`);
    return null;
  }
  if (!resume.cloudinaryUrl) return null;

  const tempDir = os.tmpdir();
  const original = resume.originalName || resume.fileName || "resume.pdf";
  const extMatch = original.match(/\.[a-z0-9]+$/i);
  const ext = extMatch ? extMatch[0] : ".pdf";
  const resumePath = path.join(tempDir, `jobtrackr-resume-${Date.now()}${ext}`);
  const response = await axios.get(resume.cloudinaryUrl, { responseType: "arraybuffer", timeout: 30000 });
  fs.writeFileSync(resumePath, Buffer.from(response.data));
  log("info", `Downloaded resume to ${resumePath}`);
  return resumePath;
}

/**
 * Execute one apply task: loads job + profile, runs the LinkedIn dispatcher
 * (Easy Apply or external company-site apply) and reports the verified result.
 */
async function executeApplyTask(task) {
  const jobId = task.jobId;
  const startedAt = new Date().toISOString();
  let baseInfo = {
    type: "application",
    jobId,
    portal: task.portal,
    url: task.url,
    startedAt,
    progress: 5,
    step: "prepare",
    thought: "Preparing application",
  };

  try {
    log("info", `Executing apply task for job ${jobId} (${task.applyMethod || "auto-detect"})`);

    const jobResponse = await axios.get(`${CONFIG.backendUrl}/api/agent/jobs/${jobId}`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const job = jobResponse.data;

    const profileResponse = await axios.get(`${CONFIG.backendUrl}/api/profile`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const profile = profileResponse.data;

    baseInfo = {
      ...baseInfo,
      jobId: job._id,
      jobTitle: job.title,
      company: job.company,
      portal: job.portal,
      url: job.url,
      applyMethod: job.applyMethod || task.applyMethod || "unknown",
      thought: `Preparing to apply to "${job.title}" at ${job.company || "company"}`,
      step: "prepare",
      progress: 5,
    };
    await reportProgress(baseInfo);

    const resumePath = await downloadResumeFile(profile, job.selectedResumeId);

    let thoughtCount = 0;
    let progressChain = Promise.resolve();
    const queueProgress = (step, thought) => {
      progressChain = progressChain
        .then(() =>
          reportProgress({
            ...baseInfo,
            step: step || "working",
            thought,
            progress: Math.min(92, 10 + thoughtCount * 8),
          })
        )
        .catch(() => {});
    };

    const result = await applyToLinkedInJob(page, job, profile, resumePath, {
      onThought: (thought) => {
        thoughtCount += 1;
        queueProgress(thought.step, thought.message);
      },
      askQuestion: (payload) => askAgentQuestion({ ...payload, jobId: job._id }),
    });
    await progressChain;

    const status = result.status || (result.success ? "SUBMITTED" : "FAILED");
    const finalInfo = {
      ...baseInfo,
      applyMethod: result.applyMethod || baseInfo.applyMethod,
      url: result.applyUrl || job.url,
      step: status === "SUBMITTED" ? "submitted" : status === "MANUAL_ACTION_REQUIRED" ? "manual_action" : "finished",
      thought:
        status === "SUBMITTED"
          ? `Application submitted${result.confirmation ? `: ${result.confirmation}` : ""}`
          : result.error || "Application flow finished",
      progress: 100,
    };
    await reportProgress(finalInfo);

    await axios.post(
      `${CONFIG.backendUrl}/api/agent/session/report-application-result`,
      {
        jobId: job._id,
        status,
        confirmation: status === "SUBMITTED" ? result.confirmation || "Application submitted" : null,
        error: result.error || null,
        thoughts: result.thoughts || [],
        steps: result.steps || [],
        applyMethod: result.applyMethod || job.applyMethod,
        applyUrl: result.applyUrl || job.url,
      },
      { headers: { Authorization: `Bearer ${authToken}` } }
    );

    if (status === "SUBMITTED") {
      log("info", `Application SUBMITTED for "${job.title}"`);
    } else if (status === "MANUAL_ACTION_REQUIRED") {
      log("warn", `Manual action required for "${job.title}": ${result.error || "complete in browser"}`);
    } else {
      log("error", `Application FAILED for "${job.title}": ${result.error || "unknown error"}`);
    }
    if (result.steps?.length) log("info", `Steps: ${result.steps.join(" → ")}`);
  } catch (err) {
    log("error", `Failed to apply: ${err.message}`);
    try {
      await reportProgress({
        ...baseInfo,
        step: "error",
        thought: `Application failed: ${err.message}`,
        progress: 100,
      });
      await axios.post(
        `${CONFIG.backendUrl}/api/agent/session/report-application-result`,
        {
          jobId,
          status: "FAILED",
          error: err.message,
        },
        { headers: { Authorization: `Bearer ${authToken}` } }
      );
    } catch (e) {
      // Ignore reporting errors
    }
  }
}

/**
 * Execute pending tasks from the backend
 */
async function executePendingTasks(tasks) {
  for (const task of tasks) {
    if (task.type === "discover") {
      log("info", `Executing discovery task: ${task.portal} - ${task.keyword} in ${task.location}`);
      try {
        const discoveryInfo = {
          type: "discovery",
          portal: task.portal,
          url: task.url,
          jobTitle: `${task.keyword}${task.location ? ` in ${task.location}` : ""}`,
          company: "",
          startedAt: new Date().toISOString(),
          progress: 10,
          step: "searching",
          thought: `Searching ${task.portal} for "${task.keyword}"${task.location ? ` in ${task.location}` : ""} (Easy Apply + company site jobs)`,
        };
        await reportProgress(discoveryInfo);

        const jobs = await discoverJobsFromPortal(task.portal, task.keyword, task.location, task.maxResults || 20);

        await reportProgress({
          ...discoveryInfo,
          progress: 70,
          step: "processing",
          thought: `Found ${jobs.length} job listing${jobs.length === 1 ? "" : "s"} on ${task.portal}; sending them for AI matching`,
        });

        if (jobs.length > 0) {
          // Report discovered jobs to backend (backend immediately runs match → resume → apply queue)
          const reportResponse = await axios.post(
            `${CONFIG.backendUrl}/api/agent/session/report-jobs`,
            { sessionId, jobs },
            { headers: { Authorization: `Bearer ${authToken}` }, timeout: 180000 }
          );
          log("info", `Reported ${jobs.length} jobs from ${task.portal}`);

          // Backend queued apply tasks into session.pendingTasks. Poll right
          // after this task batch finishes so the apply runs exactly once.
          const queuedTasks = reportResponse.data?.results?.autoPipeline?.application?.queuedTasks || [];
          log("info", `Pipeline result: ${JSON.stringify(reportResponse.data?.results?.autoPipeline?.application || reportResponse.data?.results || {})}`);
          if (queuedTasks.length > 0) {
            log("info", `${queuedTasks.length} apply task(s) queued — will pick them up immediately`);
            pollAgain = true;
          }
        } else {
          log("info", `No jobs found for ${task.keyword} on ${task.portal}`);
          await reportProgress({
            ...discoveryInfo,
            progress: 100,
            step: "done",
            thought: `No jobs found for "${task.keyword}" on ${task.portal}`,
          });
        }
      } catch (err) {
        log("error", `Failed to execute discovery task: ${err.message}`);
      }
    } else if (task.type === "apply") {
      await executeApplyTask(task);
    } else if (task.type === "check-capabilities") {
      log("info", `Checking capabilities for job ${task.jobId}`);
      // Capability checking will be implemented here
    }
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Backend communication
// ──────────────────────────────────────────────────────────────────────────────
async function authenticate() {
  try {
    const response = await axios.post(`${CONFIG.backendUrl}/api/auth/login`, {
      email: CONFIG.email,
      password: CONFIG.password,
    });

    authToken = response.data.token;
    log("info", "Authenticated with backend");
    return authToken;
  } catch (err) {
    log("error", "Authentication failed", { error: err.message });
    return null;
  }
}

async function startSession(authTokenParam, capabilities) {
  try {
    const response = await axios.post(
      `${CONFIG.backendUrl}/api/agent/session/start`,
      { agentId, capabilities },
      { headers: { Authorization: `Bearer ${authTokenParam}` } }
    );

    sessionId = response.data.sessionId;
    sessionToken = response.data.token;
    log("info", "Session started", { sessionId });
    return response.data;
  } catch (err) {
    log("error", "Failed to start session", { error: err.message });
    return null;
  }
}

async function sendHeartbeat() {
  if (!sessionId || processingTasks) return;
  processingTasks = true;

  try {
    const response = await axios.post(
      `${CONFIG.backendUrl}/api/agent/session/heartbeat`,
      { sessionId, currentJob },
      { headers: { Authorization: `Bearer ${authToken}` } }
    );

    // If backend says we should be running but we're not, start the agent
    if (response.data.status === "running" && status !== "running") {
      log("info", "Backend requested agent start, launching browser...");
      await startAgent();
    } else if (response.data.shouldStop) {
      log("info", "Received stop command from backend");
      await stopAgent();
    } else if (response.data.shouldPause) {
      status = "paused";
      log("info", "Agent paused by backend");
    } else if (status === "paused" && !response.data.shouldPause && response.data.status === "running") {
      status = "running";
      log("info", "Agent resumed");
    }

    // Execute pending tasks from the backend
    const pendingTasks = response.data.pendingTasks || [];
    if (pendingTasks.length > 0 && status === "running") {
      log("info", `Received ${pendingTasks.length} pending tasks`);
      await executePendingTasks(pendingTasks);
    }
  } catch (err) {
    log("error", "Heartbeat failed", { error: err.message });
    // Try to reconnect
    if (status !== "disconnected") {
      await reconnect();
    }
  } finally {
    processingTasks = false;
    if (pollAgain) {
      pollAgain = false;
      setTimeout(() => {
        sendHeartbeat().catch(() => {});
      }, 300);
    }
  }
}

async function endSession(reason) {
  if (!sessionId) return;

  try {
    await axios.post(
      `${CONFIG.backendUrl}/api/agent/session/end`,
      { sessionId, reason },
      { headers: { Authorization: `Bearer ${authToken}` } }
    );
    log("info", "Session ended", { reason });
  } catch (err) {
    log("error", "Failed to end session", { error: err.message });
  }

  sessionId = null;
  sessionToken = null;
}

async function reconnect() {
  log("info", "Attempting to reconnect...");
  status = "disconnected";

  // Wait before reconnecting
  await new Promise((resolve) => setTimeout(resolve, 5000));

  await authenticate();
  if (authToken) {
    const capabilities = await getCapabilities();
    const session = await startSession(authToken, capabilities);
    if (session) {
      status = "ready";
      log("info", "Reconnected successfully");
      return true;
    }
  }

  log("error", "Reconnection failed");
  return false;
}

// ──────────────────────────────────────────────────────────────────────────────
// Capabilities detection
// ──────────────────────────────────────────────────────────────────────────────
async function getCapabilities() {
  let playwrightVersion = "unknown";
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "node_modules", "playwright", "package.json"), "utf8"));
    playwrightVersion = pkg.version;
  } catch (err) {
    // Ignore
  }

  return {
    portals: ["naukri", "linkedin", "indeed"],
    maxConcurrentTabs: 3,
    playwrightVersion,
    nodeVersion: process.version,
    os: `${os.type()} ${os.release()}`,
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// Job discovery (runs on local browser)
// ──────────────────────────────────────────────────────────────────────────────
async function discoverJobsFromPortal(portal, keyword, location, maxResults) {
  if (!page) return [];

  log("info", `Discovering jobs on ${portal}`, { keyword, location });

  try {
    switch (portal) {
      case "linkedin":
        return await searchLinkedInJobs(page, keyword, location, maxResults);

      case "naukri":
        // Naukri scraping (to be implemented)
        log("info", "Naukri discovery not yet implemented");
        return [];

      case "indeed":
        // Indeed scraping (to be implemented)
        log("info", "Indeed discovery not yet implemented");
        return [];

      default:
        log("warn", `Unknown portal: ${portal}`);
        return [];
    }
  } catch (err) {
    log("error", `Failed to discover jobs on ${portal}`, { error: err.message });
    return [];
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Control commands (from local HTTP server)
// ──────────────────────────────────────────────────────────────────────────────
import http from "http";

function startControlServer() {
  const server = http.createServer(async (req, res) => {
    // Only allow localhost
    const remoteAddress = req.socket.remoteAddress;
    if (remoteAddress !== "127.0.0.1" && remoteAddress !== "::1" && remoteAddress !== "::ffff:127.0.0.1") {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Access denied" }));
      return;
    }

    if (req.method === "GET" && req.url === "/status") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status, sessionId, agentId, currentJob }));
      return;
    }

    if (req.method === "POST" && req.url === "/start") {
      await startAgent();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, status }));
      return;
    }

    if (req.method === "POST" && req.url === "/stop") {
      await stopAgent();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, status }));
      return;
    }

    if (req.method === "POST" && req.url === "/pause") {
      status = "paused";
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, status }));
      return;
    }

    if (req.method === "POST" && req.url === "/resume") {
      status = "running";
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, status }));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  server.listen(CONFIG.controlPort, "127.0.0.1", () => {
    log("info", `Control server running on http://127.0.0.1:${CONFIG.controlPort}`);
  });
}

// ──────────────────────────────────────────────────────────────────────────────
// Agent lifecycle
// ──────────────────────────────────────────────────────────────────────────────
async function startAgent() {
  if (status === "running") {
    log("info", "Agent already running");
    return;
  }

  log("info", "Starting agent...");

  // Authenticate
  if (!authToken) await authenticate();
  if (!authToken) {
    log("error", "Cannot start without authentication");
    return;
  }

  // Launch browser (if not already running)
  if (!browser) {
    const browserLaunched = await launchBrowser();
    if (!browserLaunched) {
      log("error", "Cannot start without browser");
      return;
    }
  }

  // Keep a heartbeat loop alive even when the agent was started remotely
  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(sendHeartbeat, CONFIG.heartbeatInterval);
  }

  // Update session status to running in the backend
  if (sessionId && authToken) {
    try {
      await axios.patch(
        `${CONFIG.backendUrl}/api/agent/session/status`,
        { sessionId, status: "running" },
        { headers: { Authorization: `Bearer ${authToken}` } }
      );
    } catch (err) {
      log("warn", "Failed to update session status", { error: err.message });
    }
  }

  status = "running";
  log("info", "Agent started successfully", { sessionId });

  // Kick off the first orchestrator cycle (discover → match → select resume → queue apply)
  try {
    const cycleResponse = await axios.post(
      `${CONFIG.backendUrl}/api/agent/run-cycle`,
      {},
      { headers: { Authorization: `Bearer ${authToken}` }, timeout: 120000 }
    );
    const result = cycleResponse.data?.results;
    log("info", "Initial agent cycle started", {
      discoveryTasks: result?.discovery?.tasks?.length ?? result?.discovery?.results?.discovery?.tasks?.length ?? 0,
      queued: result?.application?.submitted ?? 0,
    });
  } catch (err) {
    log("warn", "Failed to trigger initial agent cycle", { error: err.message });
  }

  // Poll for pending tasks shortly after the cycle queues them
  setTimeout(() => {
    sendHeartbeat().catch(() => {});
  }, 1500);
}

async function stopAgent() {
  log("info", "Stopping agent...");

  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  await endSession("Agent stopped by user");

  await closeBrowser();

  status = "stopped";
  log("info", "Agent stopped");
}

// ──────────────────────────────────────────────────────────────────────────────
// Main
// ──────────────────────────────────────────────────────────────────────────────
async function main() {
  log("info", "JobTrackr Local Browser Agent starting...");
  log("info", `Backend URL: ${CONFIG.backendUrl}`);
  log("info", `Browser profile: ${CONFIG.browserProfilePath}`);

  if (!CONFIG.email || !CONFIG.password) {
    log("error", "JOBTRACKR_EMAIL and JOBTRACKR_PASSWORD must be set in .env");
    process.exit(1);
  }

  agentId = generateAgentId();
  log("info", `Agent ID: ${agentId}`);

  // Start control server
  startControlServer();

  // Authenticate and create session
  try {
    await authenticate();
    if (authToken) {
      // Get capabilities
      const capabilities = await getCapabilities();

      // Create a session even when auto-start is disabled, so the dashboard
      // can find it and start the agent remotely.
      const session = await startSession(authToken, capabilities);
      if (session) {
        // Start heartbeat even in "ready" state
        heartbeatTimer = setInterval(sendHeartbeat, CONFIG.heartbeatInterval);
        status = "ready";
        log("info", "Session created. Agent ready for commands from dashboard.");
      }

      // Check auto-start setting
      const settingsResponse = await axios.get(`${CONFIG.backendUrl}/api/agent/settings`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const settings = settingsResponse.data;
      if (settings?.localAgent?.autoStart) {
        log("info", "Auto-start enabled, starting agent...");
        await startAgent();
      } else {
        log("info", "Auto-start disabled. Start from dashboard or control API.");
      }
    }
  } catch (err) {
    log("error", "Failed to initialize agent", { error: err.message });
    status = "ready";
  }

  // Handle graceful shutdown
  process.on("SIGINT", async () => {
    log("info", "Received SIGINT, shutting down...");
    await stopAgent();
    process.exit(0);
  });

  process.on("SIGTERM", async () => {
    log("info", "Received SIGTERM, shutting down...");
    await stopAgent();
    process.exit(0);
  });

  log("info", "Agent initialized. Waiting for commands...");
  log("info", `Control API: http://127.0.0.1:${CONFIG.controlPort}/status`);
}

main().catch((err) => {
  log("error", "Fatal error", { error: err.message });
  process.exit(1);
});