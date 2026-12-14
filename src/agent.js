// LLM agent: controller (plan), owner requests, reflection (self-improvement), skills. Token-safe (llm.js).
const llm = require('./llm')
const S = require('./skills')
const B = require('./builder')
const X = require('./skills2')
const ST = require('./structures')
const SB = require('./sandbox')
const { findItem } = require('./items')
const log = require('./log')

const ACTIONS = `Actions (JSON {"action":"..","args":{..}}):
autopilot{} (let the built-in needs-mind do one step) | collect{item,n} item=logs|cobblestone|coal|iron|diamond|sand|dirt|<block name> | mine_ore{ore,n} ore=coal|copper|iron|lapis|gold|redstone|diamond
craft{item,n} | smelt{item} | build{kind|name|url} kind=house|tower|wall|platform|pillar|pyramid | design{description} | hunt_food{} | sort_inventory{} | stash{} | escape_surface{} | goto{x,y,z} | explore{} | sleep{} | wait{seconds}
say{text} | lookup{query} (Minecraft wiki) | new_skill{name,goal} (write+test new JS skill when no built-in fits) | run_skill{name,args} | come{} | follow{} | bring{item,n} | stop{}`

const SYSTEM = `You are the high-level controller of a Minecraft survival bot (Java 26.x). Think like a smart human player: stay safe, progress (tools, armor, food, base), be efficient, learn from failures.
Reply JSON only: {"plan":[{"action":"..","args":{..}}],"why":"short"} (1-5 actions executed in order, no further LLM call until done).
${ACTIONS}
Use the needs-mind suggestions as a guide; override when you see something better (e.g. an ore vein nearby, danger, owner need). Never repeat an action that just failed the same way; try another approach or new_skill.`

const wikiCache = new Map()
async function lookup(q) {
  const k = q.toLowerCase().trim()
  if (wikiCache.has(k)) return wikiCache.get(k)
  try {
    const url = 'https://minecraft.wiki/api.php?action=query&format=json&prop=extracts&exintro=1&explaintext=1&exchars=700&generator=search&gsrlimit=1&gsrsearch=' + encodeURIComponent(q)
    const r = await fetch(url, { headers: { 'User-Agent': 'mc-bot/1.0' }, signal: AbortSignal.timeout(8000) })
    const j = await r.json()
    const p = j.query && j.query.pages && Object.values(j.query.pages)[0]
    const t = p ? `${p.title}: ${(p.extract || '').slice(0, 700)}` : 'no result'
    wikiCache.set(k, t); return t
  } catch (e) { return 'lookup failed: ' + e.message }
}

function snapshot(bot, info) {
  const inv = {}
  bot.inventory.items().forEach(i => inv[i.name] = (inv[i.name] || 0) + i.count)
  const top = Object.entries(inv).sort((a, b) => b[1] - a[1]).slice(0, 16).map(([k, v]) => k + 'x' + v).join(',')
  const hostile = [...new Set(Object.values(bot.entities).filter(e => e.position && S.HOSTILE.has(e.name) && e.position.distanceTo(bot.entity.position) < 16).map(e => e.name))]
  const mem = bot.__mem, d = mem ? mem.data : { insights: [], tune: {}, stations: {} }
  return `y=${Math.round(bot.entity.position.y)} ${X.atSurface(bot) ? 'surface' : 'underground'} t=${bot.time ? bot.time.timeOfDay : '?'} hp=${Math.round(bot.health)} food=${bot.food} foodItems=${S.foodCount(bot)} emptySlots=${bot.inventory.emptySlotCount()}
inv: ${top || 'empty'}
hostile: ${hostile.join(',') || 'none'} | home: ${info.home ? 'yes' : 'no'} | stations: ${Object.keys(d.stations).join(',') || 'none'}
map: ${(bot.__world && bot.__world.describe(true)) || 'n/a'}
mind suggests: ${info.suggest || 'none'}
skills: ${SB.listSkills(bot).slice(0, 6).join(' ; ') || 'none'}
insights: ${(d.insights || []).slice(-3).join(' | ') || 'none'}
recent: ${(bot.__lessons || []).slice(-4).join(' | ') || 'none'}`
}

function cleanPlan(plan) { return (Array.isArray(plan) ? plan : []).filter(a => a && typeof a.action === 'string').slice(0, 6).map(a => ({ action: a.action, args: a.args && typeof a.args === 'object' ? a.args : {} })) }

async function decide(bot, info) {
  if (!(await llm.check())) return null
  let extra = ''
  for (let i = 0; i < 3; i++) {
    const out = await llm.json(SYSTEM, snapshot(bot, info) + extra, { tier: 'fast', maxTokens: 300 })
    if (!out) return null
    let plan = cleanPlan(out.plan || (out.action ? [{ action: out.action, args: out.args }] : []))
    const lk = plan.find(a => a.action === 'lookup')
    if (lk && lk.args.query && i < 2) {
      const t = await lookup(String(lk.args.query)); log('LOOKUP', lk.args.query, '->', t.slice(0, 100)); extra += `\nWIKI(${lk.args.query}): ${t}`; continue
    }
    return { plan: plan.filter(a => a.action !== 'lookup'), why: out.why || '' }
  }
  return null
}

// owner ki baat: LLM seedha samajh ke reply + plan deta hai
const REQ_SYSTEM = (name, owner) => `You are "${name}", a Minecraft player bot and the helper/friend of ${owner || 'the owner'}. Talk in the owner's language (Hinglish/Hindi/English), short, natural, friendly - like a real player, not a menu. You can see the game state below.
Reply JSON only: {"reply":"what you say in chat (<=180 chars)","plan":[actions 0-6],"learn":"optional short fact to remember about the owner/world"}
If the owner just chats or asks a question, answer in "reply" and use plan=[]. If they want something done, say what you'll do and give a plan. If something is impossible or unclear, say so briefly and ask ONE question.
${ACTIONS}`
async function handleRequest(bot, owner, text, history) {
  if (!(await llm.check())) return null
  const info = { home: bot.__mem && bot.__mem.data.home, suggest: '' }
  const hist = (history || []).slice(-6).map(h => `${h.who}: ${h.text}`).join('\n')
  const out = await llm.json(REQ_SYSTEM(bot.username, owner), `${snapshot(bot, info)}\n\nChat so far:\n${hist}\n${owner || 'Owner'}: ${text}`, { tier: 'smart', maxTokens: 420, temperature: 0.4 })
  if (!out || (!out.reply && !out.plan)) return null
  if (out.learn && bot.__mem) bot.__mem.data.notes['owner_' + Object.keys(bot.__mem.data.notes).length % 15] = String(out.learn).slice(0, 160)
  return { reply: out.reply ? String(out.reply).slice(0, 220) : '', plan: cleanPlan(out.plan) }
}

const TUNE_RANGE = { foodTarget: [3, 14], torchTarget: [4, 40], blocksTarget: [16, 128], exploreBase: [40, 140], nightMining: [0, 1] }
const REFLECT_SYSTEM = `You are the self-improvement module of a Minecraft bot. From the stats, lessons and failures, return JSON only:
{"insights":["short actionable lesson", ... max 4],"tune":{"foodTarget":3-14,"torchTarget":4-40,"blocksTarget":16-128,"exploreBase":40-140,"nightMining":0|1},"skill_ideas":["short idea",...]}
Only change tune values when the evidence supports it; otherwise omit them. Be concrete (e.g. "diamonds found around y=-58, mine there", "died to creepers: keep distance, carry shield").`
async function reflect(bot) {
  const mem = bot.__mem; if (!mem || !(await llm.check())) return false
  const d = mem.data
  const ctx = `stats=${JSON.stringify(d.stats)} tune=${JSON.stringify(d.tune)} oreY=${JSON.stringify(d.oreY)}
deaths(last3)=${JSON.stringify(d.deaths.slice(-3))}
lessons=${d.lessons.slice(-20).join(' | ')}
skills=${Object.entries(d.skills).map(([k, v]) => `${k}(ok${v.ok}/fail${v.fail})`).join(',') || 'none'}
unknownMsgs=${d.unknown.slice(-4).map(u => u.t).join(' | ')}`
  const out = await llm.json(REFLECT_SYSTEM, ctx, { tier: 'smart', maxTokens: 450 })
  if (!out) return false
  for (const s of (out.insights || []).slice(0, 4)) { const t = String(s).slice(0, 160); if (!d.insights.some(x => x.slice(0, 40).toLowerCase() === t.slice(0, 40).toLowerCase())) d.insights.push(t) }
  if (d.insights.length > 24) d.insights.splice(0, d.insights.length - 24)
  for (const [k, v] of Object.entries(out.tune || {})) { const r = TUNE_RANGE[k]; const n = Number(v === true ? 1 : v === false ? 0 : v); if (r && Number.isFinite(n) && n >= r[0] && n <= r[1]) d.tune[k] = n }
  mem.lesson('reflect: ' + (out.insights || []).join(' / ').slice(0, 160)); mem.save()
  log('REFLECT insights=', JSON.stringify(out.insights), 'tune=', JSON.stringify(d.tune))
  return true
}

async function execute(bot, brain, act, say, opts = {}) {
  const a = act.args || {}, n = Math.max(1, Math.min(64, parseInt(a.n, 10) || 8))
  switch (act.action) {
    case 'autopilot': await brain.mindStep(); return true
    case 'collect': {
      const it = findItem(a.item)
      if (it) { const t = it.count(bot) + n; await S.mineUntil(bot, it.blocks, () => it.count(bot), t, { maxMs: 240000 }); return it.count(bot) >= t }
      const nm = String(a.item); if (!bot.registry.blocksByName[nm]) return false
      const t = S.count(bot, nm) + n; await S.mineUntil(bot, [nm], () => S.count(bot, nm), t, { maxMs: 240000 }); return S.count(bot, nm) >= t
    }
    case 'mine_ore': {
      const ore = String(a.ore || '').toLowerCase()
      if (/^(stone|cobblestone|rock)$/.test(ore)) return execute(bot, brain, { action: 'collect', args: { item: 'cobblestone', n } }, say, opts)
      if (/^(wood|log|logs)$/.test(ore)) return execute(bot, brain, { action: 'collect', args: { item: 'logs', n } }, say, opts)
      return X.mineOre(bot, ore, n, say)
    }
    case 'craft': return S.craft(bot, String(a.item), n)
    case 'smelt': return S.smelt(bot, String(a.item), n)
    case 'build': return B.buildAny(bot, { kind: a.kind, name: a.name, url: a.url, who: brain.owner && bot.players[brain.owner] }, say)
    case 'design': return B.buildAny(bot, { description: String(a.description || 'small house') }, say)
    case 'hunt_food': return S.huntFood(bot, 8)
    case 'sort_inventory': return X.sortInventory(bot)
    case 'stash': return X.stash(bot, say)
    case 'escape_surface': return X.escapeToSurface(bot)
    case 'goto': {
      const x = Number(a.x), y = Number(a.y), z = Number(a.z)
      if (![x, y, z].every(Number.isFinite)) return false
      if (!opts.owner && Math.hypot(x - bot.entity.position.x, z - bot.entity.position.z) > 250) { log('AI goto bahut door, mana kiya', x, z); return false }
      return S.goto(bot, new S.goals.GoalNear(x, y, z, 1), 120000)
    }
    case 'explore': return S.explore(bot, 40)
    case 'sleep': return brain.trySleep(true)
    case 'wait': await new Promise(r => setTimeout(r, Math.min(30, a.seconds || 5) * 1000)); return true
    case 'say': say(String(a.text || '')); return true
    case 'new_skill': { const r = await SB.createSkill(bot, String(a.goal || a.name || ''), say); if (r) say(`Skill "${r.name}" seekh liya!`); return !!r }
    case 'run_skill': return SB.useSkill(bot, String(a.name), a.args, say)
    case 'stop': brain.cancelAll(); return true
    default:
      if (bot.__mem && bot.__mem.data.skills[act.action]) return SB.useSkill(bot, act.action, a, say)   // LLM kabhi skill ka naam seedha action bana deta hai
      return brain.extra ? brain.extra(act) : false
  }
}
module.exports = { decide, execute, lookup, handleRequest, reflect, snapshot }
