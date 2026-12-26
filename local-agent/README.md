# JobTrackr Local Browser Agent

The Local Browser Agent runs on **your own laptop** and connects to your JobTrackr account. It discovers jobs on LinkedIn, reads match results from the backend, and applies using your locally installed Chrome browser. You can watch every step in the JobTrackr **AI Agent** page.

> **Why a desktop app and not an Android APK?**
> Applying to jobs needs a desktop browser with your LinkedIn session. An Android APK cannot control Chrome or reuse your logins on a Windows, macOS, or Linux laptop. The download from JobTrackr is a Windows desktop installer (`JobTrackr-Agent-Setup.exe`). It is not an Android app.

This folder contains the agent engine source. The desktop installer wraps it in the **JobTrackr Agent** app and is built from `desktop/` using `scripts/build-desktop-agent.mjs`.

## How applications are filled

- The agent moves a visible Skydive-style cursor to each control before acting, and shows a short label such as **Easy Apply**, **Next**, **Submit application**, or **Fill: Email address**.
- **Easy Apply** is completed step by step: open the form, fill known fields, answer dropdowns/radios/required consents, click **Next/Review**, and click **Submit application**.
- **Apply on company website** jobs open the company site in the same browser, then use the same cursor-driven fill/Next/Submit steps.
- It only reports **SUBMITTED** after a confirmation is detected. CAPTCHA, OTP, login walls, or unanswered required fields pause the run as **MANUAL_ACTION_REQUIRED** with the browser left open.

## What you need

- Windows 10/11 (x64), macOS, or Linux laptop
- Google Chrome installed
- A JobTrackr account
- For Windows: nothing else - the desktop installer includes the app and its runtime
- For macOS/Linux: Node.js 18 or newer (`https://nodejs.org`)

## Quick start (Windows desktop app)

1. On the JobTrackr website, open **AI Agent -> Overview** and click **Download installer (.exe)**.
2. Run `JobTrackr-Agent-Setup.exe` and finish the installer. It creates a desktop shortcut and a Start Menu entry for **JobTrackr Agent**.
3. Open **JobTrackr Agent**, enter your JobTrackr email and password, and click **Save & Start Agent**.
4. Log in to LinkedIn in the Chrome window that opens.

The app includes everything it needs and stores your login only on your computer. Keep this source folder only if you want to run the agent manually with Node.js:

```bash
cd local-agent
npm install
npm start
```

## Running on macOS / Linux (from source)

The website installer is currently for Windows. On macOS or Linux, run the agent from source:

1. Install Node.js 18 or newer.
2. Open Terminal in this `local-agent` folder.
3. Run:

   ```bash
   npm install
   bash start-agent.sh
   ```

   On macOS you can also run `bash start-agent.command`.

4. Complete the first-run prompts, then click **Start Agent** in JobTrackr.

## Using your normal Chrome session (optional, advanced)

By default the agent tries to connect to Chrome on debugging port `9222`. If your normal Chrome is not running with that port open, the agent launches its own Chrome window using a dedicated profile. That fallback works for most users.

To reuse your everyday Chrome profile instead:

1. Close **all** Chrome windows.
2. Start Chrome with remote debugging enabled:
   - Windows: `"C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222`
   - macOS: `/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome --remote-debugging-port=9222`
3. Log in to LinkedIn (and any other job portals you use) in that Chrome window.
4. Start the agent again.

To check whether Chrome is listening, open `http://127.0.0.1:9222` in a browser. A JSON page means debugging is enabled.

You can also force the agent to always use its own browser by setting `USE_EXISTING_CHROME=false` in `.env`.

## What the agent does

1. Authenticates with your JobTrackr backend using the account in `.env`.
2. Starts a local control server on `http://127.0.0.1:3456` (localhost only).
3. Connects to Chrome and creates an agent session on the backend.
4. Sends a heartbeat every 30 seconds and polls for discovery or application tasks.
5. Discovers LinkedIn jobs and reports them back for matching.
6. For approved/matched jobs, applies through LinkedIn Easy Apply or the company's external application page, fills known fields from your JobTrackr profile, and asks the backend AI only for unknown questions.
7. Stops and opens the tab for you (`MANUAL_ACTION_REQUIRED` / `BLOCKED_VERIFICATION`) when it sees a CAPTCHA, OTP, login wall, or anything it cannot safely complete.

It never bypasses CAPTCHA/OTP, never sends browser cookies or portal passwords to the cloud, and never marks a job submitted without a detected confirmation.

## Local control API

```bash
# Check status
curl http://127.0.0.1:3456/status

# Start / pause / resume / stop
curl -X POST http://127.0.0.1:3456/start
curl -X POST http://127.0.0.1:3456/pause
curl -X POST http://127.0.0.1:3456/resume
curl -X POST http://127.0.0.1:3456/stop
```

## Configuration

The setup wizard creates `.env` for you. To change settings later, edit `.env`:

```ini
BACKEND_URL="https://j-tracker-tool.vercel.app"
JOBTRACKR_EMAIL="you@example.com"
JOBTRACKR_PASSWORD="your-password"
HEARTBEAT_INTERVAL=30000
COMMAND_TIMEOUT=120000
CONTROL_PORT=3456
CHROME_DEBUG_PORT=9222
USE_EXISTING_CHROME=true
```

Use quotes around values that contain `#`, spaces, or special characters. To rerun the wizard, run `node setup.js --force` from the agent folder.

## Running from source (development)

```bash
cd local-agent
npm install
npx playwright install chromium
npm start
```

`npm run dev` starts with nodemon auto-reload. Set `JOBTRACKR_EMAIL` and `JOBTRACKR_PASSWORD` in `.env` (or the environment) before running.

## Windows startup (optional)

To start the agent when you log in to Windows, create a shortcut to `start-agent.bat` in your Startup folder (`Win+R` -> `shell:startup`).

## Troubleshooting

- **"Authentication failed"**: Check your JobTrackr email/password in `.env`, or run `node setup.js --force`.
- **"Browser failed to launch"**: Make sure Google Chrome is installed and no other process is using the debugging port.
- **Agent opens a new Chrome instead of my normal Chrome**: That is expected when Chrome is not running with `--remote-debugging-port=9222`. Log in to LinkedIn once in the agent's Chrome window.
- **LinkedIn shows a CAPTCHA or verification page**: Complete it manually in the opened Chrome window. The agent pauses and reports `BLOCKED_VERIFICATION` instead of trying to bypass it.
- **"Session not found"**: The backend may have restarted; restart the agent and click Start Agent again.
- **"Heartbeat failed"**: Check your internet connection and `BACKEND_URL`.
- **Windows SmartScreen warning**: The installer is not code-signed yet, so Windows may show "Windows protected your PC". Choose "More info -> Run anyway" only if you downloaded `JobTrackr-Agent-Setup.exe` from the JobTrackr website.
