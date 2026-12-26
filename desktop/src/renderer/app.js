const $ = (id) => document.getElementById(id);

const STATUS_VIEW = {
  running: {
    label: "Running",
    pill: "running",
    summary: "Running",
    title: "Agent is running",
    description: "Chrome is connected. The agent is discovering and applying to jobs for you.",
  },
  ready: {
    label: "Ready",
    pill: "ready",
    summary: "Ready",
    title: "Agent is ready",
    description: "Connected to JobTrackr. Click Start Agent to open Chrome and begin.",
  },
  paused: {
    label: "Paused",
    pill: "paused",
    summary: "Paused",
    title: "Agent is paused",
    description: "The agent will resume when you start it again.",
  },
  starting: {
    label: "Connecting...",
    pill: "starting",
    summary: "Connecting",
    title: "Starting the local engine...",
    description: "Authenticating with JobTrackr and preparing your browser.",
  },
  disconnected: {
    label: "Not connected",
    pill: "error",
    summary: "Not connected",
    title: "Could not connect",
    description: "Check your JobTrackr email, password, and internet connection, then start again.",
  },
  stopped: {
    label: "Stopped",
    pill: "idle",
    summary: "Stopped",
    title: "Agent is stopped",
    description: "Click Start Agent to launch Chrome and resume working.",
  },
  idle: {
    label: "Not running",
    pill: "idle",
    summary: "Offline",
    title: "Agent is offline",
    description: "Save your account details and start the agent to open Chrome.",
  },
};

let busy = false;
let currentStatus = "idle";
let currentProcessRunning = false;

const backendUrlInput = $("backend-url");
const emailInput = $("email");
const passwordInput = $("password");
const formMessage = $("form-message");
const saveBtn = $("save-btn");
const startBtn = $("start-btn");
const startBtnLabel = $("start-btn-label");
const runBtn = $("run-btn");
const runBtnLabel = $("run-btn-label");
const stopBtn = $("stop-btn");
const logOutput = $("log-output");
const logEmpty = $("log-empty");

function setMessage(text, type = "") {
  formMessage.textContent = text || "";
  formMessage.className = `form-message ${type}`.trim();
}

function validateForm() {
  const backendUrl = backendUrlInput.value.trim() || "https://j-tracker-tool.vercel.app";
  const email = emailInput.value.trim();
  const password = passwordInput.value;

  let firstInvalid = null;
  const markInvalid = (input, invalid) => {
    input.classList.toggle("invalid", invalid);
    if (invalid && !firstInvalid) firstInvalid = input;
  };

  markInvalid(backendUrlInput, !/^https?:\/\/.+/i.test(backendUrl));
  markInvalid(emailInput, !email || !email.includes("@"));
  markInvalid(passwordInput, !password);

  if (firstInvalid) {
    firstInvalid.focus();
    return null;
  }

  return { backendUrl, email, password };
}

function readForm() {
  return {
    backendUrl: backendUrlInput.value.trim() || "https://j-tracker-tool.vercel.app",
    email: emailInput.value.trim(),
    password: passwordInput.value,
  };
}

function addLogLine(line) {
  if (!line) return;
  if (logEmpty && logEmpty.parentNode) logEmpty.remove();

  const wasNearBottom = logOutput.scrollHeight - logOutput.scrollTop - logOutput.clientHeight < 40;
  const el = document.createElement("p");
  el.className = "log-line";
  const lower = line.toLowerCase();
  if (lower.includes("[error]") || lower.includes("failed") || lower.includes("error:")) {
    el.classList.add("error");
  } else if (lower.includes("[warn]")) {
    el.classList.add("warn");
  } else if (lower.includes("started successfully") || lower.includes("session created")) {
    el.classList.add("ok");
  }
  el.textContent = line;
  logOutput.appendChild(el);

  while (logOutput.children.length > 400) {
    logOutput.removeChild(logOutput.firstChild);
  }
  if (wasNearBottom) logOutput.scrollTop = logOutput.scrollHeight;
}

function setBusy(value, label = "") {
  busy = value;
  saveBtn.disabled = value;
  startBtn.disabled = value || currentStatus === "running";
  runBtn.disabled = value || currentStatus === "running" || currentStatus === "starting";
  stopBtn.disabled = value || !(currentStatus === "running" || currentStatus === "paused");

  if (label) {
    startBtnLabel.textContent = label;
    runBtnLabel.textContent = label;
  } else {
    startBtnLabel.textContent = "Save & Start Agent";
    runBtnLabel.textContent = currentStatus === "running" ? "Agent Running" : "Start Agent";
  }
}

function renderStatus(snapshot) {
  if (!snapshot) return;

  let key = snapshot.status || "idle";
  if (!snapshot.processRunning && !snapshot.controlOnline) key = "idle";
  if (key === "stopped") key = "stopped";

  currentStatus = key;
  currentProcessRunning = Boolean(snapshot.processRunning);
  const view = STATUS_VIEW[key] || STATUS_VIEW.idle;

  const pill = $("header-status-pill");
  pill.className = `status-pill ${view.pill}`;
  $("header-status-text").textContent = view.label;

  const summary = $("summary-status");
  summary.className = `summary-status ${view.pill}`;
  summary.textContent = view.summary;

  const orb = $("status-orb");
  orb.className = `status-orb ${view.pill}`;
  $("status-title").textContent = view.title;
  $("status-description").textContent = view.description;

  $("meta-session").textContent = snapshot.sessionId ? String(snapshot.sessionId).slice(0, 12) : "-";
  const job = snapshot.currentJob || {};
  const taskText = job.step || job.jobTitle || (key === "running" ? "Waiting for tasks" : "-");
  $("meta-task").textContent = taskText;
  $("meta-thought").textContent = job.thought || job.jobTitle || "-";

  $("engine-label").textContent = snapshot.processRunning ? "Engine: running locally" : "Engine: stopped";

  if (!busy) {
    setBusy(false);
  }
}

async function refreshStatus() {
  try {
    const snapshot = await window.jobtrackr.getStatus();
    renderStatus(snapshot);
  } catch {
    // Ignore transient polling failures.
  }
}

async function saveForm(showSuccess = true) {
  const data = validateForm();
  if (!data) {
    setMessage("Please fill in a valid URL, email, and password.", "error");
    return false;
  }
  await window.jobtrackr.saveConfig(data);
  if (showSuccess) setMessage("Account settings saved on this computer.", "success");
  return true;
}

async function handleStart() {
  if (busy) return;
  setMessage("");

  const data = validateForm();
  if (!data) {
    setMessage("Please fill in a valid URL, email, and password.", "error");
    return;
  }

  try {
    setBusy(true, "Starting...");
    await window.jobtrackr.saveConfig(data);
    renderStatus({
      processRunning: true,
      controlOnline: false,
      status: "starting",
      currentJob: null,
    });
    const result = await window.jobtrackr.startAgent();
    if (result?.status) renderStatus(result.status);
    if (result?.ok) {
      setMessage(result.message || "Agent started.", "success");
    } else {
      setMessage(result?.message || "Agent could not start. Check the activity log.", "error");
    }
  } catch (err) {
    setMessage(err.message || "Could not start the agent.", "error");
  } finally {
    setBusy(false);
    refreshStatus();
  }
}

async function handleSaveOnly() {
  if (busy) return;
  setMessage("");
  try {
    const saved = await saveForm(true);
    if (saved) refreshStatus();
  } catch (err) {
    setMessage(err.message || "Could not save settings.", "error");
  }
}

async function handleStop() {
  if (busy) return;
  setMessage("");
  try {
    setBusy(true, "Stopping...");
    const result = await window.jobtrackr.stopAgent();
    if (result?.status) renderStatus(result.status);
    if (!result?.ok) setMessage(result?.message || "Could not stop the agent.", "error");
  } catch (err) {
    setMessage(err.message || "Could not stop the agent.", "error");
  } finally {
    setBusy(false);
    refreshStatus();
  }
}

async function init() {
  window.jobtrackr.onLog(addLogLine);
  window.jobtrackr.onAgentExit(() => refreshStatus());

  try {
    const [config, logs] = await Promise.all([
      window.jobtrackr.getConfig(),
      window.jobtrackr.getLogs(),
    ]);
    backendUrlInput.value = config.backendUrl || "https://j-tracker-tool.vercel.app";
    emailInput.value = config.email || "";
    passwordInput.value = config.password || "";
    if (Array.isArray(logs)) logs.forEach(addLogLine);
  } catch (err) {
    setMessage("Could not load saved settings.", "error");
  }

  $("config-form").addEventListener("submit", (event) => {
    event.preventDefault();
    handleStart();
  });
  saveBtn.addEventListener("click", handleSaveOnly);
  runBtn.addEventListener("click", handleStart);
  stopBtn.addEventListener("click", handleStop);

  $("toggle-password").addEventListener("click", () => {
    const isPassword = passwordInput.type === "password";
    passwordInput.type = isPassword ? "text" : "password";
    $("toggle-password").textContent = isPassword ? "Hide" : "Show";
  });

  $("clear-logs-btn").addEventListener("click", () => {
    logOutput.innerHTML = "";
    const empty = document.createElement("p");
    empty.className = "log-empty";
    empty.id = "log-empty";
    empty.textContent = "Log view cleared. New activity will appear here.";
    logOutput.appendChild(empty);
  });

  $("open-dashboard").addEventListener("click", () => window.jobtrackr.openDashboard());
  $("open-data-folder").addEventListener("click", () => window.jobtrackr.openDataFolder());

  [backendUrlInput, emailInput, passwordInput].forEach((input) => {
    input.addEventListener("input", () => {
      input.classList.remove("invalid");
      if (formMessage.classList.contains("error")) setMessage("");
    });
  });

  await refreshStatus();
  setInterval(refreshStatus, 1800);
}

init();
