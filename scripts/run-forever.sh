#!/data/data/com.termux/files/usr/bin/bash
# Bot ko 24x7 chalata hai; crash ho to khud restart. Phone ko sleep se bachata hai.
cd "$(dirname "$0")/.."
termux-wake-lock 2>/dev/null || true
while true; do
  node index.js
  echo "Bot band hua, 5 second me restart..."
  sleep 5
done
