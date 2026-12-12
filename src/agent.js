// LLM planner: game state dekh ke agla high-level action chunta hai. Wiki lookup bhi kar sakta hai.
const llm = require('./llm')
const S = require('./skills')
const B = require('./builder')
const X = require('./skills2')
const { findItem, ORES } = require('./items')
const log = require('./log')

const SYSTEM = `You control a Minecraft survival bot (Java 1.20.4) that plays like a smart human. Pick the ONE best next high-level action.
Reply with JSON only: {"action":"...","args":{...},"why":"short reason"}
Actions:
- autopilot {}: continue the default survival progression (wood->tools->food->stone->shelter->torches->iron->armor->bed). Use when unsure.
- collect {item,n}: item = logs|cobblestone|coal|iron|diamond|sand|dirt or an exact block name
- mine_ore {ore,n}: ore = coal|copper|iron|lapis|gold|redstone|diamond (strip-mines at the right Y, then returns to surface)
- craft {item,n} | smelt {item} | build {kind: house|tower|wall|platform|pillar|pyramid}
- hunt_food {} | sort_inventory {} | stash {} | escape_surface {} | goto {x,y,z} | explore {} | sleep {} | wait {seconds}
- lookup {query}: search the Minecraft Wiki; the result is given back to you, then choose again.
- say {text}
Rules: health<8 => eat or avoid danger; night => shelter/sleep; do not repeat an action that just failed; prefer progress (better tools, armor, food, base).`

async function lookup(q) {
  try {
    const url = 'https://minecraft.wiki/api.php?action=query&format=json&prop=extracts&exintro=1&explaintext=1&exchars=900&generator=search&gsrlimit=1&gsrsearch=' + encodeURIComponent(q)
    const r = await fetch(url, { headers: { 'User-Agent': 'mc-bot/1.0' }, signal: AbortSignal.timeout(8000) })
    const j = await r.json()
    const pages = j.query && j.query.pages
    const p = pages && Object.values(pages)[0]
    return p ? `${p.title}: ${(p.extract || '').slice(0, 900)}` : 'no result'
  } catch (e) { return 'lookup failed: ' + e.message }
}

function snapshot(bot, info) {
  const inv = {}
  bot.inventory.items().forEach(i => inv[i.name] = (inv[i.name] || 0) + i.count)
  const hostile = Object.values(bot.entities).filter(e => e.position && S.HOSTILE.has(e.name) && e.position.distanceTo(bot.entity.position) < 16).map(e => e.name)
  const p = bot.entity.position
  return [
    `pos=${p.floored()} underground=${!X.atSurface(bot)} time=${bot.time ? bot.time.timeOfDay : '?'} (night=12600-23000)`,
    `hp=${Math.round(bot.health)}/20 food=${bot.food}/20 foodItems=${S.foodCount(bot)}`,
    `inventory: ${Object.entries(inv).slice(0, 30).map(([k, v]) => k + 'x' + v).join(', ') || 'empty'}`,
    `nearby hostiles: ${hostile.join(',') || 'none'}`,
    `home built: ${info.home ? 'yes at ' + info.home : 'no'}; autopilot next goal: ${info.nextGoal || 'none (all done)'}`,
    `recent results: ${(bot.__lessons || []).slice(-6).join(' | ') || 'none'}`,
  ].join('\n')
}

async function decide(bot, info) {
  if (!(await llm.check())) return null
  let extra = ''
  for (let i = 0; i < 3; i++) {
    const out = await llm.json(SYSTEM, snapshot(bot, info) + extra, { maxTokens: 220 })
    if (!out || !out.action) return null
    if (out.action === 'lookup' && out.args && out.args.query && i < 2) {
      const t = await lookup(String(out.args.query))
      log('LOOKUP', out.args.query, '->', t.slice(0, 120))
      extra += `\nWIKI(${out.args.query}): ${t}`
      continue
    }
    return out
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
    case 'build': return B.build(bot, String(a.kind || 'house'), {}, say)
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
