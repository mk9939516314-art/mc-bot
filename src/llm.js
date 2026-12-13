// LLM layer: free-tier safe. Rate-limit (429) par model badalta hai, phir autopilot pe girta hai - kabhi atakta nahi.
// Env: LLM_KEY, LLM_PROVIDER (groq|gemini|openrouter|xai|local; key ke prefix se auto), LLM_MODEL (smart), LLM_FAST_MODEL
const log = require('./log')
const KEY = (process.env.LLM_KEY || '').trim()
const PRESETS = {
  groq: { url: 'https://api.groq.com/openai/v1', smart: ['llama-3.3-70b-versatile'], fast: ['llama-3.1-8b-instant'], tpd: { smart: 70000, fast: 350000 } },
  gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/openai', smart: ['gemini-2.0-flash'], fast: ['gemini-2.0-flash-lite'], tpd: { smart: 600000, fast: 600000 } },
  openrouter: { url: 'https://openrouter.ai/api/v1', smart: ['meta-llama/llama-3.3-70b-instruct:free'], fast: ['meta-llama/llama-3.2-3b-instruct:free'], tpd: { smart: 150000, fast: 150000 } },
  xai: { url: 'https://api.x.ai/v1', smart: ['grok-3-mini'], fast: ['grok-3-mini'], tpd: { smart: 400000, fast: 400000 } },
  local: { url: 'http://127.0.0.1:8081/v1', smart: ['local'], fast: ['local'], tpd: { smart: 1e12, fast: 1e12 } },
}
function detect() {
  if (process.env.LLM_PROVIDER && PRESETS[process.env.LLM_PROVIDER]) return process.env.LLM_PROVIDER
  if (/^gsk_/.test(KEY)) return 'groq'
  if (/^xai-/.test(KEY)) return 'xai'
  if (/^AIza/.test(KEY)) return 'gemini'
  if (/^sk-or-/.test(KEY)) return 'openrouter'
  return KEY ? 'groq' : 'local'
}
const provider = detect()
const P = PRESETS[provider]
const BASE = (process.env.LLM_URL || P.url).replace(/\/$/, '')
const SMART = process.env.LLM_MODEL ? [process.env.LLM_MODEL] : P.smart
const FAST = process.env.LLM_FAST_MODEL ? [process.env.LLM_FAST_MODEL] : P.fast
const TPD = { smart: parseInt(process.env.LLM_DAILY_SMART || P.tpd.smart, 10), fast: parseInt(process.env.LLM_DAILY_FAST || P.tpd.fast, 10) }
const GAP = { smart: 4000, fast: parseInt(process.env.LLM_FAST_GAP_MS || (KEY ? '3000' : '0'), 10) }

const st = {} // per model: {cool, dead, tokens, day}
const S_ = m => st[m] || (st[m] = { cool: 0, dead: false, tokens: 0, day: new Date().getUTCDate(), last: 0 })
let authFailed = false, localOk = false, localChecked = 0, totalCalls = 0

function budgetOk(m, tier) {
  const s = S_(m); const d = new Date().getUTCDate()
  if (s.day !== d) { s.day = d; s.tokens = 0 }
  return s.tokens < TPD[tier]
}
function parseDur(h) { // "7m12.5s" / "1.2s" / "850ms" / seconds
  if (!h) return 0
  if (/^\d+(\.\d+)?$/.test(h)) return parseFloat(h) * 1000
  let ms = 0; const re = /(\d+(?:\.\d+)?)(ms|s|m|h)/g; let m
  while ((m = re.exec(h))) ms += parseFloat(m[1]) * ({ ms: 1, s: 1000, m: 60000, h: 3600000 }[m[2]])
  return ms
}

let discovered = false
async function discover() {
  if (discovered || !KEY) return
  discovered = true
  try {
    const r = await fetch(BASE + '/models', { headers: { Authorization: 'Bearer ' + KEY }, signal: AbortSignal.timeout(8000) })
    if (!r.ok) { log('llm discover http', r.status); return }
    const ids = ((await r.json()).data || []).map(m => String(m.id).replace(/^models\//, '')).filter(id => !/whisper|tts|guard|embed|moderation|playai|orpheus|vision|image|safeguard/i.test(id))
    log('LLM models available:', ids.join(', ').slice(0, 400))
    const pick = re => ids.find(id => re.test(id))
    if (!SMART.some(m => ids.includes(m))) { const x = [/llama-3\.3-70b/i, /gpt-oss-120b/i, /70b/i, /qwen.*32b/i, /llama-?4/i, /pro/i].map(pick).find(Boolean); if (x) SMART.splice(0, SMART.length, x) }
    if (!FAST.some(m => ids.includes(m))) { const x = [/8b-instant/i, /gpt-oss-20b/i, /8b/i, /flash-lite/i, /mini/i, /instant/i, /small/i].map(pick).find(Boolean); if (x) FAST.splice(0, FAST.length, x); else FAST.splice(0, FAST.length, ...SMART) }
    if (FAST[0] === SMART[0]) GAP.fast = Math.max(GAP.fast, 60000)
    log('LLM chosen: smart', SMART.join(','), '| fast', FAST.join(','))
  } catch (e) { log('llm discover fail', e.message) }
}

async function check() {
  if (KEY) return !authFailed
  if (Date.now() - localChecked < 30000) return localOk
  localChecked = Date.now()
  try { localOk = (await fetch(BASE + '/models', { signal: AbortSignal.timeout(2500) })).ok } catch (_) { localOk = false }
  return localOk
}
const info = () => ({ provider, smart: SMART, fast: FAST, hasKey: !!KEY, calls: totalCalls, tokens: Object.fromEntries(Object.entries(st).map(([k, v]) => [k, v.tokens])) })

// tier: 'fast' (routine, sasta) ya 'smart' (design/lookup/chat). smart fast pe gir sakta hai, fast smart pe nahi.
async function chat(system, user, { tier = 'fast', maxTokens = 250, timeoutMs = 30000, temperature = 0.3 } = {}) {
  if (!(await check())) return null
  await discover()
  const models = tier === 'smart' ? [...SMART.map(m => [m, 'smart']), ...FAST.map(m => [m, 'fast'])] : FAST.map(m => [m, 'fast'])
  for (const [m, t] of models) {
    const s = S_(m)
    if (s.dead || s.cool > Date.now() || !budgetOk(m, t)) continue
    const wait = GAP[t] - (Date.now() - s.last); if (wait > 0) await new Promise(r => setTimeout(r, wait))
    s.last = Date.now()
    const reasoning = /gpt-oss|qwen3|deepseek-r1/i.test(m) && !s.noReason
    try {
      const r = await fetch(BASE + '/chat/completions', {
        method: 'POST', signal: AbortSignal.timeout(timeoutMs),
        headers: { 'Content-Type': 'application/json', ...(KEY ? { Authorization: 'Bearer ' + KEY } : {}) },
        body: JSON.stringify({ model: m, temperature, max_tokens: maxTokens + (reasoning ? 700 : 0), ...(reasoning ? { reasoning_effort: 'low' } : {}), messages: [{ role: 'system', content: system }, { role: 'user', content: user }] })
      })
      totalCalls++
      if (r.status === 429) {
        const txt = (await r.text()).slice(0, 300)
        let ms = parseDur(r.headers.get('retry-after')) || parseDur((txt.match(/try again in ([0-9hms.]+)/i) || [])[1]) || 60000
        if (/per day|TPD|RPD/i.test(txt)) ms = Math.max(ms, 3600000)
        s.cool = Date.now() + Math.min(ms + 1000, 6 * 3600000)
        log(`llm ${m}: rate limit, cooldown ${Math.round(ms / 1000)}s -> next model/autopilot`)
        continue
      }
      if (r.status === 404 || r.status === 400) { const txt = (await r.text()).slice(0, 200); if (/reasoning/i.test(txt)) { s.noReason = true; log('llm: reasoning_effort support nahi', m); continue } if (/model|decommission|not found/i.test(txt)) { s.dead = true; log('llm model dead:', m, txt) } else log('llm 400', txt); continue }
      if (r.status === 401 || r.status === 403) { authFailed = true; log('llm AUTH FAILED - key check karo (autopilot chalega)'); return null }
      if (!r.ok) { s.cool = Date.now() + 15000; log('llm http', r.status); continue }
      const j = await r.json()
      s.tokens += (j.usage && j.usage.total_tokens) || 600
      const remT = parseInt(r.headers.get('x-ratelimit-remaining-tokens') || '-1', 10)
      if (remT >= 0 && remT < 900) s.cool = Date.now() + Math.max(parseDur(r.headers.get('x-ratelimit-reset-tokens')), 5000)
      return j.choices && j.choices[0] && j.choices[0].message.content.trim()
    } catch (e) { s.cool = Date.now() + 10000; log('llm error', m, e.message) }
  }
  return null
}

async function json(system, user, opts) {
  const out = await chat(system, user, opts)
  if (!out) return null
  const m = out.match(/\{[\s\S]*\}/)
  if (!m) return null
  try { return JSON.parse(m[0]) } catch (_) { return null }
}

const SYSTEM = `You are the brain of a Minecraft player bot. Convert the player's message (English, Hindi or Hinglish) into ONE JSON object only.
{"action":"...","args":{...},"reply":"short friendly reply in the player's language"}
Actions: come, follow, stop, build (args.kind or args.name or args.url), design (args.description), collect (item,n), bring (item,n), mine_ore (ore,n), goto (x,y,z), pvp (name), sort, stash, status, sleep, inventory, auto_on, auto_off, chat (answer in reply).`
async function understand(message, ctx = '') { return json(SYSTEM, (ctx ? ctx + '\n' : '') + 'Player: ' + message, { tier: 'fast', maxTokens: 160 }) }

module.exports = { understand, check, chat, json, info }
