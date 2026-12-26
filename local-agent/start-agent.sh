#!/usr/bin/env bash
# JobTrackr Local Browser Agent launcher for macOS and Linux.
set -e

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 18+ is required on macOS/Linux."
  echo "Install it from https://nodejs.org, then run this launcher again."
  exit 1
fi

if [ ! -f node_modules/playwright/package.json ]; then
  echo "Dependencies are missing. Run: npm install --omit=dev"
  exit 1
fi

if [ ! -f .env ]; then
  echo "First-time setup: enter your JobTrackr account details."
  node setup.js
fi

if [ ! -f .env ]; then
  echo "Setup was not completed, so the agent cannot start."
  exit 1
fi

exec node index.js
