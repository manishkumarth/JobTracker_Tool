# JobTrackr Local Browser Agent

This is the local browser automation component of the JobTrackr AI Agent feature.
It runs on your Windows laptop and connects to the Vercel-hosted backend.

## Prerequisites

- Node.js 18+ installed
- Google Chrome installed
- A JobTrackr account

## Installation

```bash
cd local-agent
npm install
npx playwright install chromium
```

## Configuration

1. Copy `.env.example` to `.env`
2. Fill in your JobTrackr credentials:
   ```
   BACKEND_URL=https://j-tracker-tool.vercel.app
   JOBTRACKR_EMAIL=your@email.com
   JOBTRACKR_PASSWORD=your_password
   ```

## Usage

### Start the agent
```bash
npm start
```

### Development mode (auto-restart)
```bash
npm run dev
```

### Control via local HTTP API
```bash
# Check status
curl http://127.0.0.1:3456/status

# Start agent
curl -X POST http://127.0.0.1:3456/start

# Pause agent
curl -X POST http://127.0.0.1:3456/pause

# Resume agent
curl -X POST http://127.0.0.1:3456/resume

# Stop agent
curl -X POST http://127.0.0.1:3456/stop
```

## Security

- Browser cookies and portal passwords are NEVER sent to the cloud
- All communication uses short-lived session tokens
- Local control server only accepts connections from 127.0.0.1
- Browser profile is stored locally in your home directory

## How It Works

1. The agent authenticates with the JobTrackr backend using your credentials
2. It launches a Chrome browser with a dedicated profile
3. It registers a session with the backend
4. It sends heartbeats every 30 seconds
5. When the backend sends discovery/application tasks, the agent executes them
6. Results are reported back to the backend
7. The browser stays open so you can see it working and manually log into portals

## Portal Login

The agent opens a real browser window. You can manually log into Naukri, LinkedIn, and Indeed.
Once logged in, the sessions persist in the browser profile for future runs.
The agent never stores or transmits your portal passwords.

## Windows Startup

To start the agent automatically on Windows boot:

1. Create a shortcut to `start-agent.bat` in your Startup folder
2. Or use Windows Task Scheduler

## Troubleshooting

- **"Authentication failed"**: Check your JobTrackr email/password in `.env`
- **"Browser failed to launch"**: Ensure Chrome is installed and Playwright is set up
- **"Session not found"**: The backend may have restarted; the agent will auto-reconnect
- **"Heartbeat failed"**: Check your internet connection and backend URL
