const { app, BrowserWindow, ipcMain, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const http = require("node:http");
const { spawn } = require("node:child_process");

const DEFAULT_BACKEND_URL = "https://j-tracker-tool.vercel.app";
const CONTROL_PORT = 3456;
const MAX_LOG_LINES = 600;

let mainWindow = null;
let agentProcess = null;
let logLines = [];
let isQuitting = false;

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function dataDir() {
  return app.getPath("userData");
}

function configPath() {
  return path.join(dataDir(), "agent-config.json");
}

function envPath() {
  return path.join(dataDir(), "agent.env");
}

function logFilePath() {
  return path.join(dataDir(), "logs", "agent.log");
}

function cleanValue(value) {
  return String(value ?? "").replace(/[\r\n]/g, "").trim();
}

function quoteEnv(value) {
  return `"${cleanValue(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function readConfig() {
  try {
    const saved = JSON.parse(fs.readFileSync(configPath(), "utf8"));
    return {
      backendUrl: saved.backendUrl || DEFAULT_BACKEND_URL,
      email: saved.email || "",
      password: saved.password || "",
    };
  } catch {
    return { backendUrl: DEFAULT_BACKEND_URL, email: "", password: "" };
  }
}

function validateConfig(input) {
  const backendUrl = cleanValue(input?.backendUrl || DEFAULT_BACKEND_URL).replace(/\/+$/, "");
  const email = cleanValue(input?.email);
  const password = String(input?.password ?? "").replace(/[\r\n]/g, "");

  if (!/^https?:\/\/.+/i.test(backendUrl)) {
    throw new Error("Enter a valid JobTrackr URL starting with http:// or https://");
  }
  if (!email) throw new Error("JobTrackr account email is required.");
  if (!password) throw new Error("JobTrackr account password is required.");

  return { backendUrl, email, password };
}

function writeConfigFile(config) {
  fs.mkdirSync(dataDir(), { recursive: true });

  const json = JSON.stringify(config, null, 2);
  fs.writeFileSync(configPath(), json, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(configPath(), 0o600);
  } catch {
    // Best effort on Windows.
  }

  const envContent = [
    "# JobTrackr Agent desktop configuration",
    "# This file is stored only on this computer.",
    "",
    `BACKEND_URL=${quoteEnv(config.backendUrl)}`,
    `JOBTRACKR_EMAIL=${quoteEnv(config.email)}`,
    `JOBTRACKR_PASSWORD=${quoteEnv(config.password)}`,
    "",
    "HEARTBEAT_INTERVAL=30000",
    "COMMAND_TIMEOUT=120000",
    "CONTROL_PORT=3456",
    "CHROME_DEBUG_PORT=9222",
    "USE_EXISTING_CHROME=true",
    "",
  ].join("\n");

  fs.writeFileSync(envPath(), envContent, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(envPath(), 0o600);
  } catch {
    // Best effort on Windows.
  }
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function appendLog(line) {
  const text = String(line ?? "").replace(/\x1b\[[0-9;]*m/g, "").trimEnd();
  if (!text) return;
  logLines.push(text);
  if (logLines.length > MAX_LOG_LINES) logLines = logLines.slice(-MAX_LOG_LINES);
  sendToRenderer("agent:log", text);
  try {
    fs.mkdirSync(path.dirname(logFilePath()), { recursive: true });
    fs.appendFileSync(logFilePath(), `[${new Date().toISOString()}] ${text}\n`, "utf8");
  } catch {
    // Logging to disk is best effort.
  }
}

function pipeLines(stream, prefix = "") {
  let buffer = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (line.trim()) appendLog(prefix + line);
    }
  });
  stream.on("end", () => {
    if (buffer.trim()) appendLog(prefix + buffer);
  });
}

function httpJson(method, requestPath, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: CONTROL_PORT,
        path: requestPath,
        method,
        timeout: timeoutMs,
        headers: { "Content-Type": "application/json" },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`Local agent returned HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(body ? JSON.parse(body) : {});
          } catch {
            reject(new Error("Local agent returned an invalid response."));
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Local agent request timed out.")));
    req.on("error", reject);
    req.end();
  });
}

function agentScriptPath() {
  return path.join(app.getAppPath(), "agent", "index.js");
}

function spawnAgentProcess() {
  if (agentProcess && agentProcess.exitCode === null) return;

  if (!fs.existsSync(envPath())) {
    throw new Error("Save your JobTrackr account details first.");
  }

  const scriptPath = agentScriptPath();
  if (!fs.existsSync(scriptPath)) {
    throw new Error("The bundled agent files are missing. Please reinstall JobTrackr Agent.");
  }

  appendLog("Starting the local agent engine...");
  const child = spawn(process.execPath, [scriptPath], {
    cwd: dataDir(),
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      JOBTRACKR_ENV_PATH: envPath(),
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  agentProcess = child;
  pipeLines(child.stdout);
  pipeLines(child.stderr, "[stderr] ");

  child.on("error", (err) => {
    appendLog(`Agent process error: ${err.message}`);
  });

  child.on("exit", (code, signal) => {
    if (agentProcess === child) agentProcess = null;
    appendLog(`Agent engine stopped (code ${code ?? "none"}${signal ? `, signal ${signal}` : ""}).`);
    sendToRenderer("agent:exit", { code, signal });
  });
}

async function waitForControlServer(timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await httpJson("GET", "/status", 1500);
      return true;
    } catch {
      if (!agentProcess || agentProcess.exitCode !== null) return false;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  return false;
}

async function getStatusSnapshot() {
  const processRunning = Boolean(agentProcess && agentProcess.exitCode === null);
  try {
    const data = await httpJson("GET", "/status", 1500);
    return {
      processRunning: true,
      controlOnline: true,
      status: data.status || "unknown",
      sessionId: data.sessionId || null,
      agentId: data.agentId || null,
      currentJob: data.currentJob || null,
    };
  } catch {
    return {
      processRunning,
      controlOnline: false,
      status: processRunning ? "starting" : "stopped",
      sessionId: null,
      agentId: null,
      currentJob: null,
    };
  }
}

async function startAgent() {
  const config = readConfig();
  if (!config.email || !config.password) {
    throw new Error("Enter your JobTrackr email and password on the left, then try again.");
  }

  if (!fs.existsSync(envPath())) {
    writeConfigFile(validateConfig(config));
  }

  spawnAgentProcess();

  const ready = await waitForControlServer(25000);
  if (!ready) {
    throw new Error("The local agent did not start. Check the activity log below.");
  }

  const before = await getStatusSnapshot();
  if (before.status === "running") {
    return { ok: true, message: "Agent is already running.", status: before };
  }

  await httpJson("POST", "/start", 180000);
  const after = await getStatusSnapshot();
  return {
    ok: after.status === "running",
    message:
      after.status === "running"
        ? "Agent started. A Chrome window will open for LinkedIn."
        : "The agent could not start. Check your login details and the activity log.",
    status: after,
  };
}

async function stopAgent() {
  if (!agentProcess || agentProcess.exitCode !== null) {
    return { ok: true, message: "Agent is already stopped.", status: await getStatusSnapshot() };
  }

  try {
    await httpJson("POST", "/stop", 20000);
  } catch {
    appendLog("Could not ask the agent to stop gracefully; restarting the engine.");
    await stopAgentChild();
  }

  const snapshot = await getStatusSnapshot();
  return { ok: true, message: "Agent stopped.", status: snapshot };
}

async function stopAgentChild() {
  const child = agentProcess;
  if (!child) return;

  try {
    await httpJson("POST", "/stop", 3000);
  } catch {
    // The control server may not be running; terminate the child below.
  }

  await new Promise((resolve) => {
    if (child.exitCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // Ignore termination errors.
      }
      resolve();
    }, 2000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });

  if (agentProcess === child) agentProcess = null;
}

function createWindow() {
  const iconPath = path.join(app.getAppPath(), "assets", "icon.png");
  mainWindow = new BrowserWindow({
    width: 1080,
    height: 780,
    minWidth: 880,
    minHeight: 660,
    show: false,
    backgroundColor: "#0f172a",
    title: "JobTrackr Agent",
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function registerIpc() {
  ipcMain.handle("config:get", () => {
    const config = readConfig();
    return {
      backendUrl: config.backendUrl,
      email: config.email,
      password: config.password,
      hasSavedConfig: fs.existsSync(envPath()),
    };
  });

  ipcMain.handle("config:save", (_event, input) => {
    const config = validateConfig(input);
    writeConfigFile(config);
    appendLog("Saved JobTrackr account settings on this computer.");
    return { ok: true };
  });

  ipcMain.handle("agent:start", async () => {
    try {
      return await startAgent();
    } catch (err) {
      appendLog(`Start failed: ${err.message}`);
      return { ok: false, message: err.message, status: await getStatusSnapshot() };
    }
  });

  ipcMain.handle("agent:stop", async () => {
    try {
      return await stopAgent();
    } catch (err) {
      appendLog(`Stop failed: ${err.message}`);
      return { ok: false, message: err.message, status: await getStatusSnapshot() };
    }
  });

  ipcMain.handle("agent:status", () => getStatusSnapshot());

  ipcMain.handle("agent:logs", () => logLines);

  ipcMain.handle("app:open-dashboard", async () => {
    const config = readConfig();
    const base = (config.backendUrl || DEFAULT_BACKEND_URL).replace(/\/+$/, "");
    await shell.openExternal(`${base}/ai-agent`);
    return { ok: true };
  });

  ipcMain.handle("app:open-data-folder", async () => {
    fs.mkdirSync(dataDir(), { recursive: true });
    const error = await shell.openPath(dataDir());
    return { ok: !error, error };
  });
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();

  if (fs.existsSync(envPath())) {
    try {
      spawnAgentProcess();
    } catch (err) {
      appendLog(`Could not start the agent engine: ${err.message}`);
    }
  } else {
    appendLog("Welcome to JobTrackr Agent. Enter your JobTrackr account details to begin.");
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", (event) => {
  if (isQuitting) return;
  if (!agentProcess) return;

  event.preventDefault();
  isQuitting = true;
  stopAgentChild()
    .catch(() => {})
    .finally(() => {
      app.quit();
    });
});
