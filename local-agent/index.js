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
import { searchLinkedInJobs } from "./linkedinAutomation.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, ".env") });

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
 * Execute pending tasks from the backend
 */
async function executePendingTasks(tasks) {
  for (const task of tasks) {
    if (task.type === "discover") {
      log("info", `Executing discovery task: ${task.portal} - ${task.keyword} in ${task.location}`);
      try {
        const jobs = await discoverJobsFromPortal(task.portal, task.keyword, task.location, task.maxResults || 20);

        if (jobs.length > 0) {
          // Report discovered jobs to backend
          await axios.post(
            `${CONFIG.backendUrl}/api/agent/session/report-jobs`,
            { sessionId, jobs },
            { headers: { Authorization: `Bearer ${authToken}` } }
          );
          log("info", `Reported ${jobs.length} jobs from ${task.portal}`);
        } else {
          log("info", `No jobs found for ${task.keyword} on ${task.portal}`);
        }
      } catch (err) {
        log("error", `Failed to execute discovery task: ${err.message}`);
      }
    } else if (task.type === "apply") {
      log("info", `Executing apply task for job ${task.jobId}`);
      try {
        // Get job details from backend
        const jobResponse = await axios.get(
          `${CONFIG.backendUrl}/api/agent/jobs/${task.jobId}`,
          { headers: { Authorization: `Bearer ${authToken}` } }
        );
        const job = jobResponse.data;

        // Get candidate profile
        const profileResponse = await axios.get(
          `${CONFIG.backendUrl}/api/profile`,
          { headers: { Authorization: `Bearer ${authToken}` } }
        );
        const profile = profileResponse.data;

        // Get resume path if selected
        let resumePath = null;
        if (job.selectedResumeId && profile.resumes) {
          const resume = profile.resumes.find((r) => String(r._id) === String(job.selectedResumeId));
          if (resume && !resume.isDisabled) {
            // Download resume to temp file
            const fs = await import("fs");
            const path = await import("path");
            const os = await import("os");
            const tempDir = os.tmpdir();
            const resumeFileName = resume.originalName || "resume.pdf";
            resumePath = path.join(tempDir, resumeFileName);
            
            // Download from Cloudinary if URL available
            if (resume.cloudinaryUrl) {
              const response = await axios.get(resume.cloudinaryUrl, { responseType: "arraybuffer" });
              fs.writeFileSync(resumePath, Buffer.from(response.data));
              log("info", `Downloaded resume to ${resumePath}`);
            }
          }
        }

        // Apply using Easy Apply
        const { applyLinkedInEasyApply } = await import("./linkedinAutomation.js");
        const result = await applyLinkedInEasyApply(page, job, profile, resumePath);

        // Report result to backend
        await axios.post(
          `${CONFIG.backendUrl}/api/agent/session/report-application-result`,
          {
            jobId: task.jobId,
            status: result.success ? "SUBMITTED" : "FAILED",
            confirmation: result.success ? "Applied via Easy Apply" : null,
            error: result.error,
          },
          { headers: { Authorization: `Bearer ${authToken}` } }
        );

        log("info", `Application ${result.success ? "submitted" : "failed"} for ${job.title}`);
        if (result.steps.length > 0) {
          log("info", `Steps: ${result.steps.join(" → ")}`);
        }
      } catch (err) {
        log("error", `Failed to apply: ${err.message}`);
        // Report failure
        try {
          await axios.post(
            `${CONFIG.backendUrl}/api/agent/session/report-application-result`,
            {
              jobId: task.jobId,
              status: "FAILED",
              error: err.message,
            },
            { headers: { Authorization: `Bearer ${authToken}` } }
          );
        } catch (e) {
          // Ignore
        }
      }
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
  if (!sessionId) return;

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
    } else if (status === "paused" && !response.data.shouldPause) {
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
  await authenticate();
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

  // Get capabilities
  const capabilities = await getCapabilities();

  // Launch browser (if not already running)
  if (!browser) {
    const browserLaunched = await launchBrowser();
    if (!browserLaunched) {
      log("error", "Cannot start without browser");
      return;
    }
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

  // Update session status to running (session already exists from ready state)
  if (sessionId) {
    await axios.patch(
      `${CONFIG.backendUrl}/api/agent/session/${sessionId}/status`,
      { status: "running" },
      { headers: { Authorization: `Bearer ${authToken}` } }
    ).catch(() => {});
  }

  status = "running";
  log("info", "Agent started successfully", { sessionId });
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