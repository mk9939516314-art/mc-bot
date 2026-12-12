// LLM planner: ek call = 1-5 actions ka plan (token bachane ke liye). Wiki lookup cached.
const llm = require('./llm')
const S = require('./skills')
const B = require('./builder')
const X = require('./skills2')
const ST = require('./structures')
const { findItem } = require('./items')
const log = require('./log')

const SYSTEM = `Minecraft survival bot (Java 1.20.4), plays like a smart human. Reply JSON only:
{"plan":[{"action":"..","args":{..}}],"why":"short"}  (1-5 actions, run in order)
Actions: autopilot{} (default progression wood>tools>food>stone>shelter>torches>iron>armor>bed; use when unsure) | collect{item,n} | mine_ore{ore:coal|copper|iron|lapis|gold|redstone|diamond,n} | craft{item,n} | smelt{item} | build{kind:house|tower|wall|platform|pillar|pyramid} or build{name:<saved>} | design{description} (AI designs+saves a new structure) | hunt_food{} | sort_inventory{} | stash{} | escape_surface{} | goto{x,y,z} | explore{} | sleep{} | wait{seconds} | say{text} | lookup{query} (Minecraft Wiki; answer comes back, then plan again)
Rules: hp<8 => eat/avoid fights; night => shelter/sleep; never repeat what just failed; prefer progress (tools, armor, food, base).`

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
  const top = Object.entries(inv).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => k + 'x' + v).join(',')
  const hostile = [...new Set(Object.values(bot.entities).filter(e => e.position && S.HOSTILE.has(e.name) && e.position.distanceTo(bot.entity.position) < 16).map(e => e.name))]
  const lib = ST.list().slice(0, 12).join(',')
  return `y=${Math.round(bot.entity.position.y)} ${X.atSurface(bot) ? 'surface' : 'underground'} t=${bot.time ? bot.time.timeOfDay : '?'} hp=${Math.round(bot.health)} food=${bot.food} foodItems=${S.foodCount(bot)}
inv: ${top || 'empty'}
hostile: ${hostile.join(',') || 'none'} | home: ${info.home ? 'yes' : 'no'} | autopilot next: ${info.nextGoal || 'none'}
map(128 blocks): ${(bot.__world && bot.__world.describe(true)) || 'n/a'}
saved structures: ${lib || 'none'}
recent: ${(bot.__lessons || []).slice(-5).join(' | ') || 'none'}`
}

async function decide(bot, info) {
  if (!(await llm.check())) return null
  let extra = ''
  for (let i = 0; i < 3; i++) {
    const out = await llm.json(SYSTEM, snapshot(bot, info) + extra, { tier: 'fast', maxTokens: 260 })
    if (!out) return null
    let plan = Array.isArray(out.plan) ? out.plan : (out.action ? [{ action: out.action, args: out.args }] : [])
    plan = plan.filter(a => a && typeof a.action === 'string').slice(0, 5)
    const lk = plan.find(a => a.action === 'lookup')
    if (lk && lk.args && lk.args.query && i < 2) {
      const t = await lookup(String(lk.args.query))
      log('LOOKUP', lk.args.query, '->', t.slice(0, 100)); extra += `\nWIKI(${lk.args.query}): ${t}`; continue
    }
    return { plan: plan.filter(a => a.action !== 'lookup'), why: out.why || '' }
  }
  return null
}

async function execute(bot, brain, act, say) {
  const a = act.args || {}, n = Math.max(1, Math.min(64, parseInt(a.n, 10) || 8))
  switch (act.action) {
    case 'collect': {
      const it = findItem(a.item)
      if (it) { const t = it.count(bot) + n; await S.mineUntil(bot, it.blocks, () => it.count(bot), t, { maxMs: 240000 }); return it.count(bot) >= t }
      const nm = String(a.item); if (!bot.registry.blocksByName[nm]) return false
      const t = S.count(bot, nm) + n; await S.mineUntil(bot, [nm], () => S.count(bot, nm), t, { maxMs: 240000 }); return S.count(bot, nm) >= t
    }
    case 'mine_ore': return X.mineOre(bot, String(a.ore), n, say)
    case 'craft': return S.craft(bot, String(a.item), n)
    case 'smelt': return S.smelt(bot, String(a.item), n)
    case 'build': return B.buildAny(bot, { kind: a.kind, name: a.name, url: a.url }, say)
    case 'design': return B.buildAny(bot, { description: String(a.description || 'small house') }, say)
    case 'hunt_food': return S.huntFood(bot, 8)
    case 'sort_inventory': return X.sortInventory(bot)
    case 'stash': return X.stash(bot, say)
    case 'escape_surface': return X.escapeToSurface(bot)
    case 'goto': if ([a.x, a.y, a.z].some(v => typeof v !== 'number')) return false; return S.goto(bot, new S.goals.GoalNear(a.x, a.y, a.z, 1), 120000)
    case 'explore': return S.explore(bot, 40)
    case 'sleep': return brain.trySleep(true)
    case 'wait': await new Promise(r => setTimeout(r, Math.min(30, a.seconds || 5) * 1000)); return true
    case 'say': say(String(a.text || '')); return true
    default: return false
  }
}
module.exports = { decide, execute, lookup }
