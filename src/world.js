// World awareness: 100-200 block tak loaded chunks scan karke ore/lava/water/trees/structures ka map
const S = require('./skills')
const { ORES } = require('./items')
const log = require('./log')
const RADIUS = parseInt(process.env.SCAN_RADIUS || '56', 10)   // roz ka scan chhota (findBlocks sync hai, bot freeze na ho)
const FAR_RADIUS = parseInt(process.env.FAR_RADIUS || '128', 10)

const CATS = {
  coal: ORES.coal.blocks, copper: ORES.copper.blocks, iron: ORES.iron.blocks, lapis: ORES.lapis.blocks, gold: ORES.gold.blocks,
  redstone: ORES.redstone.blocks, diamond: ORES.diamond.blocks, emerald: ['emerald_ore', 'deepslate_emerald_ore'], debris: ['ancient_debris'],
  lava: ['lava'], water: ['water'], trees: S.LOGS, spawner: ['spawner'], chest: ['chest', 'barrel'], village: ['bell', 'hay_block', 'composter'],
  portal: ['end_portal_frame', 'nether_portal'], sand: ['sand'],
}
const NAMES = Object.keys(CATS)
function compass(dx, dz) { const a = (Math.atan2(dz, dx) * 180 / Math.PI + 360) % 360; return ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'][Math.round(a / 45) % 8] }

function install(bot) {
  const map = bot.__map = { cats: {}, animals: {}, updated: 0 }
  let i = 0
  const timer = setInterval(() => {
    if (!bot.entity || bot.__hazardBusy) return
    const name = NAMES[i++ % NAMES.length]
    try {
      const t0 = Date.now()
      const ids = CATS[name].map(n => bot.registry.blocksByName[n]).filter(Boolean).map(b => b.id)
      const found = ids.length ? bot.findBlocks({ matching: ids, maxDistance: RADIUS, count: name === 'water' || name === 'sand' ? 20 : 50 }) : []
      map.cats[name] = found; map.updated = Date.now()
      if (bot.__mem && found.length && /^(iron|gold|diamond|redstone|lapis|emerald|debris|spawner|chest|village|portal|lava)$/.test(name)) found.slice(0, 3).forEach(p => bot.__mem.addPoi(name, p))
      const dt = Date.now() - t0; if (dt > 400) log('scan slow', name, dt + 'ms')
    } catch (_) {}
    const an = {}
    for (const e of Object.values(bot.entities)) if (e.position && S.FOOD_ANIMALS.has(e.name) && e.position.distanceTo(bot.entity.position) < 64) an[e.name] = (an[e.name] || 0) + 1
    map.animals = an
  }, 4000)

  const farCache = {}
  bot.__world = {
    // door ka (128 block) scan, har category ke liye 40s me ek baar (kyunki heavy hai)
    far(cat) {
      const near = this.nearest(cat); if (near) return near
      const c = farCache[cat]
      if (c && Date.now() - c.t < 40000) return c.v
      let v = null
      try {
        const ids = CATS[cat].map(n => bot.registry.blocksByName[n]).filter(Boolean).map(b => b.id)
        const t0 = Date.now()
        const found = bot.findBlocks({ matching: ids, maxDistance: FAR_RADIUS, count: 12 })
        log('far scan', cat, found.length, 'found', (Date.now() - t0) + 'ms')
        if (found.length) { const me = bot.entity.position; found.sort((a, b) => a.distanceTo(me) - b.distanceTo(me)); const p = found[0]; v = { pos: p, dist: Math.round(p.distanceTo(me)), dir: compass(p.x - me.x, p.z - me.z), y: p.y, count: found.length } }
      } catch (_) {}
      farCache[cat] = { t: Date.now(), v }
      return v
    },
    nearest(cat) {
      const l = map.cats[cat]; if (!l || !l.length) return null
      const me = bot.entity.position
      let best = null, bd = 1e9
      for (const p of l) { const b = bot.blockAt(p); if (b && !CATS[cat].includes(b.name)) continue; const d = p.distanceTo(me); if (d < bd) { bd = d; best = p } } // khode ja chuke block chhodo
      return best && { pos: best, dist: Math.round(bd), dir: compass(best.x - me.x, best.z - me.z), y: best.y, count: l.length }
    },
    describe(short = false) {
      const out = []
      for (const c of NAMES) {
        if (['water', 'sand', 'trees', 'coal', 'copper'].includes(c) && short) continue
        const n = this.nearest(c); if (n) out.push(`${c}: ${n.count} found, nearest ${n.dist}m ${n.dir} (y=${n.y})`)
      }
      const an = Object.entries(map.animals).map(([k, v]) => k + 'x' + v).join(',')
      if (an) out.push('animals: ' + an)
      return out.join(' | ') || 'abhi scan ho raha hai...'
    },
  }
  return { stop: () => clearInterval(timer) }
}
module.exports = { install, CATS }
