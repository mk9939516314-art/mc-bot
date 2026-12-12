#!/bin/bash
# Har version se 25 sec join karke dekhta hai ki kick hota hai ya nahi
cd "$(dirname "$0")/.."
{
for v in $VERSIONS; do
  echo "=================== VERSION $v ==================="
  rm -f logs/bot.log; mkdir -p logs
  MC_VERSION=$v MC_SAFE=1 MC_DEBUG=1 timeout 14 node index.js >/dev/null 2>&1 || true
  echo "spawns: $(grep -a -c Spawned logs/bot.log)  kicks: $(grep -a -c KICKED logs/bot.log)"
  grep -a -E "Spawned|KICKED|IN |OUT |ERROR|Disconnected|SAFE" logs/bot.log | head -${LINES_MAX:-26} | cut -c1-330
done
} 2>&1 | tee /tmp/probe.txt
git config user.name mc-bot; git config user.email mc-bot@users.noreply.github.com
git checkout -q --orphan probe-tmp; git rm -rf -q . 2>/dev/null; cp /tmp/probe.txt probe.txt; git add probe.txt; git commit -qm probe; git push -q -f origin HEAD:logs
