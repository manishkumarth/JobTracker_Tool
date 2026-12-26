#!/bin/bash
cd "$(dirname "$0")" || exit 1
bash ./start-agent.sh
status=$?
if [ $status -ne 0 ]; then
  echo ""
  read -r -p "Press Enter to close..."
fi
exit $status
