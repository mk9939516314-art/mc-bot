#!/bin/bash
# Har version se 25 sec join karke dekhta hai ki kick hota hai ya nahi
cd "$(dirname "$0")/.."
for v in $VERSIONS; do
  echo "=================== VERSION $v ==================="
  rm -f logs/bot.log; mkdir -p logs
  MC_VERSION=$v MC_SAFE=1 MC_DEBUG=1 timeout 25 node index.js >/dev/null 2>&1 || true
  echo "spawns: $(grep -a -c Spawned logs/bot.log)  kicks: $(grep -a -c KICKED logs/bot.log)"
  grep -a -E "Spawned|KICKED|IN |OUT |ERROR|Disconnected|SAFE" logs/bot.log | head -${LINES_MAX:-26} | cut -c1-330
done
