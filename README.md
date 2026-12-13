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

## Survival instincts (khud react karta hai)
Pani me der/dam ghutna -> kinare par; lava/aag -> hat ke paani ya safe jagah; block ke andar -> khodke;
cobweb; creeper -> door bhaagna; kam HP + dushman -> khana/golden apple + bhaagna; bhukh -> shikaar;
anjaan damage -> jagah badalna. Pathfinder lava/aag/cactus/berries/cobweb se bachta hai aur paani se (liquid cost).

## World awareness
Bot roz ~56 block tak ore/lava/paani/ped/chest/spawner/village scan karta hai, aur ore ke liye 128 block tak.
`!scan` bolo to batata hai kya kahan hai. Khule (exposed) ore pehle, paani ke neeche wale baad me.

## Tools
Har kaam ka sahi tool: pickaxe/axe/shovel/sword (wooden->stone->iron), shield, bucket, shears; MLG ke liye bucket.

## Structures
`!design a small castle` (AI), `!build <saved-name>`, `!build https://.../file.schem` (.schem / vanilla .nbt).
AI designs `data/library` me save hoti hain. Limit: MAX_BUILD_BLOCKS (default 1500).

## Dimaag (Mind) + Memory
Fixed goal-list hata di. Ab bot har cycle me halat dekh ke sabse zaroori need chunta hai (khana, sehat, raat, tools, ghar,
saaman, iron/diamond, explore...), chhota step karta hai aur phir dobara sochta hai. Fail ho to cooldown + naya tareeka + owner se madad.
Yaad rakhta hai (data/memory.json; GitHub me `memory` branch par save hota hai): ghar, table/furnace/chest/bed, ore/village/lava jagah,
kahan ghooma, kab-kahan mara (saaman wapas lata hai), kis Y par kaunsa ore mila. Owner: MC_OWNERS (default RedshotOG) ki baat bina prefix ke sunta hai.

## AI controller + self-development (LLM key ke saath)
- `LLM_KEY` (Groq/Gemini/OpenRouter) hone par LLM bot ko control karta hai: har ~45s me game state + mind ke suggestions dekh ke 1-5 action ka plan
  (1 call = kai minute ka kaam, token bachta hai). Limit (429) aane par model badalta hai, phir mind akela chalta hai - bot kabhi rukta nahi.
- Owner (`MC_OWNERS`) ki har baat LLM samajhta hai: jawab + plan. Bina key ke rules/small-talk.
- `new_skill`: bot khud JS skill likhta hai, worker-thread sandbox me test karta hai, kaam kare to `data/memory.json` me save (baad me `run_skill`).
  Skill sirf `api` (goto, dig, place, mine, craft, attack...) use kar sakta hai: require/process/fetch/eval band, timeout, call limit.
- Reflection: har ~25 min / maut ke baad LLM lessons dekh ke insights + tune (food/torch/blocks targets, night mining, explore range) badalta hai.
- Core code (src/) bot khud nahi badalta - jaan boojh kar (ek galat patch bot ko hamesha ke liye maar sakta hai). Naye kaam skills se aate hain.
- Raste me kimti ore (coal/iron/diamond...) bhi nikalta hai; inventory bhari ho to sabse sasti cheez phenkta hai; remote table/furnace wapas utha leta hai.
- Version: server 26.x ho to `MC_VERSION=26.1` (mineflayer ka latest; ViaBackwards chahiye).
