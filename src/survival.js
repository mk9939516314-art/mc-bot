// Survival instincts: drowning, lava/fire, suffocation, creeper, low HP, unknown damage, starvation, cobweb
const S = require('./skills')
const X = require('./skills2')
const { goals } = S
const { sleep } = require('./util')
const log = require('./log')

const LIQ = /^(water|lava|flowing_water|flowing_lava)$/
const HOT = /^(fire|soul_fire|lava|magma_block|campfire|soul_campfire|cactus|sweet_berry_bush|wither_rose|flowing_lava)$/

function install(bot, st) {
  let busy = false, waterSince = 0, eyeSolidSince = 0, lastHp = bot.health
  let hurts = [], creeperFlees = [], lastFood = 0
  const isSafeStand = (p) => {
    const f = bot.blockAt(p), h = bot.blockAt(p.offset(0, 1, 0)), g = bot.blockAt(p.offset(0, -1, 0))
    if (!f || !h || !g) return false
    if (f.boundingBox !== 'empty' || h.boundingBox !== 'empty' || LIQ.test(f.name) || LIQ.test(h.name) || HOT.test(f.name)) return false
    if (g.boundingBox !== 'block' || LIQ.test(g.name) || HOT.test(g.name)) return false
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = bot.blockAt(p.offset(dx, 0, dz)); if (n && /lava|fire/.test(n.name)) return false }
    return true
  }
  function nearestSafe(r = 18) {
    const me = bot.entity.position
    const cands = bot.findBlocks({ matching: b => b.boundingBox === 'block' && !LIQ.test(b.name) && !HOT.test(b.name), maxDistance: r, count: 120 })
    return cands.map(c => c.offset(0, 1, 0)).filter(isSafeStand).sort((a, b) => a.distanceTo(me) - b.distanceTo(me))[0] || null
  }
  async function lock(name, fn, maxMs = 12000) {
    if (busy) return
    busy = true; bot.__hazardBusy = true; st.fighting = true
    log('HAZARD', name, `hp=${Math.round(bot.health)} oxygen=${bot.oxygenLevel}`)
    try { bot.pathfinder.stop(); try { bot.pvp.stop() } catch (_) {} await Promise.race([fn(), sleep(maxMs)]) }
    catch (e) { log('hazard err', name, e.message) }
    finally { bot.pathfinder.stop(); for (const c of ['jump', 'forward', 'back', 'sprint']) bot.setControlState(c, false); st.fighting = false; bot.__hazardBusy = false; busy = false }
  }
  // pathfinder pani me bharosemand nahi: seedha controls se tairo
  let safeCache = { t: 0, v: null }
  const swimTo = async (maxMs = 15000) => {
    const t0 = Date.now()
    while (Date.now() - t0 < maxMs && bot.entity.isInWater) {
      if (Date.now() - safeCache.t > 1500) safeCache = { t: Date.now(), v: nearestSafe(Date.now() - t0 > 6000 ? 40 : 20) }
      bot.setControlState('jump', true)
      const t = safeCache.v
      if (t) { try { await bot.lookAt(t.offset(0.5, 0.6, 0.5), true) } catch (_) {} bot.setControlState('forward', true); bot.setControlState('sprint', true) }
      else { bot.setControlState('forward', true) }
      await sleep(150)
    }
    // kinare par aake thoda aage badho
    bot.setControlState('jump', false); await sleep(200)
  }
  const toSafe = async (r = 18) => {
    const t = nearestSafe(r)
    if (t) { bot.setControlState('jump', true); await bot.pathfinder.goto(new goals.GoalNear(t.x, t.y, t.z, 1)).catch(() => {}) }
    else { bot.setControlState('jump', true); bot.setControlState('forward', true); await sleep(2500) }
  }

  const leaveWater = () => lock('water/drowning', async () => { await swimTo(15000); if (bot.entity.isInWater) await X.escapeToSurface(bot, { maxMs: 20000 }).catch(() => {}) }, 40000)
  const fleeFire = () => lock('fire/lava', async () => {
    const water = bot.onFire ? bot.findBlock({ matching: bot.registry.blocksByName.water.id, maxDistance: 8 }) : null
    if (water) await bot.pathfinder.goto(new goals.GoalNear(water.position.x, water.position.y, water.position.z, 0)).catch(() => {})
    else await toSafe(14)
  }, 10000)
  const digOut = (b) => lock('suffocation', async () => { await X.digAt(bot, b.position); bot.setControlState('jump', true); await sleep(400) }, 5000)
  const fleeFrom = (ent, why, ms = 4000) => lock(why, async () => {
    bot.pathfinder.setGoal(new goals.GoalInvert(new goals.GoalFollow(ent, 12)), true)
    const t0 = Date.now()
    while (Date.now() - t0 < ms && ent.isValid && ent.position.distanceTo(bot.entity.position) < 10) { bot.setControlState('sprint', true); await sleep(200) }
    bot.pathfinder.setGoal(null)
  }, ms + 1500)

  const tick = setInterval(() => {
    try {
      if (!bot.entity || bot.health <= 0) return
      const e = bot.entity, p = e.position
      // --- pani ---
      if (e.isInWater) { if (!waterSince) waterSince = Date.now() } else waterSince = 0
      const eye = bot.blockAt(p.offset(0, 1.6, 0))
      const headWater = eye && /water/.test(eye.name)
      if (!busy && !bot.__mlgBusy && waterSince && ((headWater && ((bot.oxygenLevel !== undefined && bot.oxygenLevel <= 14) || Date.now() - waterSince > 2500)) || Date.now() - waterSince > 7000)) return void leaveWater()
      // --- aag / lava ---
      const feet = bot.blockAt(p), flags = e.metadata && typeof e.metadata[0] === 'number' ? e.metadata[0] : 0
      bot.onFire = !!(flags & 1)
      if (!busy && (e.isInLava || bot.onFire || (feet && HOT.test(feet.name)))) return void fleeFire()
      // --- dam ghutna (block ke andar) ---
      if (eye && eye.boundingBox === 'block' && !/glass|leaves/.test(eye.name)) { if (!eyeSolidSince) eyeSolidSince = Date.now(); else if (!busy && Date.now() - eyeSolidSince > 900) { eyeSolidSince = 0; return void digOut(eye) } } else eyeSolidSince = 0
      // --- cobweb ---
      if (feet && /cobweb/.test(feet.name) && !busy) { X.digAt(bot, feet.position).catch(() => {}); return }
      // --- creeper ---
      const cr = Object.values(bot.entities).find(x => x.name === 'creeper' && x.position && x.position.distanceTo(p) < 6)
      if (cr && !busy) {
        const now = Date.now(); creeperFlees = creeperFlees.filter(t => now - t < 20000)
        if (creeperFlees.length < 2 && bot.health > 4) { creeperFlees.push(now); return void fleeFrom(cr, 'creeper', 3500) }
      }
      // --- kam HP + dushman ---
      if (bot.health <= 7 && !busy) {
        const h = S.nearestHostile(bot, 12)
        if (h) {
          if (S.foodCount(bot) > 0 || bot.inventory.items().some(i => /golden_apple/.test(i.name))) S.eat(bot).catch(() => {})
          return void fleeFrom(h, 'low-hp flee', 5000)
        }
      }
      // --- bhukh ---
      if (bot.food <= 3 && S.foodCount(bot) === 0 && !busy && Date.now() - lastFood > 60000) { lastFood = Date.now(); lock('starving -> hunt', () => S.huntFood(bot, 5, 50000), 55000) }
    } catch (err) { log('survival err', err.message) }
  }, 250)

  // --- anjaan damage ---
  bot.on('health', () => {
    if (bot.health < lastHp - 0.4) {
      const now = Date.now(); hurts = hurts.filter(t => now - t < 6000); hurts.push(now)
      const known = bot.entity.isInWater || bot.onFire || bot.entity.isInLava || S.nearestHostile(bot, 12) || bot.food <= 0 || bot.oxygenLevel <= 2
      const ranged = Object.values(bot.entities).find(x => x.position && /^(skeleton|stray|pillager|blaze)$/.test(x.name) && x.position.distanceTo(bot.entity.position) < 32)
      if (!known && ranged && hurts.length >= 2 && !busy) {
        log('RANGED DAMAGE from', ranged.name, '-> ladta hoon')
        lock('ranged attacker', async () => { await S.gotoNear(bot, ranged.position, 3, 8000); await S.fight(bot, ranged, 12000) }, 22000)
      } else if (!known && hurts.length >= 2 && !busy) {
        const near = Object.values(bot.entities).filter(x => x.position && x !== bot.entity && x.position.distanceTo(bot.entity.position) < 24).map(x => x.name || x.type).slice(0, 8)
        log('UNKNOWN DAMAGE near=[' + near + '] feet=' + (bot.blockAt(bot.entity.position) || {}).name + ' head=' + (bot.blockAt(bot.entity.position.offset(0, 1, 0)) || {}).name + ' hp=' + Math.round(bot.health))
        lock('unknown damage', async () => { const a = Math.random() * 6.28; await bot.pathfinder.goto(new goals.GoalXZ(Math.floor(bot.entity.position.x + Math.cos(a) * 9), Math.floor(bot.entity.position.z + Math.sin(a) * 9))).catch(() => {}) }, 8000)
      }
    }
    lastHp = bot.health
  })
  return { stop: () => clearInterval(tick) }
}
module.exports = { install }
