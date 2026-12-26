/**
 * First-run setup wizard for the JobTrackr Local Browser Agent.
 *
 * Writes a local .env file next to this script. Credentials never leave the
 * user's computer and the generated file is not part of the downloadable
 * package or the repository.
 */

import fs from "fs";
import path from "path";
import readline from "readline";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.join(__dirname, ".env");
const DEFAULT_BACKEND_URL = "https://j-tracker-tool.vercel.app";
const force = process.argv.includes("--force");

if (fs.existsSync(ENV_PATH) && !force) {
  console.log("A .env file already exists in this folder. Keeping your current settings.");
  process.exit(0);
}

const nonInteractiveEmail = process.env.JOBTRACKR_EMAIL;
const nonInteractivePassword = process.env.JOBTRACKR_PASSWORD;
const nonInteractiveUrl = process.env.BACKEND_URL;

if (nonInteractiveEmail && nonInteractivePassword) {
  writeEnv({
    backendUrl: nonInteractiveUrl || DEFAULT_BACKEND_URL,
    email: nonInteractiveEmail,
    password: nonInteractivePassword,
  });
  console.log("Saved configuration from environment variables to .env");
  process.exit(0);
}

if (!process.stdin.isTTY) {
  console.error(
    "This setup wizard needs an interactive terminal. Run start-agent.bat (Windows) or `node setup.js` from a terminal, or set BACKEND_URL, JOBTRACKR_EMAIL and JOBTRACKR_PASSWORD in the environment."
  );
  process.exit(1);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
let muted = false;
const originalWrite = rl._writeToOutput.bind(rl);
rl._writeToOutput = (text) => {
  if (!muted) originalWrite(text);
};

function ask(question) {
  return new Promise((resolve) => rl.question(question, (answer) => resolve(answer.trim())));
}

async function askHidden(question) {
  process.stdout.write(question);
  const answer = await new Promise((resolve) => {
    muted = true;
    rl.question("", (value) => resolve(value));
  });
  muted = false;
  process.stdout.write("\n");
  return answer;
}

function clean(value) {
  return String(value ?? "").replace(/[\r\n]/g, "");
}

function quote(value) {
  return `"${clean(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function writeEnv({ backendUrl, email, password }) {
  const content = [
    "# JobTrackr Local Browser Agent configuration",
    "# Created by the setup wizard. Keep this file private - do not share it.",
    "",
    `BACKEND_URL=${quote(backendUrl)}`,
    `JOBTRACKR_EMAIL=${quote(email)}`,
    `JOBTRACKR_PASSWORD=${quote(password)}`,
    "",
    "# Browser profile directory (optional; defaults to ~/.jobtrackr-browser-profile)",
    "# BROWSER_PROFILE_PATH=C:\\Users\\YourName\\.jobtrackr-browser-profile",
    "",
    "HEARTBEAT_INTERVAL=30000",
    "COMMAND_TIMEOUT=120000",
    "CONTROL_PORT=3456",
    "CHROME_DEBUG_PORT=9222",
    "USE_EXISTING_CHROME=true",
    "",
  ].join("\n");
  fs.writeFileSync(ENV_PATH, content, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(ENV_PATH, 0o600);
  } catch {
    // chmod is best-effort on Windows.
  }
}

async function main() {
  console.log("");
  console.log("JobTrackr Local Agent - first-time setup");
  console.log("----------------------------------------");
  console.log("Your JobTrackr login is stored only in this folder's .env file.");
  console.log("It is never included in the download or sent anywhere except your JobTrackr backend.");
  console.log("");

  let backendUrl = "";
  while (!/^https?:\/\/.+/i.test(backendUrl)) {
    backendUrl = (await ask(`JobTrackr backend URL [${DEFAULT_BACKEND_URL}]: `)) || DEFAULT_BACKEND_URL;
    if (!/^https?:\/\/.+/i.test(backendUrl)) {
      console.log("Please enter a valid URL starting with http:// or https://");
    }
  }

  let email = "";
  while (!email) {
    email = await ask("JobTrackr account email: ");
    if (!email) console.log("Email is required.");
  }

  let password = "";
  while (!password) {
    password = await askHidden("JobTrackr account password (hidden): ");
    if (!password) console.log("Password is required.");
  }

  if (/[\r\n]/.test(email) || /[\r\n]/.test(password)) {
    console.error("Email and password must be single-line values.");
    process.exit(1);
  }

  writeEnv({ backendUrl, email, password });
  console.log("");
  console.log(`Saved configuration to ${ENV_PATH}`);
  console.log("You can edit this file later to change the backend URL or account.");
  console.log("");
}

main()
  .catch((err) => {
    console.error("Setup failed:", err.message);
    process.exitCode = 1;
  })
  .finally(() => {
    rl.close();
  });
