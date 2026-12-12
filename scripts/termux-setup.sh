#!/data/data/com.termux/files/usr/bin/bash
# Termux me ek baar chalao:  bash scripts/termux-setup.sh
set -e
pkg update -y && pkg upgrade -y
pkg install -y nodejs git termux-api
npm install --no-audit --no-fund
echo "Setup ho gaya. Ab: bash scripts/run-forever.sh"
