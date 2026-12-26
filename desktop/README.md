# JobTrackr Agent Desktop

Windows desktop application wrapper for the JobTrackr Local Browser Agent.

## What it does

- Provides a simple window to enter the JobTrackr website URL, email, and password.
- Stores the account locally in `%APPDATA%\jobtrackr-agent-desktop` (`agent-config.json` and `agent.env`).
- Runs the bundled agent engine inside the app using Electron's built-in Node runtime.
- Starts, stops, and monitors the local agent on `http://127.0.0.1:3456`.
- Shows a live activity log and links to the JobTrackr AI Agent page in the default browser.
- Applies step by step with a visible Skydive-style cursor (Easy Apply and external company-site flows) and pauses for manual action on verification or unanswered required fields.

## Development

```bash
cd desktop
npm install
npm start
```

## Build the installer

From the repository root on Windows:

```bash
node scripts/build-desktop-agent.mjs
```

The script copies the agent engine from `local-agent/` into `desktop/agent/`, builds an NSIS installer, and writes:

```
client/public/downloads/JobTrackr-Agent-Setup.exe
```

The installer is per-user (no admin rights required) and creates Start Menu and desktop shortcuts.

## Notes

- The app requires Google Chrome on the laptop for job applications.
- `node_modules/playwright` is used as a library only. It connects to installed Chrome and does not download a separate browser.
- No credentials are compiled into the application; they are entered by the user at runtime.
