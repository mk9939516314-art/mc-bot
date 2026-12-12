// LLM provider: local (llama.cpp/Ollama, no key) YA free-tier API (Groq / Gemini / OpenRouter).
// Env: LLM_PROVIDER=groq|gemini|openrouter|local, LLM_KEY=..., LLM_MODEL=..., LLM_URL=...
const log = require('./log')
const PRESETS = {
  groq: { url: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.0-flash' },
  openrouter: { url: 'https://openrouter.ai/api/v1', model: 'meta-llama/llama-3.3-70b-instruct:free' },
  local: { url: 'http://127.0.0.1:8081/v1', model: 'local' },
}
const KEY = process.env.LLM_KEY || ''
const provider = process.env.LLM_PROVIDER || (KEY ? 'groq' : 'local')
const preset = PRESETS[provider] || PRESETS.local
const BASE = (process.env.LLM_URL || preset.url).replace(/\/$/, '')
const MODEL = process.env.LLM_MODEL || preset.model
let available = false, lastCheck = 0, lastCall = 0
const MIN_GAP = parseInt(process.env.LLM_MIN_GAP_MS || (KEY ? '2500' : '0'), 10)
const hdr = () => ({ 'Content-Type': 'application/json', ...(KEY ? { Authorization: 'Bearer ' + KEY } : {}) })

async function check() {
  if (KEY) return true
  if (Date.now() - lastCheck < 30000) return available
  lastCheck = Date.now()
  try { available = (await fetch(BASE + '/models', { signal: AbortSignal.timeout(2500) })).ok } catch (_) { available = false }
  return available
}
const info = () => ({ provider, model: MODEL, hasKey: !!KEY })

async function chat(system, user, { maxTokens = 300, timeoutMs = 30000, temperature = 0.3 } = {}) {
  if (!(await check())) return null
  const wait = MIN_GAP - (Date.now() - lastCall); if (wait > 0) await new Promise(r => setTimeout(r, wait))
  lastCall = Date.now()
  try {
    const r = await fetch(BASE + '/chat/completions', {
      method: 'POST', headers: hdr(), signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ model: MODEL, temperature, max_tokens: maxTokens, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] })
    })
    if (!r.ok) { log('llm http', r.status, (await r.text()).slice(0, 160)); if (r.status === 401 || r.status === 403) available = false; return null }
    const j = await r.json()
    return j.choices && j.choices[0] && j.choices[0].message.content.trim()
  } catch (e) { log('llm error', e.message); if (!KEY) available = false; return null }
}

async function json(system, user, opts) {
  const out = await chat(system, user, opts)
  if (!out) return null
  const m = out.match(/\{[\s\S]*\}/)
  if (!m) return null
  try { return JSON.parse(m[0]) } catch (_) { return null }
}

const SYSTEM = `You are the brain of a Minecraft player bot. Convert the player's message (English, Hindi or Hinglish) into ONE JSON object and nothing else.
Schema: {"action": "...", "args": {...}, "reply": "short friendly reply in the player's language"}
Actions: come, follow, stop, build (args.kind: house|tower|wall|platform|pillar|pyramid, optional w,d,h), collect (args.item, args.n), bring (args.item, args.n), mine_ore (args.ore, args.n), goto (args.x,args.y,args.z), pvp (args.name), sort, stash, status, sleep, inventory, auto_on, auto_off, chat (just talk, put the answer in reply).
Output JSON only.`
async function understand(message, ctx = '') { return json(SYSTEM, (ctx ? ctx + '\n' : '') + 'Player: ' + message, { maxTokens: 200 }) }

module.exports = { understand, check, chat, json, info }
