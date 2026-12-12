// Brain: reflexes (khana, ladai, tairna) + task queue + autonomous survival goals
const S = require('./skills')
const B = require('./builder')
const X = require('./skills2')
const agent = require('./agent')
const llm = require('./llm')
const Surv = require('./survival')
const World = require('./world')
const { sleep } = require('./util')
const log = require('./log')
const { Vec3 } = S

function createBrain(bot, cfg, say) {
  const st = bot.__state = { fighting: false, autonomous: cfg.autonomous, running: true }
  const queue = []
  let current = null
  const fails = {}   // goal -> { n, until }
  let home = null
  let lastSort = Date.now(), lastStash = Date.now(), lastPlan = 0, aiQueue = []
  const PLAN_GAP = parseInt(process.env.AI_PLAN_GAP_MS || '45000', 10)
  const api = { trySleep: (f) => trySleep(f) }

  const surv = Surv.install(bot, st)
  const world = World.install(bot)
  const isNight = () => bot.time && bot.time.timeOfDay >= 12600 && bot.time.timeOfDay <= 23000

  // ---------- reflexes ----------
  const reflex = setInterval(async () => {
    try {
      if (!bot.entity) return
      // paani me ho to tairo
      if (bot.entity.isInWater && !st.swimming) { st.swimming = true; bot.setControlState('jump', true) }
      else if (!bot.entity.isInWater && st.swimming) { st.swimming = false; bot.setControlState('jump', false) }
      // khana
      if (bot.food <= 14 && !bot.__eating && !st.fighting) S.eat(bot)
      // dushman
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
      const spot = home ? new Vec3(home.x + 1, home.y, home.z + 1) : bot.entity.position
      await S.gotoNear(bot, spot, 2, 30000)
      await S.placeItemNearby(bot, item.name)
      bed = bot.findBlock({ matching: bedIds, maxDistance: 8 })
      if (!bed) return false
    }
    await S.gotoNear(bot, bed.position, 2, 40000)
    try { await bot.sleep(bed); log('sleeping'); while (bot.isSleeping) { await sleep(2000); S.checkCancel(bot) } return true } catch (e) { return false }
  }

  // ---------- autonomous goals ----------
  const has = re => S.hasAny(bot, re)
  const goals = [
    {
      name: 'wooden_tools', done: () => has(/_pickaxe$/),
      run: async () => {
        if (S.logCount(bot) + Math.floor(S.plankCount(bot) / 4) < 4) await S.getLogs(bot, 5)
        await S.ensurePlanks(bot, 9); await S.ensureSticks(bot, 4)
        await S.craft(bot, 'wooden_pickaxe', 1)
        if (!has(/_sword$/)) await S.craft(bot, 'wooden_sword', 1)
      }
    },
    { name: 'food', done: () => S.foodCount(bot) >= 5 || bot.food >= 20 && S.foodCount(bot) >= 2, run: () => S.huntFood(bot, 8) },
    {
      name: 'stone_tools', done: () => has(/^(stone|iron|diamond|netherite)_pickaxe$/),
      run: async () => {
        await S.mineUntil(bot, ['stone', 'cobblestone'], () => S.count(bot, 'cobblestone'), 20, { maxMs: 240000 })
        await S.ensureSticks(bot, 4)
        await S.craft(bot, 'stone_pickaxe', 1)
        if (!has(/^(stone|iron|diamond)_sword$/)) await S.craft(bot, 'stone_sword', 1)
        if (!has(/_axe$/)) await S.craft(bot, 'stone_axe', 1)
      }
    },
    {
      name: 'toolset', done: () => has(/^(stone|iron|diamond)_axe$/) && has(/^(stone|iron|diamond)_shovel$/) && has(/^(stone|iron|diamond)_sword$/),
      run: async () => { await S.mineUntil(bot, ['stone', 'cobblestone'], () => S.count(bot, 'cobblestone'), 10, { maxMs: 120000 }); const c = await X.ensureToolset(bot); log('toolset crafted', c.join(',')) }
    },
    {
      name: 'shelter', done: () => !!home,
      run: async () => {
        const ok = await B.build(bot, 'house', { who: null }, say)
        if (bot.__lastBuild) { const l = bot.__lastBuild; home = new Vec3(l.x0 + 1, l.y0, l.z0 + 1); log('home set', home.toString()) }
        if (!ok && !home) home = bot.entity.position.floored() // retry loop se bachne ke liye
      }
    },
    {
      name: 'cook', done: () => !Object.keys(S.RAW_TO_COOKED).some(r => S.count(bot, r) > 0) || S.count(bot, 'cobblestone') < 8 && !bot.findBlock({ matching: bot.registry.blocksByName.furnace.id, maxDistance: 32 }),
      run: async () => { for (const r of Object.keys(S.RAW_TO_COOKED)) if (S.count(bot, r) > 0) await S.smelt(bot, r, S.count(bot, r)) }
    },
    {
      name: 'torches', done: () => S.count(bot, 'torch') >= 12,
      run: async () => {
        await X.mineOre(bot, 'coal', 4, say)
        await S.ensureSticks(bot, 4)
        if (S.count(bot, 'coal') > 0) await S.craft(bot, 'torch', 8)
      }
    },
    {
      name: 'iron_tools', done: () => has(/^(iron|diamond|netherite)_pickaxe$/),
      run: async () => {
        const raw = () => S.count(bot, 'raw_iron') + S.count(bot, 'iron_ingot')
        if (raw() < 5) await X.mineOre(bot, 'iron', 5 - raw(), say)
        if (S.count(bot, 'raw_iron') > 0) await S.smelt(bot, 'raw_iron', S.count(bot, 'raw_iron'))
        await S.ensureSticks(bot, 4)
        if (S.count(bot, 'iron_ingot') >= 3) await S.craft(bot, 'iron_pickaxe', 1)
        if (S.count(bot, 'iron_ingot') >= 2) await S.craft(bot, 'iron_sword', 1)
      }
    },
    {
      name: 'iron_gear', done: () => S.count(bot, 'iron_axe') > 0 && S.count(bot, 'iron_shovel') > 0 && S.hasItem(bot, 'shield') && (S.hasItem(bot, 'bucket') || S.hasItem(bot, 'water_bucket')),
      run: async () => {
        const ing = () => S.count(bot, 'iron_ingot') + S.count(bot, 'raw_iron')
        if (ing() < 10) await X.mineOre(bot, 'iron', 10 - ing(), say)
        if (S.count(bot, 'raw_iron') > 0) await S.smelt(bot, 'raw_iron', S.count(bot, 'raw_iron'))
        const c = await X.ensureIronGear(bot); log('iron gear crafted', c.join(','))
      }
    },
    {
      name: 'iron_armor', done: () => has(/iron_chestplate|diamond_chestplate|netherite_chestplate/) || S.count(bot, 'iron_chestplate') > 0,
      run: async () => {
        const raw = () => S.count(bot, 'raw_iron') + S.count(bot, 'iron_ingot')
        await X.mineOre(bot, 'iron', Math.max(1, 24 - raw()), say)
        if (S.count(bot, 'raw_iron') > 0) await S.smelt(bot, 'raw_iron', S.count(bot, 'raw_iron'))
        for (const p of ['iron_chestplate', 'iron_leggings', 'iron_helmet', 'iron_boots']) await S.craft(bot, p, 1)
        for (const [slot, re] of [['torso', /chestplate/], ['legs', /leggings/], ['head', /helmet/], ['feet', /boots/]]) {
          const it = bot.inventory.items().find(i => re.test(i.name)); if (it) await bot.equip(it, slot).catch(() => {})
        }
      }
    },
    {
      name: 'bed', done: () => has(/_bed$/) || !home,
      run: async () => {
        let g = 0
        while (!has(/_bed$/) && g++ < 3) {
          const wool = () => S.countRe(bot, /_wool$/)
          if (wool() < 3) {
            const sheep = Object.values(bot.entities).filter(e => e.name === 'sheep').sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0]
            if (!sheep) { await S.explore(bot, 40); continue }
            await S.gotoNear(bot, sheep.position, 2, 15000); await S.fight(bot, sheep, 10000); await S.pickupDrops(bot, 6)
          } else {
            await S.ensurePlanks(bot, 3)
            const color = bot.inventory.items().find(i => /_wool$/.test(i.name) && i.count >= 3)
            if (color) await S.craft(bot, color.name.replace('_wool', '_bed'), 1); else break
          }
        }
      }
    },
  ]

  async function runGoal() {
    const now = Date.now()
    if (isNight() && home && S.hasAny(bot, /_bed$/)) { if (await trySleep()) return }
    if (now - lastSort > 300000) { lastSort = now; await X.sortInventory(bot).catch(() => {}) }
    if (home && bot.inventory.emptySlotCount() < 4 && now - lastStash > 600000) { lastStash = now; current = { name: 'stash' }; await S.gotoNear(bot, home, 3, 40000).catch(() => {}); await X.stash(bot, say).catch(() => {}); current = null; return }
    // ---- AI planner: 1 call = multi-step plan; limit/error par autopilot ----
    if (!aiQueue.length && now - lastPlan > PLAN_GAP && await llm.check()) {
      lastPlan = Date.now()
      const nextGoal = (goals.find(g => { const f = fails[g.name]; if (f && f.until > now) return false; try { return !g.done() } catch (_) { return true } }) || {}).name
      const res = await agent.decide(bot, { home: home && home.toString(), nextGoal })
      if (res && res.plan.length) { aiQueue = res.plan; log('AI PLAN', JSON.stringify(res.plan.map(a => a.action)), '-', res.why) }
    }
    while (aiQueue.length) {
      const act = aiQueue.shift()
      if (act.action === 'autopilot') { aiQueue.length = 0; break }
      current = { name: 'AI:' + act.action }
      log('AI', act.action, JSON.stringify(act.args || {}))
      let ok = false
      try { ok = await agent.execute(bot, api, act, say) } catch (e) { if (e.cancelled) { current = null; aiQueue.length = 0; return } log('ai action error', e.message) }
      bot.__lessons = (bot.__lessons || []).concat(`${act.action} ${JSON.stringify(act.args || {})} -> ${ok ? 'ok' : 'FAILED'}`).slice(-12)
      if (!ok) aiQueue.length = 0
      current = null
      return
    }
    for (const g of goals) {
      const f = fails[g.name]
      if (f && f.until > now) continue
      let d = false
      try { d = g.done() } catch (_) { d = false }
      if (d) continue
      current = { name: g.name }
      log('GOAL', g.name)
      try {
        await g.run()
        let d2 = false; try { d2 = g.done() } catch (_) {}
        if (!d2) { const n = ((fails[g.name] || {}).n || 0) + 1; fails[g.name] = { n, until: Date.now() + Math.min(600000, 60000 * n) }; log('goal incomplete', g.name, 'retry after', Math.round(Math.min(600000, 60000 * n) / 1000), 's') }
        else delete fails[g.name]
      } catch (e) {
        if (e.cancelled) { current = null; return }
        log('goal error', g.name, e.message)
        const n = ((fails[g.name] || {}).n || 0) + 1; fails[g.name] = { n, until: Date.now() + 60000 * n }
      }
      current = null
      return
    }
    // sab ho gaya: idle me ghoomo, drops uthao
    current = { name: 'idle' }
    await S.pickupDrops(bot, 12).catch(() => {})
    if (isNight() && home) await S.gotoNear(bot, home, 3, 30000).catch(() => {})
    else await S.explore(bot, 25).catch(() => {})
    await sleep(2000)
    current = null
  }

  // atka hua ho (30s se same jagah) to task cancel karke thoda hatke ghoomo
  let lastPos = null, lastMove = Date.now()
  const watchdog = setInterval(() => {
    if (!bot.entity) return
    const p = bot.entity.position
    if (!lastPos || p.distanceTo(lastPos) > 1.5) { lastPos = p.clone(); lastMove = Date.now(); return }
    if (Date.now() - lastMove > 30000 && current && !bot.isSleeping && !st.fighting && !/smelt|build|follow/.test(current.name)) {
      log('STUCK', current.name, 'at', p.floored().toString(), 'y-block:', (bot.blockAt(p) || {}).name, 'below:', (bot.blockAt(p.offset(0, -1, 0)) || {}).name)
      lastMove = Date.now(); if (!X.atSurface(bot)) st.escape = true; else st.unstick = true
      bot.__cancel = true; bot.pathfinder.stop(); try { bot.collectBlock.cancelTask && bot.collectBlock.cancelTask() } catch (_) {}
      setTimeout(() => { bot.__cancel = false }, 900)
    }
  }, 5000)

  async function loop() {
    while (st.running) {
      try {
        if (st.escape) { st.escape = false; bot.__cancel = false; log('escape: pit/cave se bahar'); await X.escapeToSurface(bot).catch(() => {}) }
        if (st.unstick) { st.unstick = false; bot.__cancel = false; log('unstick: exploring'); await S.explore(bot, 18).catch(() => {}) }
        bot.__cancel = false
        if (queue.length) {
          const t = queue.shift(); current = { name: t.name }; log('TASK', t.name)
          try { await t.fn() } catch (e) { if (!e.cancelled) log('task error', t.name, e) }
          current = null
        } else if (st.autonomous) {
          await runGoal()
        } else await sleep(500)
      } catch (e) { log('loop error', e); await sleep(1000) }
      await sleep(100)
    }
  }

  function enqueue(name, fn, interrupt) {
    queue.push({ name, fn })
    if (interrupt) { bot.__cancel = true; bot.pathfinder.stop(); try { bot.collectBlock.cancelTask && bot.collectBlock.cancelTask() } catch (_) {}; setTimeout(() => { bot.__cancel = false }, 600) }
  }
  function cancelAll() { queue.length = 0; bot.__cancel = true; bot.pathfinder.stop(); bot.pvp.stop(); try { bot.collectBlock.cancelTask && bot.collectBlock.cancelTask() } catch (_) {}; setTimeout(() => { bot.__cancel = false }, 600) }

  const statusTimer = setInterval(() => {
    if (!bot.entity) return
    log(`STATUS hp=${Math.round(bot.health)} food=${bot.food} pos=${bot.entity.position.floored()} task=${current ? current.name : 'idle'} inv=${bot.inventory.items().length}`)
  }, 60000)

  loop()
  return {
    enqueue, cancelAll, trySleep, currentName: () => current && current.name,
    setAutonomous: v => { st.autonomous = v }, stop: () => { st.running = false; clearInterval(reflex); clearInterval(statusTimer); clearInterval(watchdog); try { surv.stop(); world.stop() } catch (_) {} cancelAll() },
  }
}

module.exports = { createBrain }
