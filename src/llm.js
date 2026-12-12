// Local AI (bina API key ke): llama.cpp server ya Ollama jo isi phone/PC pe chal raha ho.
// Agar nahi chal raha, bot rule-based parser se kaam chalata hai (fallback).
const log = require('./log')
const URL_BASE = (process.env.LLM_URL || 'http://127.0.0.1:8081').replace(/\/$/, '')
const MODEL = process.env.LLM_MODEL || 'local'
let available = false, lastCheck = 0

async function check() {
  if (Date.now() - lastCheck < 30000) return available
  lastCheck = Date.now()
  try {
    const r = await fetch(URL_BASE + '/v1/models', { signal: AbortSignal.timeout(2500) })
    available = r.ok
  } catch (_) { available = false }
  return available
}

async function chat(system, user, { maxTokens = 160, timeoutMs = 25000 } = {}) {
  if (!(await check())) return null
  try {
    const r = await fetch(URL_BASE + '/v1/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ model: MODEL, temperature: 0.2, max_tokens: maxTokens, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] })
    })
    const j = await r.json()
    return j.choices && j.choices[0] && j.choices[0].message.content.trim()
  } catch (e) { log('llm error', e.message); available = false; return null }
}

const SYSTEM = `You are the brain of a Minecraft player bot. Convert the player's message (English, Hindi or Hinglish) into ONE JSON object and nothing else.
Schema: {"action": "...", "args": {...}, "reply": "short friendly reply in the player's language"}
Actions: come, follow, stop, build (args.kind: house|tower|wall|platform|pillar|pyramid, optional w,d,h), collect (args.item, args.n), goto (args.x,args.y,args.z), status, sleep, inventory, auto_on, auto_off, chat (just talk, put answer in reply).
Output JSON only.`

async function understand(message, ctx = '') {
  const out = await chat(SYSTEM, (ctx ? ctx + '\n' : '') + 'Player: ' + message)
  if (!out) return null
  const m = out.match(/\{[\s\S]*\}/)
  if (!m) return null
  try { return JSON.parse(m[0]) } catch (_) { return null }
}

module.exports = { understand, check, chat }
