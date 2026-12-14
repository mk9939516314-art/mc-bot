// Brain: reflexes + task queue (owner ke commands, sabse upar) + Mind (needs-based) + optional AI advisor
const S = require('./skills')
const X = require('./skills2')
const agent = require('./agent')
const llm = require('./llm')
const Surv = require('./survival')
const World = require('./world')
const Memory = require('./memory')
const Mind = require('./mind')
const P = require('./pvp')
const { findItem, ORES } = require('./items')
const { sleep } = require('./util')
const log = require('./log')
const { Vec3 } = S

function createBrain(bot, cfg, say) {
  const st = bot.__state = { fighting: false, autonomous: cfg.autonomous, running: true }
  const mem = bot.__mem = Memory.load()
  try { mem.checkWorld([bot.game && bot.game.dimension, bot.game && bot.game.hashedSeed != null ? String(bot.game.hashedSeed) : '', bot.spawnPoint ? bot.spawnPoint.floored().toString() : ''].join('|')) } catch (e) { log('world check err', e.message) }
  const queue = []
  let current = null, aiQueue = [], lastPlan = 0
  const PLAN_GAP = parseInt(process.env.AI_PLAN_GAP_MS || '45000', 10)
  const REFLECT_GAP = parseInt(process.env.AI_REFLECT_GAP_MS || String(25 * 60000), 10)
  let lastReflect = Date.now() - REFLECT_GAP + 5 * 60000   // pehla reflect ~5 min baad
  const owner = (cfg.owners && cfg.owners[0]) || ''
  const aiFail = {}   // action key -> {n, until}
  // koi bhi step 'hang' ho jaye to deadline par zabardasti roko (pehle 9 minute atakta tha)
  async function guarded(label, ms, fn) {
    let timer
    const p = Promise.resolve().then(fn)
    const to = new Promise(res => { timer = setTimeout(() => res('__timeout__'), ms) })
    try {
      const r = await Promise.race([p, to])
      if (r !== '__timeout__') return r
      log('DEADLINE:', label, Math.round(ms / 1000) + 's se zyada -> rok raha hoon')
      bot.__cancel = true; bot.pathfinder.stop(); try { bot.collectBlock.cancelTask && bot.collectBlock.cancelTask() } catch (_) {}; try { bot.pvp.stop() } catch (_) {}
      await Promise.race([p.catch(() => {}), sleep(6000)])
      mem.lesson(`${label}: deadline ${Math.round(ms / 1000)}s`)
      return false
    } finally { clearTimeout(timer) }
  }
  const surv = Surv.install(bot, st)
  const world = World.install(bot)
  const isNight = () => bot.time && bot.time.timeOfDay >= 12600 && bot.time.timeOfDay <= 23000
  const homeV = () => mem.data.home ? new Vec3(mem.data.home.x, mem.data.home.y, mem.data.home.z) : null

  // ---------- reflexes ----------
  const reflex = setInterval(async () => {
    try {
      if (!bot.entity || bot.__hazardBusy) return
      if (bot.food <= 14 && !bot.__eating && !st.fighting) S.eat(bot)
      if (!st.fighting) {
        const h = S.nearestHostile(bot, 6)
        if (h) {
          st.fighting = true
          log('FIGHT', h.name, 'dist', Math.round(h.position.distanceTo(bot.entity.position)), 'hp', Math.round(bot.health))
          bot.pathfinder.stop()
          try { await S.fight(bot, h, 15000) } catch (_) {} finally { st.fighting = false }
        }
      }
    } catch (e) { st.fighting = false }
  }, 500)

  async function trySleep(force = false) {
    if (!force && !isNight()) return false
    const bedIds = Object.values(bot.registry.blocksByName).filter(b => /_bed$/.test(b.name)).map(b => b.id)
    let bed = bot.findBlock({ matching: bedIds, maxDistance: 40 })
    if (!bed) {
      const item = bot.inventory.items().find(i => /_bed$/.test(i.name))
      if (!item) return false
      const h = homeV(); await S.gotoNear(bot, h || bot.entity.position, 2, 30000)
      const b = await S.placeItemNearby(bot, item.name); if (b) mem.station('bed', b.position)
      bed = bot.findBlock({ matching: bedIds, maxDistance: 8 })
      if (!bed) return false
    }
    mem.station('bed', bed.position)
    await S.gotoNear(bot, bed.position, 2, 40000)
    try { await bot.sleep(bed); log('sleeping'); while (bot.isSleeping) { await sleep(2000); S.checkCancel(bot) } return true } catch (e) { return false }
  }
  const api = { trySleep, owner, cancelAll: () => cancelAll(), mindStep: () => mind.step(), extra }
  const mind = Mind.create(bot, st, say, mem, api, cfg)
  const ownerEnt = () => owner && bot.players[owner] && bot.players[owner].entity
  async function extra(act) {
    const a = act.args || {}
    switch (act.action) {
      case 'come': { const e = ownerEnt(); if (!e) { say('Tum dikh nahi rahe. Coords bhejo: come x y z'); return false } return S.gotoNear(bot, e.position, 2, 60000) }
      case 'follow': { const t0 = Date.now(); while (Date.now() - t0 < 120000) { S.checkCancel(bot); const e = ownerEnt(); if (!e) break; await S.goto(bot, new S.goals.GoalFollow(e, 3), 4000).catch(x => { if (x.cancelled) throw x }); await sleep(400) } return true }
      case 'bring': {
        const n = Math.max(1, Math.min(64, parseInt(a.n, 10) || 8)); const raw = String(a.item || '').toLowerCase()
        const oreKey = Object.keys(ORES).find(k => raw.includes(k) || ORES[k].item === raw)
        let give
        if (oreKey) { await X.mineOre(bot, oreKey, n, say); give = ORES[oreKey].item }
        else { const it = findItem(raw); if (!it) return false; const t = it.count(bot) + n; await S.mineUntil(bot, it.blocks, () => it.count(bot), t, { maxMs: 240000 }); give = it.label }
        return X.giveTo(bot, owner, give, n)
      }
      case 'pvp': return P.duel(bot, String(a.name), say)
      default: return false
    }
  }

  async function think() {
    const now = Date.now()
    const llmOn = await llm.check()
    // self-improvement: reflect (lessons -> insights + tune)
    if (llmOn && now - lastReflect > REFLECT_GAP) {
      lastReflect = now; current = { name: 'reflect' }; mind.state.label = 'seekh raha hoon (reflect)'
      try { await agent.reflect(bot) } catch (e) { log('reflect err', e.message) } finally { current = null }
      return
    }
    // AI controller: ek call = multi-step plan (token-safe; limit par mind chalta rahega)
    if (llmOn && !aiQueue.length && now - lastPlan > PLAN_GAP) {
      lastPlan = Date.now()
      const res = await agent.decide(bot, { home: homeV() && homeV().toString(), suggest: mind.suggest(4) })
      if (res) res.plan = res.plan.filter(a => a.action !== 'build' && a.action !== 'design' && !(aiFail[JSON.stringify(a)] && aiFail[JSON.stringify(a)].until > Date.now())) // khud se ghar nahi; fail hue action 10 min tak nahi
      if (res && res.plan.length) { aiQueue = res.plan; log('AI PLAN', JSON.stringify(aiQueue.map(a => a.action)), '-', res.why) }
    }
    if (aiQueue.length) {
      const act = aiQueue.shift()
      current = { name: 'AI:' + act.action }; mind.state.label = 'AI: ' + act.action
      log('AI', act.action, JSON.stringify(act.args || {}))
      let ok = false
      try { ok = await guarded('AI:' + act.action, 240000, () => agent.execute(bot, api, act, say)) } catch (e) { if (e.cancelled) { current = null; aiQueue.length = 0; return } log('ai action error', e.message) }
      { const k = JSON.stringify(act); const f = aiFail[k] || { n: 0, until: 0 }; if (ok) delete aiFail[k]; else { f.n++; if (f.n >= 2) f.until = Date.now() + 600000; aiFail[k] = f } }
      bot.__lessons = (bot.__lessons || []).concat(`${act.action} ${JSON.stringify(act.args || {})} -> ${ok ? 'ok' : 'FAILED'}`).slice(-12)
      if (!ok) { aiQueue.length = 0; mem.lesson(`AI ${act.action} ${JSON.stringify(act.args || {}).slice(0, 60)} failed`) }
      current = null
      return
    }
    current = { name: 'mind' }
    try { await guarded('mind:' + mind.state.label, 240000, () => mind.step()) } finally { current = null }
  }

  // ---------- watchdog: atka hua ----------
  let lastPos = null, lastMove = Date.now()
  const watchdog = setInterval(() => {
    if (!bot.entity) return
    const p = bot.entity.position
    if (!lastPos || p.distanceTo(lastPos) > 1.5) { lastPos = p.clone(); lastMove = Date.now(); return }
    const busyName = current ? (current.name === 'mind' ? mind.state.label : current.name) : ''
    if (Date.now() - lastMove > 30000 && current && !bot.isSleeping && !st.fighting && !/smelt|build|follow|ghar|so raha|aaram|sehat/.test(busyName)) {
      log('STUCK', busyName, 'at', p.floored().toString(), 'in:', (bot.blockAt(p) || {}).name, 'below:', (bot.blockAt(p.offset(0, -1, 0)) || {}).name)
      lastMove = Date.now(); if (!X.atSurface(bot)) st.escape = true; else st.unstick = true
      bot.__cancel = true; bot.pathfinder.stop(); try { bot.collectBlock.cancelTask && bot.collectBlock.cancelTask() } catch (_) {}
      setTimeout(() => { bot.__cancel = false }, 900)
    }
  }, 5000)

  bot.on('death', () => { lastReflect = Date.now() - REFLECT_GAP + 120000; try { mem.noteDeath(bot.entity.position); mem.lesson('mar gaya at ' + bot.entity.position.floored()) } catch (_) {} })

  async function loop() {
    while (st.running) {
      try {
        if (st.escape) { st.escape = false; bot.__cancel = false; log('escape: pit/cave se bahar'); await X.escapeToSurface(bot).catch(() => {}) }
        if (st.unstick) { st.unstick = false; bot.__cancel = false; log('unstick: exploring'); await S.explore(bot, 18).catch(() => {}) }
        bot.__cancel = false
        if (queue.length) {
          const t = queue.shift(); current = { name: t.name }; mind.state.label = 'owner ka kaam: ' + t.name; log('TASK', t.name)
          try { await t.fn() } catch (e) { if (!e.cancelled) log('task error', t.name, e) }
          current = null
        } else if (st.autonomous) {
          await think()
        } else await sleep(500)
      } catch (e) { if (!e.cancelled) log('loop error', e.message || e); await sleep(1000) }
      await sleep(100)
    }
  }

  function enqueue(name, fn, interrupt) {
    queue.push({ name, fn }); aiQueue.length = 0
    if (interrupt) { bot.__cancel = true; bot.pathfinder.stop(); try { bot.collectBlock.cancelTask && bot.collectBlock.cancelTask() } catch (_) {}; setTimeout(() => { bot.__cancel = false }, 600) }
  }
  function cancelAll() { queue.length = 0; aiQueue.length = 0; bot.__cancel = true; bot.pathfinder.stop(); bot.pvp.stop(); try { bot.collectBlock.cancelTask && bot.collectBlock.cancelTask() } catch (_) {}; setTimeout(() => { bot.__cancel = false }, 600) }

  const statusTimer = setInterval(() => {
    if (!bot.entity) return
    log(`STATUS hp=${Math.round(bot.health)} food=${bot.food} pos=${bot.entity.position.floored()} doing="${mind.state.label}" inv=${bot.inventory.items().length} home=${mem.data.home ? 'yes' : 'no'} explored=${mem.visitedCount()} anchor=${mem.data.anchor ? Math.round(Math.hypot(bot.entity.position.x - (mem.data.home || mem.data.anchor).x, bot.entity.position.z - (mem.data.home || mem.data.anchor).z)) : '?'}m`)
  }, 60000)

  loop()
  return {
    enqueue, cancelAll, trySleep, mind, mem, api,
    currentName: () => mind.state.label,
    setAutonomous: v => { st.autonomous = v },
    stop: () => { st.running = false; clearInterval(reflex); clearInterval(statusTimer); clearInterval(watchdog); try { surv.stop(); world.stop(); mem.save() } catch (_) {} cancelAll() },
  }
}
module.exports = { createBrain }
