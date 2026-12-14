// Basic skills: movement, mining, crafting, smelting, eating, fighting, placing.
const { goals, Movements } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { sleep, withTimeout } = require('./util')
const log = require('./log')

const JUNK_RE = /^(gravel|andesite|diorite|granite|tuff|calcite|dripstone_block|pointed_dripstone|rotten_flesh|spider_eye|poisonous_potato|wheat_seeds|beetroot_seeds|melon_seeds|pumpkin_seeds|.*_sapling|.*_button|.*_pressure_plate|dandelion|poppy|.*_tulip|azure_bluet|oxeye_daisy|cornflower|lily_of_the_valley|allium|blue_orchid|.*_leaves|vine|short_grass|tall_grass|fern|dead_bush|snowball|flint|clay_ball|kelp|seagrass|lily_pad|egg|bone_meal)$/
const HOSTILE = new Set(['zombie', 'skeleton', 'spider', 'cave_spider', 'witch', 'drowned', 'husk', 'stray', 'pillager', 'vindicator', 'slime', 'zombie_villager', 'phantom', 'silverfish', 'blaze', 'ghast'])
const FOOD_ANIMALS = new Set(['cow', 'pig', 'sheep', 'chicken', 'rabbit'])
const BAD_FOOD = new Set(['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish', 'suspicious_stew', 'chorus_fruit', 'golden_apple', 'enchanted_golden_apple', 'golden_carrot'])
const RAW_TO_COOKED = { beef: 'cooked_beef', porkchop: 'cooked_porkchop', chicken: 'cooked_chicken', mutton: 'cooked_mutton', rabbit: 'cooked_rabbit', cod: 'cooked_cod', salmon: 'cooked_salmon', potato: 'baked_potato' }

function notePlaced(bot, name, pos) {
  if (bot.__mem && /^(crafting_table|furnace|chest|.*_bed)$/.test(name)) { bot.__mem.data.placed.push({ type: name, x: pos.x, y: pos.y, z: pos.z, t: Date.now() }); if (bot.__mem.data.placed.length > 40) bot.__mem.data.placed.shift() }
}
const farFromHome = (bot, r = 25) => { const h = bot.__mem && bot.__mem.data.home; return !h || Math.hypot(h.x - bot.entity.position.x, h.z - bot.entity.position.z) > r }

class Cancelled extends Error { constructor() { super('cancelled'); this.cancelled = true } }
function checkCancel(bot) { if (bot.__cancel) throw new Cancelled() }

const invStr = bot => bot.inventory.items().map(i => i.name + 'x' + i.count).join(',') || 'empty'
const count = (bot, name) => bot.inventory.items().filter(i => i.name === name).reduce((a, i) => a + i.count, 0)
const countRe = (bot, re) => bot.inventory.items().filter(i => re.test(i.name)).reduce((a, i) => a + i.count, 0)
const hasItem = (bot, name) => count(bot, name) > 0
const hasAny = (bot, re) => countRe(bot, re) > 0

function setupMovements(bot) {
  const m = new Movements(bot)
  m.canDig = true
  m.allow1by1towers = false // bridging/tower loops se bachne ke liye
  m.allowParkour = false
  m.allowSprinting = true
  m.maxDropDown = 4
  // build material ko pathfinder scaffolding me waste na kare: sirf dirt/cobble
  m.scafoldingBlocks = []
  m.liquidCost = 14                       // paani se bachna (swim sirf majboori me)
  for (const n of ['lava', 'fire', 'soul_fire', 'magma_block', 'cactus', 'sweet_berry_bush', 'campfire', 'soul_campfire', 'wither_rose', 'powder_snow', 'cobweb']) {
    const b = bot.registry.blocksByName[n]; if (b) m.blocksToAvoid.add(b.id)
  }
  for (const n of ['chest', 'barrel', 'crafting_table', 'furnace', 'bed', 'white_bed', 'red_bed', 'spawner']) { const b = bot.registry.blocksByName[n]; if (b) m.blocksCantBreak.add(b.id) }
  bot.pathfinder.thinkTimeout = 12000   // pahaad/jungle me 'Took too long to decide path' kam ho
  bot.pathfinder.tickTimeout = 30
  bot.pathfinder.setMovements(m)
  bot.__movements = m
}

async function goto(bot, goal, timeoutMs = 60000) {
  for (let attempt = 0; attempt < 4; attempt++) {
    checkCancel(bot)
    while (bot.__state && bot.__state.fighting) { await sleep(300); checkCancel(bot) }
    try {
      await withTimeout(bot.pathfinder.goto(goal), timeoutMs, 'goto timeout')
      return true
    } catch (e) {
      if (e.message === 'goto timeout') { bot.pathfinder.stop(); return false }
      if (/goal was changed|interrupted|stopped/i.test(e.message)) { await sleep(400); continue }
      if (/No path|noPath|Took too long/i.test(e.message)) return false
      await sleep(300)
    }
  }
  return false
}

const gotoNear = (bot, p, r = 2, t) => goto(bot, new goals.GoalNear(p.x, p.y, p.z, r), t)

function blockIds(bot, names) { return names.map(n => bot.registry.blocksByName[n]).filter(Boolean).map(b => b.id) }

function findBlocks(bot, names, maxDistance = 48, n = 16) {
  const ids = blockIds(bot, names)
  if (!ids.length) return []
  return bot.findBlocks({ matching: ids, maxDistance, count: n })
}

// Door ki jagah: 32-32 block ke hop me jao (ek lamba path pathfinder nahi nikal pata)
async function travelTo(bot, x, y, z, maxMs = 600000) {
  const t0 = Date.now(); let fails = 0
  while (Date.now() - t0 < maxMs) {
    checkCancel(bot)
    const p = bot.entity.position, dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz)
    if (d <= 32) return goto(bot, new goals.GoalNear(x, y, z, 2), 90000)
    const a = Math.atan2(dz, dx) + (fails ? (fails % 2 ? 1 : -1) * 0.7 : 0) // atke to thoda side se
    const from = p.clone()
    await goto(bot, new goals.GoalNearXZ(Math.floor(p.x + Math.cos(a) * 32), Math.floor(p.z + Math.sin(a) * 32), 3), 45000)
    if (bot.entity.position.distanceTo(from) < 6) { if (++fails > 6) return false } else fails = 0
  }
  return false
}

// Random jagah walk karke naye chunks load karo
async function explore(bot, dist = 40) {
  const p = bot.entity.position
  const a = Math.random() * Math.PI * 2
  const tx = p.x + Math.cos(a) * dist, tz = p.z + Math.sin(a) * dist
  return goto(bot, new goals.GoalXZ(Math.floor(tx), Math.floor(tz)), 45000)
}

async function pickupDrops(bot, radius = 8) {
  for (let i = 0; i < 6; i++) {
    checkCancel(bot)
    const drops = Object.values(bot.entities).filter(e => e.name === 'item' && e.position.distanceTo(bot.entity.position) < radius)
    if (!drops.length) return
    drops.sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))
    const d = drops[0]
    await gotoNear(bot, d.position, 0.5, 8000)
    await sleep(150)
  }
}

// block names ko mine karo jab tak itemCounter() >= target
async function mineUntil(bot, blockNames, itemCounter, target, { maxMs = 240000, maxDistance = 56 } = {}) {
  const t0 = Date.now()
  let fails = 0, got = 0
  const skip = new Set()
  while (itemCounter() < target && Date.now() - t0 < maxMs) {
    checkCancel(bot)
    while (bot.__state && bot.__state.fighting) await sleep(300)
    const pos = findBlocks(bot, blockNames, maxDistance, 24).filter(p => !skip.has(p.toString()))
    if (!pos.length) {
      log('mine: koi', blockNames[0], 'nahi mila, explore (fails', fails + ')')
      if (fails++ > 6) return false
      await explore(bot, 35)
      continue
    }
    // aar-paar ka gyaan: khule (exposed) ore pehle, paani ke neeche wale baad me
    const AIR6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
    const cost = b => {
      const d = b.position.distanceTo(bot.entity.position)
      const ex = AIR6.some(v => { const n = bot.blockAt(b.position.offset(v[0], v[1], v[2])); return n && n.boundingBox === 'empty' && !/water|lava/.test(n.name) })
      const up = bot.blockAt(b.position.offset(0, 1, 0))
      return d + Math.abs(b.position.y - bot.entity.position.y) * 2.5 + (ex ? 0 : 6) + (up && /water|lava/.test(up.name) ? 60 : 0)
    }
    const blocks = pos.map(p => bot.blockAt(p)).filter(Boolean).sort((a, b) => cost(a) - cost(b))
    if (bot.inventory.emptySlotCount() < 1) await makeRoom(bot, 2)
    const before = itemCounter()
    const dist0 = blocks[0].position.distanceTo(bot.entity.position)
    try {
      await withTimeout(bot.collectBlock.collect(blocks[0], { ignoreNoPath: true, count: 1 }), Math.min(70000, 20000 + dist0 * 800), 'collect timeout')
    } catch (e) {
      if (e.cancelled) throw e
      log('mine: collect fail', blocks[0].name, 'at', blocks[0].position.toString(), e.message)
      bot.pathfinder.stop()
      fails++
      if (fails > 12) return false
      await sleep(300)
      if (fails % 3 === 0) { log('mine: yaha baar baar fail, jagah badal raha hoon'); await explore(bot, 25).catch(() => {}) }
    }
    if (itemCounter() <= before) { // collect chupchap laut aaya: bina ruke dobara ghoomne se memory bhar ke crash hota tha
      skip.add(blocks[0].position.toString()); await sleep(250)
      if (++fails > 12) return false
    } else {
      fails = 0; got++; log('mine: +1', blockNames[0], 'total', itemCounter())
      if (/_ore$|^stone$|^deepslate$/.test(blockNames[0]) && got % 2 === 0 && hasAny(bot, /_pickaxe$/)) await sweep(bot).catch(e => { if (e.cancelled) throw e })
    }
  }
  await pickupDrops(bot).catch(() => {})
  return itemCounter() >= target
}

const LOGS = ['pale_oak_log', 'oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'mangrove_log', 'cherry_log']
const logCount = bot => countRe(bot, /_log$/)
const plankCount = bot => countRe(bot, /_planks$/)

async function getLogs(bot, n) { return mineUntil(bot, LOGS, () => logCount(bot), n, { maxMs: 200000 }) }

function nearestTable(bot, dist = 32) {
  const id = bot.registry.blocksByName.crafting_table.id
  return bot.findBlock({ matching: id, maxDistance: dist })
}

async function placeItemNearby(bot, itemName) {
  const item = bot.inventory.items().find(i => i.name === itemName)
  if (!item) return null
  await bot.equip(item, 'hand')
  const p = bot.entity.position.floored()
  const spots = []
  for (const dy of [0, 1, -1]) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
    if (!dx && !dz) continue
    spots.push(new Vec3(p.x + dx, p.y + dy, p.z + dz))
  }
  const free = s => { const t = bot.blockAt(s), b = bot.blockAt(s.offset(0, -1, 0)); return t && REPLACEABLE.test(t.name) && b && b.boundingBox === 'block' }
  if (!spots.some(free)) { // tunnel/pit: bagal ka ek block khod ke jagah banao
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const t = bot.blockAt(p.offset(dx, 0, dz)), b = bot.blockAt(p.offset(dx, -1, dz))
      if (!t || !b || b.boundingBox !== 'block' || !/^(stone|deepslate|dirt|grass_block|andesite|diorite|granite|tuff|netherrack|sand|sandstone|cobblestone)$/.test(t.name)) continue
      try { await bot.tool.equipForBlock(t, {}); await bot.dig(t); await bot.equip(item, 'hand'); break } catch (_) {}
    }
  }
  let tries = 0
  for (const s of spots) {
    if (tries >= 6) break
    const target = bot.blockAt(s), below = bot.blockAt(s.offset(0, -1, 0))
    if (target && REPLACEABLE.test(target.name) && below && below.boundingBox === 'block' && !/leaves/.test(below.name)) {
      tries++
      try { const it = bot.inventory.items().find(i => i.name === itemName); if (!it) break; await bot.equip(it, 'hand'); await bot.lookAt(s.offset(0.5, 0.5, 0.5), true); await bot.placeBlock(below, new Vec3(0, 1, 0)); await sleep(300); const nb = bot.blockAt(s); if (nb && nb.name === itemName) { notePlaced(bot, itemName, s); return nb } } catch (e) { log('place fail', itemName, e.message) }
    }
  }
  log('placeItemNearby: jagah nahi mili for', itemName)
  return null
}

async function ensureTable(bot) {
  let t = nearestTable(bot, 24)
  if (t) return t
  log('ensureTable inv:', invStr(bot))
  if (!hasItem(bot, 'crafting_table')) {
    const okP = await ensurePlanks(bot, 4)
    const okC = await craftRaw(bot, 'crafting_table', 1, null)
    log('table craft: planks', okP, 'crafted', okC, 'inv:', invStr(bot))
  }
  t = await placeItemNearby(bot, 'crafting_table')
  return t || nearestTable(bot, 8)
}

// Ek hi type ke >= n planks (recipes same type maangti hain)
async function ensurePlanks(bot, n) {
  const best = () => { const m = {}; bot.inventory.items().filter(i => /_planks$/.test(i.name)).forEach(i => { m[i.name] = (m[i.name] || 0) + i.count }); const e = Object.entries(m).sort((a, b) => b[1] - a[1])[0]; return e ? { name: e[0], n: e[1] } : { name: null, n: 0 } }
  let guard = 0
  while (best().n < n && guard++ < 14) {
    const bp = best()
    const logs = bot.inventory.items().filter(i => /_log$/.test(i.name)).sort((a, b) => b.count - a.count)
    const log0 = (bp.name && logs.find(l => l.name.replace('_log', '_planks') === bp.name)) || logs[0]
    if (!log0) return false
    await craftRaw(bot, log0.name.replace('_log', '_planks'), 1, null)
  }
  return best().n >= n
}

async function craftRaw(bot, itemName, times, table) {
  const item = bot.registry.itemsByName[itemName]
  if (!item) return false
  const recipes = bot.recipesFor(item.id, null, 1, table)
  if (!recipes.length) return false
  try { await bot.craft(recipes[0], times, table || undefined); return true } catch (e) { log('craft fail', itemName, e.message); return false }
}

// Generic craft: pehle inventory (2x2), fail ho to crafting table se
async function craft(bot, itemName, wanted = 1) {
  const item = bot.registry.itemsByName[itemName]
  if (!item) return false
  const have0 = count(bot, itemName)
  const attempt = async (table) => {
    const recipes = bot.recipesFor(item.id, null, 1, table)
    for (const r of recipes.slice(0, 3)) {
      const per = r.result.count || 1
      const times = Math.max(1, Math.ceil(wanted / per))
      try { await bot.craft(r, times, table || undefined); if (count(bot, itemName) > have0) return true }
      catch (e) { log('craft error', itemName, table ? 'table' : 'inv', e.message) }
    }
    return false
  }
  if (bot.recipesFor(item.id, null, 1, null).length && await attempt(null)) return true
  const table = await ensureTable(bot)
  if (!table) { log('craft: no table for', itemName); return false }
  if (bot.entity.position.distanceTo(table.position) > 3.5) await gotoNear(bot, table.position, 2, 20000)
  return attempt(table) // table yahin rehne do; door jaane par mind ka 'reclaim' utha lega
}

async function ensureSticks(bot, n) {
  if (count(bot, 'stick') >= n) return true
  await ensurePlanks(bot, 2)
  return craft(bot, 'stick', n - count(bot, 'stick'))
}

// ---------- inventory value / room ----------
function itemValue(bot, it) {
  const n = it.name
  if (/(netherite|diamond|emerald|ancient_debris|enchanted_golden_apple|elytra|totem)/.test(n)) return 100
  if (/_(pickaxe|sword|axe|shovel|helmet|chestplate|leggings|boots)$|^(shield|bucket|water_bucket|lava_bucket|shears|flint_and_steel|bow|crossbow|fishing_rod)$/.test(n)) return 95
  if (/^(iron_ingot|gold_ingot|raw_iron|raw_gold|raw_copper|copper_ingot|lapis_lazuli|redstone|coal|charcoal|iron_block)$/.test(n)) return 85
  if (/^(torch|crafting_table|furnace|chest|ender_pearl|obsidian)$|_bed$/.test(n)) return 70
  if (bot.registry.foodsByName[it.name] && !BAD_FOOD.has(n)) return 65
  if (/^(cobblestone|stone)$/.test(n)) return 45
  if (/_planks$|_log$|^stick$/.test(n)) return 40
  if (/^(dirt|sand|gravel|andesite|diorite|granite|tuff|netherrack|deepslate|cobbled_deepslate)$/.test(n)) return 8
  if (JUNK_RE.test(n)) return 1
  return 30
}
// inventory bhari ho to sabse kam keemat wali cheez phenk ke jagah banao
async function makeRoom(bot, need = 1) {
  let guard = 0
  while (bot.inventory.emptySlotCount() < need && guard++ < 8) {
    const cand = bot.inventory.items().map(i => ({ i, v: itemValue(bot, i) })).filter(x => x.v < 60).sort((a, b) => a.v - b.v || a.i.count - b.i.count)[0]
    if (!cand) { log('makeRoom: kuch phenk nahi sakta (sab keemti)'); return false }
    log('makeRoom: phenka', cand.i.name, 'x' + cand.i.count)
    try { await bot.tossStack(cand.i) } catch (_) {}
    await sleep(150)
  }
  return bot.inventory.emptySlotCount() >= need
}
const ORE_RE = /^(coal_ore|deepslate_coal_ore|iron_ore|deepslate_iron_ore|copper_ore|deepslate_copper_ore|gold_ore|deepslate_gold_ore|diamond_ore|deepslate_diamond_ore|redstone_ore|deepslate_redstone_ore|lapis_ore|deepslate_lapis_ore|emerald_ore|deepslate_emerald_ore|ancient_debris)$/
// raste me jo kimti ore dikhe unhe bhi nikal lo (jo pickaxe se nikal sakte hain)
async function sweep(bot, { radius = 7, max = 6, ms = 25000 } = {}) {
  const t0 = Date.now(); let got = 0; const skip = new Set()
  const ids = Object.values(bot.registry.blocksByName).filter(b => ORE_RE.test(b.name)).map(b => b.id)
  while (got < max && Date.now() - t0 < ms) {
    checkCancel(bot)
    while (bot.__state && bot.__state.fighting) await sleep(300)
    const me = bot.entity.position
    const found = bot.findBlocks({ matching: ids, maxDistance: radius, count: 16 }).filter(p => !skip.has(p.toString()))
    const blocks = found.map(p => bot.blockAt(p)).filter(b => {
      if (!b) return false
      if (b.harvestTools && !bot.inventory.items().some(i => b.harvestTools[i.type])) return false
      for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const n = bot.blockAt(b.position.offset(d[0], d[1], d[2])); if (n && /lava/.test(n.name)) return false }
      return true
    }).sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me))
    if (!blocks.length) break
    const b = blocks[0]; skip.add(b.position.toString())
    await makeRoom(bot, 1)
    try { await withTimeout(bot.collectBlock.collect(b, { ignoreNoPath: true, count: 1 }), 20000, 'sweep timeout'); got++; log('sweep: raste me', b.name, 'bhi nikala') }
    catch (e) { if (e.cancelled) throw e; bot.pathfinder.stop() }
  }
  if (got) await pickupDrops(bot, 8)
  return got
}
async function reclaimBlock(bot, pos) {
  const b = bot.blockAt(pos)
  const clean = () => { if (bot.__mem) bot.__mem.data.placed = bot.__mem.data.placed.filter(p => !(p.x === pos.x && p.y === pos.y && p.z === pos.z)) }
  if (!b || !/^(crafting_table|furnace)$/.test(b.name)) { clean(); return false }
  await gotoNear(bot, pos, 3, 25000)
  try { await bot.tool.equipForBlock(b, {}) } catch (_) {}
  try { await bot.dig(b) } catch (e) { return false }
  await sleep(300); await pickupDrops(bot, 5); clean()
  log('reclaim:', b.name, 'wapas utha liya')
  return true
}

// ---------- Eating ----------
function foodItems(bot, allowBad = false) {
  return bot.inventory.items().filter(i => bot.registry.foodsByName[i.name] && (allowBad || !BAD_FOOD.has(i.name)) && !(i.name === 'chicken' && !allowBad))
    .sort((a, b) => bot.registry.foodsByName[b.name].foodPoints - bot.registry.foodsByName[a.name].foodPoints)
}
const foodCount = bot => foodItems(bot).reduce((a, i) => a + i.count, 0)

async function eat(bot) {
  if (bot.__eating) return false
  let foods = foodItems(bot)
  if (!foods.length && bot.food < 6) foods = foodItems(bot, true)
  if (!foods.length) return false
  bot.__eating = true
  try {
    const prev = bot.heldItem
    await bot.equip(foods[0], 'hand')
    await withTimeout(bot.consume(), 6000, 'eat timeout')
    if (prev && prev.name !== foods[0].name) bot.equip(prev, 'hand').catch(() => {})
    return true
  } catch (e) { return false } finally { bot.__eating = false }
}

// ---------- Combat ----------
const SWORD_ORDER = ['netherite_sword', 'diamond_sword', 'iron_sword', 'stone_sword', 'golden_sword', 'wooden_sword', 'netherite_axe', 'diamond_axe', 'iron_axe', 'stone_axe', 'wooden_axe']
async function equipWeapon(bot) {
  for (const n of SWORD_ORDER) {
    const it = bot.inventory.items().find(i => i.name === n)
    if (it) { try { await bot.equip(it, 'hand') } catch (_) {} return }
  }
}

function nearestHostile(bot, range = 8) {
  let best = null, bd = range
  for (const e of Object.values(bot.entities)) {
    if (!e.position || e === bot.entity) continue
    const n = e.name
    if (!HOSTILE.has(n) && !(n === 'creeper')) continue
    const d = e.position.distanceTo(bot.entity.position)
    if (n === 'creeper' && d > 3.5) continue // creeper se door rehte hain (survival.js flee)
    if (d < bd) { bd = d; best = e }
  }
  return best
}

async function fight(bot, target, maxMs = 20000) {
  const t0 = Date.now()
  await equipWeapon(bot)
  bot.pvp.attack(target)
  while (Date.now() - t0 < maxMs) {
    await sleep(250)
    if (!target.isValid || !bot.entities[target.id] || bot.__hazardBusy) break
    if (bot.health < 7 && foodCount(bot) > 0) eat(bot)
  }
  bot.pvp.stop()
}

async function huntFood(bot, need = 6, maxMs = 150000) {
  const t0 = Date.now()
  while (foodCount(bot) < need && Date.now() - t0 < maxMs) {
    checkCancel(bot)
    const animals = Object.values(bot.entities).filter(e => FOOD_ANIMALS.has(e.name) && e.position.distanceTo(bot.entity.position) < 48)
      .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))
    if (!animals.length) { await explore(bot, 40); continue }
    const a = animals[0]
    await gotoNear(bot, a.position, 2, 15000)
    await fight(bot, a, 12000)
    await sleep(400)
    await pickupDrops(bot, 6)
  }
  return foodCount(bot) >= need
}

// ---------- Smelting ----------
async function ensureFurnace(bot) {
  const id = bot.registry.blocksByName.furnace.id
  let f = bot.findBlock({ matching: id, maxDistance: 24 })
  if (f) return f
  if (!hasItem(bot, 'furnace')) {
    if (count(bot, 'cobblestone') < 8) return null
    await craft(bot, 'furnace', 1)
  }
  f = await placeItemNearby(bot, 'furnace')
  return f || bot.findBlock({ matching: id, maxDistance: 8 })
}

async function smelt(bot, inputName, n) {
  const input = bot.inventory.items().find(i => i.name === inputName)
  if (!input) return false
  n = Math.min(n, input.count)
  const furnaceBlock = await ensureFurnace(bot)
  if (!furnaceBlock) return false
  await gotoNear(bot, furnaceBlock.position, 2, 20000)
  const furnace = await bot.openFurnace(furnaceBlock)
  try {
    const fuel = bot.inventory.items().find(i => /^(coal|charcoal)$/.test(i.name)) || bot.inventory.items().find(i => /_planks$/.test(i.name)) || bot.inventory.items().find(i => /_log$/.test(i.name))
    if (!fuel) return false
    const fuelNeeded = fuel.name === 'coal' || fuel.name === 'charcoal' ? Math.ceil(n / 8) : Math.ceil(n / 1.5)
    await furnace.putFuel(fuel.type, null, Math.min(fuel.count, fuelNeeded + 1))
    await furnace.putInput(input.type, null, n)
    const t0 = Date.now()
    while (Date.now() - t0 < n * 11000 + 8000) {
      checkCancel(bot)
      await sleep(2000)
      if (furnace.outputItem()) { try { await furnace.takeOutput() } catch (_) {} }
      if (!furnace.inputItem() && !furnace.outputItem()) break
    }
    if (furnace.outputItem()) { try { await furnace.takeOutput() } catch (_) {} }
  } finally { try { furnace.close() } catch (_) {} }
  return true
}

// ---------- Placing ----------
const DIRS = [new Vec3(0, -1, 0), new Vec3(-1, 0, 0), new Vec3(1, 0, 0), new Vec3(0, 0, -1), new Vec3(0, 0, 1), new Vec3(0, 1, 0)]
const REPLACEABLE = /^(air|cave_air|void_air|short_grass|tall_grass|grass|fern|large_fern|dead_bush|snow|vine|water|flowing_water|seagrass|tall_seagrass)$|_flower|poppy|dandelion|tulip|orchid|allium|bluet|cornflower|lily/

async function placeAt(bot, pos, itemName, { dig = true } = {}) {
  checkCancel(bot)
  const cur = bot.blockAt(pos)
  if (!cur) return false
  if (cur.name === itemName) return true
  if (!REPLACEABLE.test(cur.name)) {
    if (!dig) return false
    try { await gotoNear(bot, pos, 3, 15000); await bot.tool.equipForBlock(cur, {}); await bot.dig(cur) } catch (_) { return false }
  }
  const item = bot.inventory.items().find(i => i.name === itemName)
  if (!item) return false
  for (let attempt = 0; attempt < 3; attempt++) {
    checkCancel(bot)
    const ref = DIRS.map(d => ({ d, b: bot.blockAt(pos.plus(d)) })).find(x => x.b && x.b.boundingBox === 'block')
    if (!ref) return false
    const dist = bot.entity.position.distanceTo(pos.offset(0.5, 0.5, 0.5))
    if (dist > 4.2 || dist < 1.2) {
      await goto(bot, new goals.GoalPlaceBlock(pos, bot.world, { range: 4 }), 20000)
    }
    try {
      await bot.equip(item, 'hand')
      await bot.lookAt(pos.offset(0.5, 0.5, 0.5), true)
      await bot.placeBlock(ref.b, ref.d.scaled(-1))
      await sleep(60)
      const nb = bot.blockAt(pos)
      if (nb && nb.name !== 'air') return true
    } catch (e) { await sleep(150) }
  }
  return false
}

module.exports = {
  itemValue, makeRoom, sweep, reclaimBlock, farFromHome, JUNK_RE, ORE_RE, invStr, HOSTILE, FOOD_ANIMALS, RAW_TO_COOKED, Cancelled, checkCancel, count, countRe, hasItem, hasAny,
  setupMovements, goto, gotoNear, travelTo, findBlocks, explore, pickupDrops, mineUntil, LOGS, logCount, plankCount, getLogs,
  nearestTable, placeItemNearby, ensureTable, ensurePlanks, craft, craftRaw, ensureSticks, foodItems, foodCount, eat,
  equipWeapon, nearestHostile, fight, huntFood, ensureFurnace, smelt, placeAt, REPLACEABLE, goals, Vec3,
}
