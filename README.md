# Minecraft Survival + Builder Bot (no API key)

Mineflayer par bana autonomous Java-edition bot. Khud survival khelta hai
(wood -> tools -> food -> stone -> shelter -> coal -> iron -> armor -> bed -> sleep) aur
chat se build karta hai (house, tower, wall, platform, pillar, pyramid).

## Phone (Termux) pe chalao
    pkg install git -y
    git clone <YOUR_REPO_URL> bot && cd bot
    bash scripts/termux-setup.sh
    bash scripts/run-forever.sh

Server/username badalna ho: `config.js` ya env `MC_HOST`, `MC_PORT`, `MC_USER`.

## Chat commands
`!help`, `!status`, `!inventory`, `!build house` (big/7x7), `!build tower 15`, `!build wall 12`,
`!build pyramid`, `!collect wood 20`, `!come`, `!follow`, `!goto x y z`, `!sleep`, `!stop`,
`!auto on/off`. Hindi/Hinglish bhi: "ghar bana", "lakdi le aa 30", "idhar aa", "ruk".

## Local AI (optional, API key nahi chahiye)
`bash scripts/local-ai-termux.sh` se ek chhota LLM phone pe chalta hai (port 8081). Bot pehle apne
rules se command samajhta hai; na samjhe to local AI se. AI na ho to bhi sab chalta hai.

## GitHub Actions
Actions tab -> "Run Minecraft Bot" -> Run workflow. Logs `logs` branch ki `latest.log` file me
har 2 minute me update hote hain.

## Real AI planner (free API key, optional)
Bina key ke bot rules + chhote local AI se chalta hai. Smart mode ke liye free key lo
(Groq: console.groq.com, Gemini: aistudio.google.com) aur chalane se pehle:
    export LLM_PROVIDER=groq   # ya gemini / openrouter
    export LLM_KEY=your_key
    bash scripts/run-forever.sh
GitHub Actions me: repo Settings -> Secrets -> `LLM_KEY` (aur Variables -> `LLM_PROVIDER`).
Model badalna ho to `LLM_MODEL`. AI har kuch second me game state dekh ke agla kaam chunta hai
(mine_ore, collect, craft, build, sort, stash, escape, wiki lookup...). Na samjhe to autopilot.

## New commands
`!mine iron 5`, `!bring diamond 3` (khud nikaal ke tumhe deta hai), `!pvp NAME` (sirf bolne par),
`!sort`, `!stash`. Bot khud: gadde se nikalta hai, MLG water bucket (bucket ho to), inventory sort.
