// MIND: needs-based decision engine (fixed loop nahi). Har cycle me halat dekh ke sabse zaroori kaam chunta hai,
// chhota bounded step karta hai, phir dobara sochta hai. Fail hone par cooldown + escalate + owner se madad maangta hai.
const S = require('./skills')
const X = require('./skills2')
const B = require('./builder')
const { sleep } = require('./util')
const log = require('./log')
const { Vec3, goals } = S

function create(bot, st, say, mem, api, cfg) {
  const cd = {}
  const recent = {}
  let lastId = null, repeat = 0, lastSort = Date.now(), lastSay = {}
  const state = { label: 'shuru ho raha hoon', why: '' }
  const c = n => S.count(bot, n)
  const has = re => S.hasAny(bot, re)
  const night = () => bot.time && bot.time.timeOfDay >= 12600 && bot.time.timeOfDay <= 23000
  const homeV = () => mem.data.home ? new Vec3(mem.data.home.x, mem.data.home.y, mem.data.home.z) : null
  const nearHome = (r = 14) => { const h = homeV(); return !!h && bot.entity.position.distanceTo(h) < r }
  const woodUnits = () => S.logCount(bot) + Math.floor(S.plankCount(bot) / 4)
  const TIERS = ['wooden', 'golden', 'stone', 'iron', 'diamond', 'netherite']
  const tier = kind => { const t = bot.inventory.items().filter(i => i.name.endsWith('_' + kind)).map(i => TIERS.findIndex(x => i.name.startsWith(x))); return t.length ? Math.max(...t) : -1 }
  const F = id => (cd[id] && cd[id].fails) || 0
  const owner = (cfg.owners && cfg.owners[0]) || ''
  const ROAM = parseInt(process.env.MC_ROAM || '350', 10)       // anchor (ghar/spawn) se zyada door nahi bhatakna
  if (!mem.data.anchor) { const sp = bot.spawnPoint || bot.entity.position; mem.data.anchor = { x: Math.floor(sp.x), z: Math.floor(sp.z) } }
  const anchorV = () => { const h = mem.data.home; const a = h || mem.data.anchor; return { x: a.x, z: a.z } }
  const distAnchor = () => { const a = anchorV(), me = bot.entity.position; return Math.hypot(me.x - a.x, me.z - a.z) }
  const T = (k, d) => { const v = mem.data.tune && mem.data.tune[k]; return Number.isFinite(v) ? v : d }
  const hasBedItem = () => has(/_bed$/)
  const bedPlaced = () => !!mem.data.stations.bed
  const hostileNear = () => !!S.nearestHostile(bot, 12)

  async function goHome(r = 3) { const h = homeV(); if (h) await S.gotoNear(bot, h, r, 70000) }

  // ---------- bounded actions ----------
  async function getWood() { if (F('wood')) await S.explore(bot, 40 + 30 * F('wood')); await S.getLogs(bot, S.logCount(bot) + 8) }
  async function woodKit() {
    await S.ensurePlanks(bot, 9); await S.ensureSticks(bot, 4)
    if (tier('pickaxe') < 0) await S.craft(bot, 'wooden_pickaxe', 1)
    if (tier('sword') < 0) await S.craft(bot, 'wooden_sword', 1)
    if (tier('axe') < 0 && S.plankCount(bot) >= 3) await S.craft(bot, 'wooden_axe', 1)
  }
  async function stoneKit() {
    await S.mineUntil(bot, ['stone', 'cobblestone'], () => c('cobblestone'), Math.max(c('cobblestone'), 0) + 16, { maxMs: 120000 })
    await X.ensureToolset(bot)
    return tier('pickaxe') >= 2
  }
  async function buildHome() {
    const ok = await B.build(bot, 'house', { who: null }, say)
    const l = bot.__lastBuild
    if (ok && l && l.kind === 'house') { mem.setHome(new Vec3(l.x0 + 1, l.y0, l.z0 + 1)); mem.data.stats.builds++; return true }
    return false
  }
  async function stations() {
    await goHome(3)
    let did = false
    if (!S.nearestTable(bot, 16)) { const t = await S.ensureTable(bot); if (t) did = true }
    const fid = bot.registry.blocksByName.furnace.id
    if (!bot.findBlock({ matching: fid, maxDistance: 16 }) && c('cobblestone') >= 8) { const f = await S.ensureFurnace(bot); if (f) did = true }
    const cid = bot.registry.blocksByName.chest.id
    if (!bot.findBlock({ matching: cid, maxDistance: 16 })) {
      if (!S.hasItem(bot, 'chest')) { await S.ensurePlanks(bot, 8); await S.craft(bot, 'chest', 1) }
      if (await S.placeItemNearby(bot, 'chest')) did = true
    }
    for (const [name, id] of [['table', bot.registry.blocksByName.crafting_table.id], ['furnace', fid], ['chest', cid]]) { const b = bot.findBlock({ matching: id, maxDistance: 16 }); if (b) mem.station(name, b.position) }
    return did
  }
  const stationsMissing = () => !mem.data.stations.table || !mem.data.stations.furnace || !mem.data.stations.chest
  async function torches() {
    if (c('coal') + c('charcoal') < 2) await X.mineOre(bot, 'coal', 3, say)
    await S.ensureSticks(bot, 2)
    const b = c('torch'); if (c('coal') + c('charcoal') > 0) await S.craft(bot, 'torch', 8)
    return c('torch') > b
  }
  async function ironKit() {
    const raw = () => c('raw_iron') + c('iron_ingot')
    if (raw() < 5) await X.mineOre(bot, 'iron', 5 - raw(), say)
    if (c('raw_iron') > 0) await S.smelt(bot, 'raw_iron', c('raw_iron'))
    await S.ensureSticks(bot, 4)
    if (c('iron_ingot') >= 3) await S.craft(bot, 'iron_pickaxe', 1)
    if (c('iron_ingot') >= 2) await S.craft(bot, 'iron_sword', 1)
    return tier('pickaxe') >= 3
  }
  async function ironGear() {
    const ing = () => c('iron_ingot') + c('raw_iron')
    if (ing() < 10) await X.mineOre(bot, 'iron', 10 - ing(), say)
    if (c('raw_iron') > 0) await S.smelt(bot, 'raw_iron', c('raw_iron'))
    const out = await X.ensureIronGear(bot); return out.length > 0
  }
  async function armor() {
    const ing = () => c('iron_ingot') + c('raw_iron')
    if (ing() < 24) await X.mineOre(bot, 'iron', 24 - ing(), say)
    if (c('raw_iron') > 0) await S.smelt(bot, 'raw_iron', c('raw_iron'))
    for (const p of ['iron_chestplate', 'iron_leggings', 'iron_helmet', 'iron_boots']) await S.craft(bot, p, 1)
    for (const [slot, re] of [['torso', /chestplate/], ['legs', /leggings/], ['head', /helmet/], ['feet', /boots/]]) { const it = bot.inventory.items().find(i => re.test(i.name)); if (it) await bot.equip(it, slot).catch(() => {}) }
    return has(/iron_chestplate/) || bot.inventory.slots[6] != null
  }
  const hasArmor = () => !!bot.inventory.slots[6] || has(/_chestplate$/)
  async function diamonds() { return X.mineOre(bot, 'diamond', 3, say) }
  async function bedRun() {
    let g = 0
    while (!hasBedItem() && g++ < 3) {
      if (S.countRe(bot, /_wool$/) < 3) {
        const sheep = Object.values(bot.entities).filter(e => e.name === 'sheep').sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0]
        if (!sheep) { await S.explore(bot, 45); continue }
        await S.gotoNear(bot, sheep.position, 2, 15000); await S.fight(bot, sheep, 10000); await S.pickupDrops(bot, 6)
      } else {
        await S.ensurePlanks(bot, 3)
        const w = bot.inventory.items().find(i => /_wool$/.test(i.name) && i.count >= 3)
        if (w) await S.craft(bot, w.name.replace('_wool', '_bed'), 1); else break
      }
    }
    if (hasBedItem() && homeV()) { await goHome(2); const it = bot.inventory.items().find(i => /_bed$/.test(i.name)); const b = await S.placeItemNearby(bot, it.name); if (b) mem.station('bed', b.position) }
    return hasBedItem() || bedPlaced()
  }
  async function recover() {
    const d = mem.data.deaths[mem.data.deaths.length - 1]; if (!d) return false
    say('Maut wali jagah se saaman utha raha hoon.')
    await S.gotoNear(bot, new Vec3(d.x, d.y, d.z), 2, 90000); await S.pickupDrops(bot, 16); d.recovered = true; return true
  }
  async function sleepNight() { await goHome(2); const ok = await api.trySleep(true); if (!ok) await sleep(4000); return true }
  async function nightStay() {
    if (!nearHome()) await goHome(3)
    await X.sortInventory(bot).catch(() => {}); await sleep(15000); return true
  }
  async function heal() { await S.eat(bot).catch(() => {}); await sleep(8000); return true }
  async function returnToAnchor() {
    const a = anchorV(); let hops = 0
    say('Bahut door aa gaya, wapas base ki taraf ja raha hoon.')
    while (distAnchor() > ROAM * 0.4 && hops++ < 10) {
      const me = bot.entity.position, dx = a.x - me.x, dz = a.z - me.z, d = Math.hypot(dx, dz), step = Math.min(d, 110)
      await S.goto(bot, new goals.GoalXZ(Math.floor(me.x + dx / d * step), Math.floor(me.z + dz / d * step)), 90000)
      S.checkCancel(bot)
    }
    return true
  }
  async function makeCamp() {
    if (!X.atSurface(bot)) await X.escapeToSurface(bot).catch(() => {})
    mem.setHome(bot.entity.position)
    say('Yahan apna camp bana raha hoon (table, furnace, chest).')
    return stations()
  }
  async function exploreLearn() {
    const me = bot.entity.position, dist = T('exploreBase', 55) + 15 * Math.min(F('explore'), 6)
    let best = null, bs = 1e9
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + Math.random() * 0.4
      const tx = me.x + Math.cos(a) * dist, tz = me.z + Math.sin(a) * dist
      const an = anchorV(); const dA = Math.hypot(tx - an.x, tz - an.z); if (dA > ROAM) continue
      let seen = dA > ROAM * 0.7 ? 40 : 0; for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) if (mem.isVisited(Math.floor(tx / 16) + dx, Math.floor(tz / 16) + dz)) seen++
      if (seen < bs) { bs = seen; best = [tx, tz] }
    }
    if (!best) return returnToAnchor()
    await S.goto(bot, new goals.GoalXZ(Math.floor(best[0]), Math.floor(best[1])), 70000)
    return true
  }
  const farPlaced = () => { const h = homeV(), me = bot.entity.position; return (mem.data.placed || []).filter(p => /^(crafting_table|furnace)$/.test(p.type) && (!h || Math.hypot(h.x - p.x, h.z - p.z) > 25) && Math.hypot(me.x - p.x, me.z - p.z) < 70 && Math.hypot(me.x - p.x, me.z - p.z) > 20) }
  async function reclaim() { const p = farPlaced()[0]; if (!p) return false; return S.reclaimBlock(bot, new Vec3(p.x, p.y, p.z)) }
  async function stash() { await goHome(3); const n = await X.stash(bot, say); const d = await X.dropJunk(bot); return n + d > 0 }
  async function sortInv() { lastSort = Date.now(); await X.sortInventory(bot); return true }

  // ---------- needs ----------
  function compute() {
    const N = []
    const add = (id, label, u, run, o = {}) => { if (u > 0) N.push({ id, label, u, run, ...o }) }
    const pick = tier('pickaxe'), sword = tier('sword'), hp = bot.health, foodN = S.foodCount(bot), h = homeV()
    const lastDeath = mem.data.deaths[mem.data.deaths.length - 1]
    add('recover', 'maut wala saaman wapas', lastDeath && !lastDeath.recovered && Date.now() - lastDeath.t < 240000 ? 86 : 0, recover, { surface: true, outdoor: true })
    add('heal', 'sehat theek kar raha hoon', hp < 10 && !hostileNear() ? 68 : 0, heal, { free: true })
    add('sleep', 'raat hai, so raha hoon', night() && h && (hasBedItem() || bedPlaced()) ? 90 : 0, sleepNight, { free: true })
    add('night_stay', 'raat me ghar ke andar', night() && h && !(hasBedItem() || bedPlaced()) ? (nearHome() ? 34 : 82) : 0, nightStay, { free: true })
    add('food', 'khana jama', foodN < 3 ? 74 + (bot.food < 10 ? 14 : 0) : foodN < T('foodTarget', 6) ? 38 : 0, async () => S.huntFood(bot, 8, 90000), { outdoor: true, hint: () => 'jaanwar nahi mil rahe' })
    add('wood', 'lakdi jama', pick < 0 && woodUnits() < 5 ? 88 : woodUnits() < 6 ? 30 : 0, getWood, { surface: true, outdoor: true, hint: () => 'ped nahi mil rahe' })
    add('kit_wood', 'wooden tools', (pick < 0 && woodUnits() >= 3) ? 92 : (sword < 0 && woodUnits() >= 2 ? 55 : 0), woodKit)
    add('stone_kit', 'stone tools', pick >= 0 && pick < 2 ? 70 : 0, stoneKit, { outdoor: true, hint: () => 'patthar nahi mil raha' })
    add('toolset', 'tools poore karna', pick >= 2 && (tier('axe') < 2 || tier('shovel') < 2 || sword < 2) ? 46 : 0, async () => { await S.mineUntil(bot, ['stone', 'cobblestone'], () => c('cobblestone'), 10, { maxMs: 90000 }); return (await X.ensureToolset(bot)).length > 0 }, { outdoor: true })
    // ghar sirf owner ke bolne par banta hai (chat se build). Khud sirf chhota 'camp' (table/furnace/chest) banata hai.
    add('return_anchor', 'base ke paas wapas', distAnchor() > ROAM ? 78 : 0, returnToAnchor, { outdoor: true })
    add('camp', 'camp banana', !h && pick >= 2 ? 45 : 0, makeCamp, { outdoor: true })
    add('stations', 'ghar me table/furnace/chest', h && stationsMissing() && pick >= 0 ? 37 : 0, stations)
    add('torches', 'torches', pick >= 0 && c('torch') < T('torchTarget', 6) ? 35 : 0, torches, { outdoor: true, hint: () => 'coal nahi mil raha' })
    add('blocks', 'building blocks (cobblestone)', pick >= 0 && c('cobblestone') < T('blocksTarget', 24) ? 24 : 0, async () => S.mineUntil(bot, ['stone', 'cobblestone'], () => c('cobblestone'), 48, { maxMs: 100000 }), { outdoor: true })
    add('iron_kit', 'iron tools', pick >= 2 && pick < 3 ? 52 : 0, ironKit, { outdoor: true, hint: () => 'iron nahi mil raha' })
    add('bed', 'bed banana', h && !hasBedItem() && !bedPlaced() && pick >= 0 ? 41 : 0, bedRun, { surface: true, outdoor: true, hint: () => 'bhed (wool) nahi mil rahi' })
    add('iron_gear', 'shield/bucket/iron tools', pick >= 3 && !(S.hasItem(bot, 'shield') && (S.hasItem(bot, 'bucket') || S.hasItem(bot, 'water_bucket')) && tier('axe') >= 3 && tier('shovel') >= 3) ? 40 : 0, ironGear, { outdoor: true })
    add('armor', 'iron armor', pick >= 3 && !hasArmor() ? 39 : 0, armor, { outdoor: true })
    add('diamond', 'diamond dhundhna', pick >= 3 && hasArmor() && c('diamond') < 5 ? 31 : 0, diamonds, { outdoor: true, hint: () => 'diamond nahi dikha' })
    add('reclaim', 'purane table/furnace wapas uthana', farPlaced().length ? 23 : 0, reclaim, { outdoor: true })
    add('stash', 'saaman chest me rakhna', h && bot.inventory.emptySlotCount() < 4 ? 62 : 0, stash)
    add('sort', 'inventory sort', Date.now() - lastSort > 300000 ? 14 : 0, sortInv, { free: true })
    add('explore', 'nayi jagah dekhna / seekhna', 17, exploreLearn, { surface: true, outdoor: true, free: false })
    return N
  }

  const progressKey = () => bot.inventory.items().reduce((a, i) => a + i.count, 0) + mem.visitedCount() * 0.01 + (mem.data.home ? 1000 : 0) + Object.keys(mem.data.stations).length * 77 + (night() ? 0 : 0)

  async function step() {
    const now = Date.now()
    let list = compute()
    if (night()) list.forEach(n => { if (n.surface || (n.outdoor && T('nightMining', 1) === 0)) n.u *= 0.3 })
    list = list.filter(n => !(cd[n.id] && cd[n.id].until > now)).map(n => ({ ...n, score: n.u + Math.random() * 3 - (n.id === lastId ? Math.min(repeat, 4) * 2 : 0) }))
    list.sort((a, b) => b.score - a.score)
    const n = list[0]
    if (!n) { state.label = 'aaram'; await sleep(3000); return }
    if (n.id === lastId) repeat++; else { repeat = 0; lastId = n.id }
    state.label = n.label; state.why = `urgency ${Math.round(n.u)}`
    log('MIND ->', n.id, `(${Math.round(n.u)})`, 'hp', Math.round(bot.health), 'food', bot.food, 'inv', bot.inventory.items().length)
    const before = progressKey()
    let ok = false
    try { ok = await n.run() } catch (e) { if (e.cancelled) throw e; log('mind step error', n.id, e.message) }
    mem.visit(bot.entity.position)
    const arr = (recent[n.id] = (recent[n.id] || []).filter(t => Date.now() - t < 30000)); arr.push(Date.now())
    const spinning = arr.length >= 3
    const progressed = (progressKey() !== before || n.free) && !spinning
    if (progressed) { delete cd[n.id]; return }
    if (spinning) log('MIND: loop pakda', n.id, '-> cooldown')
    const f = F(n.id) + 1, wait = Math.min(900000, 45000 * 2 ** (f - 1))
    cd[n.id] = { fails: f, until: Date.now() + wait }
    mem.lesson(`${n.id} fail#${f} (cooldown ${Math.round(wait / 1000)}s) pos=${bot.entity.position.floored()}`)
    log('MIND fail', n.id, 'fails', f, 'cooldown', Math.round(wait / 1000) + 's')
    if (f >= 3 && Date.now() - (lastSay[n.id] || 0) > 1200000) {
      lastSay[n.id] = Date.now()
      say(`${owner ? owner + ', ' : ''}mujhe "${n.label}" me dikkat aa rahi hai${n.hint ? ' (' + n.hint() + ')' : ''}. Madad kar sakte ho? (jaise: "mujhe lakdi do" ya "ped dikhao")`)
    }
  }
  const suggest = (k = 4) => { const now = Date.now(); return compute().filter(n => !(cd[n.id] && cd[n.id].until > now)).sort((a, b) => b.u - a.u).slice(0, k).map(n => `${n.id}(${Math.round(n.u)})`).join(', ') }
  return { step, suggest, state, blockedCount: () => Object.values(cd).filter(x => x.fails >= 2 && x.until > Date.now()).length, F }
}
module.exports = { create }
