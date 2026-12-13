// Advanced skills: pit escape, strip mining, inventory sort/stash, MLG, bring items
const S = require('./skills')
const { ORES } = require('./items')
const { Vec3, goals, checkCancel, count } = S
const { sleep } = require('./util')
const log = require('./log')

const SOLID_IGNORE = /leaves|_log$|_wood$|vine|snow$|grass$|fern/
const bn = (bot, p) => { const b = bot.blockAt(p); return b ? b.name : 'unknown' }
const isLiquid = n => /^(lava|water|flowing_lava|flowing_water)$/.test(n)

// ---------- surface detection ----------
function surfaceTopY(bot) {
  const p = bot.entity.position.floored()
  let best = -999
  for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2], [3, 3], [-3, -3], [3, -3], [-3, 3]]) {
    for (let y = p.y + 50; y > p.y - 40; y--) {
      const b = bot.blockAt(new Vec3(p.x + dx, y, p.z + dz))
      if (b && b.boundingBox === 'block' && !SOLID_IGNORE.test(b.name)) { best = Math.max(best, y); break }
    }
  }
  return best
}
function atSurface(bot) {
  const top = surfaceTopY(bot)
  if (top === -999) return false
  const p = bot.entity.position
  return p.y >= top + 0.9 && openAbove(bot)
}
function openAbove(bot) {
  const p = bot.entity.position.floored()
  for (let y = p.y + 2; y < p.y + 40; y++) { const b = bot.blockAt(new Vec3(p.x, y, p.z)); if (b && b.boundingBox === 'block' && !/leaves/.test(b.name)) return false }
  return true
}

async function digAt(bot, pos) {
  const b = bot.blockAt(pos)
  if (!b || b.boundingBox === 'empty' && !isLiquid(b.name)) return true
  if (isLiquid(b.name)) return false
  if (!bot.canDigBlock(b)) return false
  try { await bot.tool.equipForBlock(b, { requireHarvest: false }) } catch (_) {}
  try { await bot.dig(b); return true } catch (e) { return false }
}

const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]]
function dirOrder(bot) {
  const pref = bot.__climbDir || DIRS4[Math.floor(Math.random() * 4)]
  return [pref, ...DIRS4.filter(d => d !== pref).sort(() => Math.random() - 0.5)]
}

// ek step upar: seedhi staircase (neeche solid hona chahiye)
async function stairUp(bot) {
  const p = bot.entity.position.floored()
  for (const d of dirOrder(bot)) {
    const [dx, dz] = d
    const a = p.offset(0, 2, 0), b = p.offset(dx, 1, dz), c = p.offset(dx, 2, dz), floor = p.offset(dx, 0, dz)
    if ([a, b, c].some(v => isLiquid(bn(bot, v)))) continue
    const fl = bot.blockAt(floor)
    if (!fl || fl.boundingBox !== 'block') continue
    if (!(await digAt(bot, a)) || !(await digAt(bot, b)) || !(await digAt(bot, c))) continue
    await bot.lookAt(new Vec3(p.x + dx + 0.5, p.y + 1.6, p.z + dz + 0.5), true)
    bot.setControlState('forward', true); bot.setControlState('jump', true)
    await sleep(420)
    bot.setControlState('forward', false); bot.setControlState('jump', false)
    await sleep(250)
    if (bot.entity.position.y > p.y + 0.6) { bot.__climbDir = d; return true }
  }
  return false
}

const BLOCK_ITEM = /^(cobblestone|stone|dirt|.*_planks|netherrack|andesite|diorite|granite|deepslate|cobbled_deepslate|sand|gravel)$/
// pillar: jump + neeche block rakho
async function pillarUp(bot, n = 1) {
  for (let i = 0; i < n; i++) {
    checkCancel(bot)
    const item = bot.inventory.items().find(it => BLOCK_ITEM.test(it.name))
    if (!item) return false
    const above = bot.entity.position.floored().offset(0, 2, 0)
    if (!(await digAt(bot, above))) return false
    await bot.equip(item, 'hand')
    const base = bot.entity.position.floored()
    const ref = bot.blockAt(base.offset(0, -1, 0))
    if (!ref) return false
    await bot.look(bot.entity.yaw, -Math.PI / 2, true)
    bot.setControlState('jump', true)
    let placed = false
    for (let t = 0; t < 12 && !placed; t++) {
      await sleep(50)
      if (bot.entity.position.y >= base.y + 1.05) {
        try { await bot.placeBlock(ref, new Vec3(0, 1, 0)); placed = true } catch (_) {}
      }
    }
    bot.setControlState('jump', false)
    await sleep(200)
    if (!placed) return false
  }
  return true
}

// Gadde/shaft/cave se bahar
async function escapeToSurface(bot, { maxMs = 150000 } = {}) {
  const t0 = Date.now(); let fails = 0
  log('ESCAPE: surface ki taraf')
  while (Date.now() - t0 < maxMs) {
    checkCancel(bot)
    if (atSurface(bot)) { log('ESCAPE: surface par'); return true }
    const y0 = bot.entity.position.y
    let ok = await stairUp(bot)
    if (!ok) ok = await pillarUp(bot, 1)
    if (!ok) { // dono fail: kisi aur disha me khodo
      bot.__climbDir = null; fails++
      await S.goto(bot, new goals.GoalNear(bot.entity.position.x + (Math.random() * 6 - 3), y0 + 3, bot.entity.position.z + (Math.random() * 6 - 3), 1), 8000).catch(() => {})
      if (fails > 25) break
    }
  }
  return atSurface(bot)
}

async function stairDown(bot) {
  const p = bot.entity.position.floored()
  for (const d of dirOrder(bot)) {
    const [dx, dz] = d
    const targets = [p.offset(dx, 0, dz), p.offset(dx, 1, dz), p.offset(dx, -1, dz)]
    const under = p.offset(dx, -2, dz)
    if (targets.some(v => isLiquid(bn(bot, v))) || isLiquid(bn(bot, under)) || bn(bot, under) === 'air') continue
    let ok = true
    for (const t of targets) if (!(await digAt(bot, t))) { ok = false; break }
    if (!ok) continue
    await S.goto(bot, new goals.GoalBlock(p.x + dx, p.y - 1, p.z + dz), 6000)
    if (bot.entity.position.y < p.y - 0.5) { bot.__climbDir = d; return true }
  }
  return false
}

async function descendTo(bot, y, maxMs = 120000) {
  const t0 = Date.now()
  while (bot.entity.position.y > y + 1 && Date.now() - t0 < maxMs) {
    checkCancel(bot)
    if (!(await stairDown(bot))) { await S.explore(bot, 6); if (Date.now() - t0 > maxMs / 2) break }
  }
  return bot.entity.position.y <= y + 2
}

// seedhi tunnel khodo; hazard milne par false
async function tunnel(bot, dir, len) {
  for (let i = 0; i < len; i++) {
    checkCancel(bot)
    while (bot.__state && bot.__state.fighting) await sleep(300)
    const p = bot.entity.position.floored()
    const [dx, dz] = dir
    const feet = p.offset(dx, 0, dz), head = p.offset(dx, 1, dz), floor = p.offset(dx, -1, dz)
    const around = [feet, head, floor, feet.offset(dx, 0, dz), head.offset(0, 1, 0), feet.offset(dz, 0, dx), feet.offset(-dz, 0, -dx)]
    if (around.some(v => isLiquid(bn(bot, v)))) return 'hazard'
    if (!(await digAt(bot, feet)) || !(await digAt(bot, head))) return 'blocked'
    const fl = bot.blockAt(floor)
    if (!fl || fl.boundingBox !== 'block') { // neeche gap: bharne ki koshish
      const item = bot.inventory.items().find(it => BLOCK_ITEM.test(it.name))
      if (!item || !(await S.placeAt(bot, floor, item.name, { dig: false }))) return 'gap'
    }
    await S.goto(bot, new goals.GoalBlock(feet.x, feet.y, feet.z), 6000)
    if (i % 7 === 6 && S.hasItem(bot, 'torch')) await S.placeAt(bot, p, 'torch', { dig: false }).catch(() => {})
  }
  return 'ok'
}

// ore ke liye zaroori pickaxe khud banao: wood -> stone -> iron
async function ensurePickaxe(bot, need, say) {
  if (S.hasAny(bot, need)) return true
  const stonePlus = /^(stone|iron|diamond|netherite)_pickaxe$/
  const wood = async () => { if (S.logCount(bot) * 4 + S.plankCount(bot) < 12) await S.getLogs(bot, 4); await S.ensureSticks(bot, 4) }
  say('Pehle sahi pickaxe banata hoon.')
  if (!S.hasAny(bot, /_pickaxe$/)) { await wood(); await S.ensurePlanks(bot, 3); await S.craft(bot, 'wooden_pickaxe', 1) }
  if (S.hasAny(bot, need)) return true
  if (!S.hasAny(bot, /_pickaxe$/)) return false // bina pickaxe patthar se kuch nahi milta
  if (!S.hasAny(bot, stonePlus)) {
    await S.mineUntil(bot, ['stone', 'cobblestone'], () => count(bot, 'cobblestone'), 11, { maxMs: 150000 })
    await wood(); await S.craft(bot, 'stone_pickaxe', 1)
  }
  if (S.hasAny(bot, need)) return true
  // need me stone chalta hai ya stone pickaxe bana hi nahi -> aage mat jao (warna mineOre <-> ensurePickaxe loop)
  if (need.test('stone_pickaxe') || !S.hasAny(bot, stonePlus)) return false
  const iron = () => count(bot, 'raw_iron') + count(bot, 'iron_ingot')
  if (iron() < 3) await mineOre(bot, 'iron', 3 - iron(), say)
  if (count(bot, 'cobblestone') < 8) await S.mineUntil(bot, ['stone', 'cobblestone'], () => count(bot, 'cobblestone'), 8, { maxMs: 90000 })
  if (count(bot, 'iron_ingot') < 3) await S.smelt(bot, 'raw_iron', 3 - count(bot, 'iron_ingot'))
  await wood(); await S.craft(bot, 'iron_pickaxe', 1)
  return S.hasAny(bot, need)
}

// Ore mining: sahi Y level pe ja ke tunnel, ore dikhe to nikalo, phir surface wapas
async function mineOre(bot, key, n = 5, say = () => {}) {
  const o = ORES[key]
  if (!o) return false
  if (!(await ensurePickaxe(bot, o.pick, say))) { say(`${key} ke liye pickaxe nahi ban paaya.`); return false }
  const have = () => count(bot, o.item) + (key === 'iron' ? count(bot, 'iron_ingot') : 0)
  const target = have() + n
  const t0 = Date.now()
  const mem = bot.__mem
  say(`${key} mine kar raha hoon (Y ~${o.y}).`)
  const FAR = 128
  const seen = () => bot.__world ? bot.__world.far(key) : (S.findBlocks(bot, o.blocks, 48, 1)[0] ? { dist: 0 } : null)
  const k0 = seen()
  if (k0) say(`${key} dikh raha hai (~${k0.dist} blocks ${k0.dir || ''}), seedha ja raha hoon.`)
  // gehra ore: seedha path nahi banta, pehle staircase se us level tak utro
  const goalY = k0 && k0.y !== undefined ? k0.y : (mem ? mem.bestY(key, o.y) : o.y)
  if (bot.entity.position.y - goalY > 8) await descendTo(bot, goalY, 300000)
  let dir = DIRS4[Math.floor(Math.random() * 4)], tunnels = 0
  while (have() < target && Date.now() - t0 < 600000) {
    checkCancel(bot)
    const sd = seen()
    if (sd) {
      const h0 = have()
      await S.mineUntil(bot, o.blocks, have, Math.min(target, have() + 3), { maxMs: 60000, maxDistance: Math.min(FAR, (sd.dist || 48) + 12) })
      if (have() > h0 && mem) mem.noteOre(key, bot.entity.position.y)
      continue
    }
    const r = await tunnel(bot, dir, 10)
    if (r !== 'ok') dir = DIRS4.filter(d => d[0] !== dir[0] || d[1] !== dir[1])[Math.floor(Math.random() * 3)]
    if (++tunnels > 40) break
  }
  const ok = have() >= target
  await escapeToSurface(bot).catch(e => { if (e.cancelled) throw e })
  return ok
}

// ---------- inventory ----------
const TIER = ['netherite', 'diamond', 'iron', 'stone', 'golden', 'wooden']
const tierOf = name => { const i = TIER.findIndex(t => name.startsWith(t)); return i < 0 ? 99 : i }
function bestOf(bot, re) { return bot.inventory.items().filter(i => re.test(i.name)).sort((a, b) => tierOf(a.name) - tierOf(b.name))[0] }

async function sortInventory(bot) {
  const slots = [
    [bestOf(bot, /_sword$/), 36], [bestOf(bot, /_pickaxe$/), 37], [bestOf(bot, /_axe$/), 38], [bestOf(bot, /_shovel$/), 39],
    [S.foodItems(bot)[0], 40], [bot.inventory.items().find(i => /^(cobblestone|stone|dirt)$/.test(i.name)), 41],
    [bot.inventory.items().find(i => i.name === 'torch'), 42], [bot.inventory.items().find(i => i.name === 'water_bucket'), 43],
  ]
  for (const [it, slot] of slots) {
    if (!it || it.slot === slot) continue
    try { await bot.moveSlotItem(it.slot, slot) } catch (_) {}
    await sleep(120)
  }
  const junk = bot.inventory.items().filter(i => /^(rotten_flesh|poisonous_potato|spider_eye|dead_bush|wheat_seeds|beetroot_seeds)$/.test(i.name))
  for (const j of junk) { try { await bot.tossStack(j) } catch (_) {} await sleep(100) }
  log('inventory sorted')
  return true
}

const KEEP = /(_sword|_pickaxe|_axe|_shovel|_helmet|_chestplate|_leggings|_boots|^shield|^torch|water_bucket|bucket|crafting_table|furnace|_bed|^chest)$|^(torch|shield|water_bucket|bucket|crafting_table|furnace|chest|stick)$/
async function stash(bot, say = () => {}) {
  const id = bot.registry.blocksByName.chest.id
  let chest = bot.findBlock({ matching: id, maxDistance: 24 })
  if (!chest) {
    if (!S.hasItem(bot, 'chest')) { await S.ensurePlanks(bot, 8); await S.craft(bot, 'chest', 1) }
    chest = await S.placeItemNearby(bot, 'chest')
  }
  if (!chest) { say('Chest nahi mila/rakh paaya.'); return false }
  await S.gotoNear(bot, chest.position, 2, 20000)
  const c = await bot.openContainer(chest)
  let n = 0
  try {
    for (const it of bot.inventory.items()) {
      if (KEEP.test(it.name) || S.foodItems(bot).includes(it)) continue
      const keep = /^(cobblestone|dirt)$/.test(it.name) ? 64 : 0
      const amount = it.count - keep
      if (amount > 0) { try { await c.deposit(it.type, null, amount); n++ } catch (e) { if (!stash.warned) { stash.warned = true; log('stash deposit fail', it.name, e.message) } } }
    }
  } finally { try { c.close() } catch (_) {} }
  if (n > 0) say(`Chest me ${n} cheezein rakh di.`)
  return n
}

const JUNK = /^(gravel|andesite|diorite|granite|tuff|calcite|dripstone_block|pointed_dripstone|rotten_flesh|spider_eye|poisonous_potato|wheat_seeds|beetroot_seeds|melon_seeds|pumpkin_seeds|.*_sapling|.*_button|.*_pressure_plate|dandelion|poppy|.*_tulip|azure_bluet|oxeye_daisy|cornflower|lily_of_the_valley|allium|blue_orchid|.*_leaves|vine|short_grass|tall_grass|fern|dead_bush|snowball|flint|clay_ball|kelp|seagrass|lily_pad|egg|bone_meal)$/
// bekaar cheezein phenk do + zyada dirt/sand/deepslate
async function dropJunk(bot) {
  let n = 0
  for (const it of bot.inventory.items()) {
    let amt = 0
    if (JUNK.test(it.name)) amt = it.count
    else if (/^(dirt|sand|deepslate|cobbled_deepslate|netherrack)$/.test(it.name)) amt = Math.max(0, count(bot, it.name) - 64)
    if (amt > 0) { try { await bot.toss(it.type, null, Math.min(amt, it.count)); n++ } catch (_) {} await sleep(80) }
  }
  if (n) log('dropJunk:', n, 'stacks phenke')
  return n
}

// ---------- MLG water bucket (sirf bade fall par; paani wapas uthata hai) ----------
function installMLG(bot) {
  let busy = false, last = 0
  const dropDistance = () => {
    const e = bot.entity
    for (let i = 1; i <= 40; i++) { const b = bot.blockAt(e.position.offset(0, -i, 0)); if (!b) return -1; if (isLiquid(b.name)) return -1; if (b.boundingBox === 'block') return i - 1 }
    return -1
  }
  async function pickupWater() {
    for (let t = 0; t < 8; t++) {
      const w = bot.findBlock({ matching: bot.registry.blocksByName.water.id, maxDistance: 3, useExtraInfo: b => b.metadata === 0 })
      const bucket = bot.inventory.items().find(i => i.name === 'bucket')
      if (!w || !bucket) { if (bot.inventory.items().some(i => i.name === 'water_bucket')) return true; await sleep(150); continue }
      try { await bot.equip(bucket, 'hand'); await bot.lookAt(w.position.offset(0.5, 0.9, 0.5), true); bot.activateItem() } catch (_) {}
      await sleep(350)
      if (bot.inventory.items().some(i => i.name === 'water_bucket')) return true
    }
    return false
  }
  bot.on('physicsTick', async () => {
    if (busy || !bot.entity || Date.now() - last < 8000) return
    const e = bot.entity
    if (e.velocity.y > -0.9 || e.onGround || e.isInWater || bot.__hazardBusy) return    // sirf tez giravat
    const bucket = bot.inventory.items().find(i => i.name === 'water_bucket')
    if (!bucket) return
    const d = dropDistance()
    if (d < 6 || d > 35) return                                                         // chhote fall me waste nahi
    busy = true; last = Date.now(); bot.__mlgBusy = true
    try {
      await bot.equip(bucket, 'hand')
      for (let t = 0; t < 120; t++) {
        await bot.look(e.yaw, -Math.PI / 2, true)
        const dd = dropDistance()
        if (dd >= 0 && dd <= 2.4) break
        if (e.onGround || e.isInWater) break
        await sleep(20)
      }
      if (!e.onGround) { bot.activateItem(); log('MLG: water placed, fall', d) }
      await sleep(500)
      const ok = await pickupWater()
      log(ok ? 'MLG: water wapas utha liya' : 'MLG: paani wapas nahi utha paya')
    } catch (err) { log('mlg err', err.message) } finally { busy = false; bot.__mlgBusy = false }
  })
}

// ---------- bring: item le aao aur player ko do ----------
async function giveTo(bot, username, itemName, n) {
  const target = bot.players[username] && bot.players[username].entity
  if (!target) return false
  await S.gotoNear(bot, target.position, 2, 60000)
  await bot.lookAt(target.position.offset(0, 1.6, 0), true)
  let left = n
  for (const it of bot.inventory.items().filter(i => i.name === itemName || (itemName === 'logs' && /_log$/.test(i.name)))) {
    const give = Math.min(it.count, left)
    if (give > 0) { await bot.toss(it.type, null, give); left -= give }
    if (left <= 0) break
  }
  return left < n
}

// ---------- har kaam ka sahi tool ----------
const KINDS = { pickaxe: 3, axe: 3, shovel: 1, sword: 2 }
async function ensureToolset(bot, { minTier = 'wooden' } = {}) {
  const order = ['iron', 'stone', 'wooden']
  const mat = { iron: () => count(bot, 'iron_ingot'), stone: () => count(bot, 'cobblestone'), wooden: () => S.plankCount(bot) }
  const crafted = []
  for (const kind of Object.keys(KINDS)) {
    const have = bestOf(bot, new RegExp('_' + kind + '$'))
    const haveTier = have ? tierOf(have.name) : 99
    for (const tier of order) {
      if (tierOf(tier + '_') >= haveTier) break          // already equal/better
      if (mat[tier]() >= KINDS[kind]) {
        if (tier !== 'wooden' || mat.wooden() >= KINDS[kind]) { await S.ensureSticks(bot, 2); if (await S.craft(bot, `${tier}_${kind}`, 1)) crafted.push(`${tier}_${kind}`) }
        break
      }
    }
  }
  return crafted
}
async function ensureIronGear(bot) {
  const out = []
  const ing = () => count(bot, 'iron_ingot')
  if (!S.hasItem(bot, 'shield') && ing() >= 1 && S.plankCount(bot) >= 6) { if (await S.craft(bot, 'shield', 1)) out.push('shield') }
  if (!S.hasItem(bot, 'bucket') && !S.hasItem(bot, 'water_bucket') && ing() >= 3) { if (await S.craft(bot, 'bucket', 1)) out.push('bucket') }
  if (!S.hasItem(bot, 'shears') && ing() >= 2) { if (await S.craft(bot, 'shears', 1)) out.push('shears') }
  out.push(...await ensureToolset(bot))
  const sh = bot.inventory.items().find(i => i.name === 'shield'); if (sh) { try { await bot.equip(sh, 'off-hand') } catch (_) {} }
  return out
}

module.exports = { dropJunk, ensureToolset, ensureIronGear, surfaceTopY, atSurface, digAt, stairUp, pillarUp, stairDown, descendTo, escapeToSurface, tunnel, mineOre, sortInventory, stash, installMLG, giveTo }
