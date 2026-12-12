#!/data/data/com.termux/files/usr/bin/bash
# OPTIONAL: phone pe local AI (bina API key). Bot isse natural chat (Hindi/Hinglish) samajhta hai.
# Chhota model (~1 GB). Zyada RAM wale phone me hi chalao.
set -e
pkg install -y llama-cpp wget
mkdir -p ~/models && cd ~/models
[ -f qwen.gguf ] || wget -O qwen.gguf https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf
echo "AI server start ho raha hai (port 8081). Alag Termux session me bot chalao."
llama-server -m ~/models/qwen.gguf --port 8081 -c 2048 -t 4
