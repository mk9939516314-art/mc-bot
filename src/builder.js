// Blueprint builder: house, tower, wall, platform, pillar, pyramid
const S = require('./skills')
const { Vec3 } = S
const { sleep } = require('./util')
const log = require('./log')
const ST = require('./structures')

const BUILD_RE = /^(cobblestone|stone|stone_bricks|bricks|.*_planks|dirt|andesite|diorite|granite|deepslate|cobbled_deepslate|sandstone|netherrack|terracotta)$/
const buildCount = bot => bot.inventory.items().filter(i => BUILD_RE.test(i.name)).reduce((a, i) => a + i.count, 0)

function pickMaterial(bot) {
  const items = bot.inventory.items().filter(i => BUILD_RE.test(i.name))
  if (!items.length) return null
  const pref = ['cobblestone', 'stone', 'stone_bricks', 'bricks']
  for (const p of pref) { const it = items.find(i => i.name === p); if (it && it.count > 0) return it.name }
  const by = {}
  for (const i of items) by[i.name] = (by[i.name] || 0) + i.count
  return Object.entries(by).sort((a, b) => b[1] - a[1])[0][0]
}

async function gatherMaterials(bot, n) {
  const have = buildCount(bot)
  if (have >= n) return true
  const hasPick = S.hasAny(bot, /_pickaxe$/)
  if (hasPick) {
    await S.mineUntil(bot, ['stone', 'cobblestone', 'andesite', 'diorite', 'granite', 'dirt'].slice(0, 5), () => buildCount(bot), n, { maxMs: 240000 })
  }
  if (buildCount(bot) < n) {
    const needPlanks = n - buildCount(bot)
    await S.getLogs(bot, Math.min(40, Math.ceil(needPlanks / 4) + S.logCount(bot)))
    let g = 0
    while (buildCount(bot) < n && S.logCount(bot) > 0 && g++ < 40) {
      const log0 = bot.inventory.items().find(i => /_log$/.test(i.name))
      await S.craftRaw(bot, log0.name.replace('_log', '_planks'), 1, null)
    }
  }
  return buildCount(bot) >= n
}

const HAS = (bot, n) => bot.inventory.items().some(i => i.name === n && i.count > 0)
// block/role -> kaunsa item rakhna hai ('SKIP' = chhod do, null = material nahi)
function matFor(bot, b) {
  const n = b.name
  if (!n || n === 'main' || n === 'roof' || n === 'floor' || n === 'wall') return pickMaterial(bot)
  if (n === 'torch' || /torch|lantern/.test(n)) return HAS(bot, 'torch') ? 'torch' : 'SKIP'
  if (n === 'glass' || /glass/.test(n)) return HAS(bot, 'glass') ? 'glass' : pickMaterial(bot)
  if (n === 'door' || /door|ladder|sign|banner|carpet|flower|leaves|grass|vine|fern|_bed$|chest|barrel|button|pressure|lever|rail|water|lava/.test(n)) return 'SKIP'
  if (HAS(bot, n)) return n
  return pickMaterial(bot)
}

// ---- blueprint generators: relative coords (x,y,z) y=0 pehli wall layer ----
function perimeter(w, d) {
  const out = []
  for (let x = 0; x < w; x++) out.push([x, 0])
  for (let z = 1; z < d; z++) out.push([w - 1, z])
  for (let x = w - 2; x >= 0; x--) out.push([x, d - 1])
  for (let z = d - 2; z >= 1; z--) out.push([0, z])
  return out
}

function boxBlueprint(w, d, h, { roof = true, doorGap = true } = {}) {
  const per = perimeter(w, d)
  const blocks = []
  for (let y = 0; y < h; y++) per.forEach(([x, z], i) => blocks.push({ x, y, z, order: i, tag: 'wall' }))
  if (roof) {
    for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) {
      const ring = Math.min(x, z, w - 1 - x, d - 1 - z)
      blocks.push({ x, y: h, z, order: ring * 1000 + x * 50 + z, tag: 'roof' })
    }
  }
  return blocks
}

function makeBlueprint(kind, o = {}) {
  switch (kind) {
    case 'house': { const w = o.w || 5, d = o.d || 5, h = o.h || 3; return { w, d, h, door: true, blocks: boxBlueprint(w, d, h) } }
    case 'tower': { const h = o.h || 10; return { w: 3, d: 3, h, door: true, blocks: boxBlueprint(3, 3, h, { roof: true }) } }
    case 'wall': {
      const L = o.w || 8, h = o.h || 3, blocks = []
      for (let y = 0; y < h; y++) for (let x = 0; x < L; x++) blocks.push({ x, y, z: 0, order: x, tag: 'wall' })
      return { w: L, d: 1, h, door: false, blocks }
    }
    case 'platform': {
      const w = o.w || 6, d = o.d || 6, blocks = []
      for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) blocks.push({ x, y: 0, z, order: x * 50 + z, tag: 'floor' })
      return { w, d, h: 0, door: false, blocks, floorOnly: true }
    }
    case 'pillar': {
      const h = o.h || 6, blocks = []
      for (let y = 0; y < h; y++) blocks.push({ x: 0, y, z: 0, order: 0, tag: 'wall' })
      return { w: 1, d: 1, h, door: false, blocks }
    }
    case 'pyramid': {
      const s = o.w || 7, blocks = []
      let y = 0
      for (let size = s; size >= 1; size -= 2, y++) {
        const off = (s - size) / 2
        for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) {
          const ring = Math.min(x, z, size - 1 - x, size - 1 - z)
          blocks.push({ x: x + off, y, z: z + off, order: ring * 1000 + x * 50 + z, tag: 'wall' })
        }
      }
      return { w: s, d: s, h: y, door: false, blocks }
    }
  }
  return null
}

// ---- ground helpers ----
function groundY(bot, x, z, y0) {
  for (let y = y0 + 8; y >= y0 - 10; y--) {
    const b = bot.blockAt(new Vec3(x, y, z))
    if (!b) continue
    if (b.boundingBox === 'block' && !/leaves|log$/.test(b.name)) {
      const above = bot.blockAt(new Vec3(x, y + 1, z))
      if (!above || S.REPLACEABLE.test(above.name) || /leaves|log$/.test(above.name)) return { y, liquid: false, name: b.name }
    }
    if (b.name === 'water' || b.name === 'lava') return { y, liquid: true, name: b.name }
  }
  return null
}

function findFlatSpot(bot, cx, cz, w, d, y0) {
  for (let t = 0; t < 40; t++) {
    const rad = t === 0 ? 0 : 3 + t * 0.6
    const a = Math.random() * Math.PI * 2
    const ox = Math.floor(cx + Math.cos(a) * rad), oz = Math.floor(cz + Math.sin(a) * rad)
    let min = 999, max = -999, bad = false
    for (let x = 0; x < w && !bad; x++) for (let z = 0; z < d; z++) {
      const g = groundY(bot, ox + x, oz + z, y0)
      if (!g || g.liquid) { bad = true; break }
      min = Math.min(min, g.y); max = Math.max(max, g.y)
    }
    if (!bad && max - min <= 1) return { x: ox, z: oz, floorY: max }
  }
  return null
}

function facingVector(bot, who) {
  const e = who && who.entity ? who.entity : bot.entity
  const yaw = e.yaw
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw)
  return Math.abs(fx) > Math.abs(fz) ? { x: Math.sign(fx), z: 0 } : { x: 0, z: Math.sign(fz) || 1 }
}

async function build(bot, kind, opts = {}, say = () => {}) {
  const bp = opts.blueprint || makeBlueprint(kind, opts)
  if (!bp) { say(`Mujhe "${kind}" banana nahi aata. Try: house, tower, wall, platform, pillar, pyramid`); return false }
  const total = bp.blocks.length + (bp.door ? 0 : 0)
  say(`${kind} banane ke liye ~${total} blocks chahiye, material jama kar raha hoon...`)
  const needed = total + 6
  await gatherMaterials(bot, needed)
  if (buildCount(bot) < Math.min(needed, 20)) { say('Material nahi mil raha, thodi der baad try karunga.'); return false }

  const base = bot.entity.position.floored()
  const f = opts.origin ? { x: 0, z: 1 } : facingVector(bot, opts.who)
  const cx = opts.origin ? opts.origin.x : base.x + f.x * (3 + Math.ceil(bp.w / 2)) - Math.floor(bp.w / 2)
  const cz = opts.origin ? opts.origin.z : base.z + f.z * (3 + Math.ceil(bp.d / 2)) - Math.floor(bp.d / 2)
  const spot = findFlatSpot(bot, cx, cz, bp.w, bp.d, base.y)
  if (!spot) { say('Yaha flat jagah nahi mili, thoda aur khula area dikhao.'); return false }
  const x0 = spot.x, z0 = spot.z, y0 = spot.floorY + 1

  // door gap (front wall ke beech)
  let doorRel = null
  if (bp.door) {
    const fx = opts.origin ? 0 : -f.x, fz = opts.origin ? 0 : -f.z // structure ka front = requester ki taraf
    if (Math.abs(fx) > 0) doorRel = { x: fx > 0 ? bp.w - 1 : 0, z: Math.floor(bp.d / 2) }
    else doorRel = { x: Math.floor(bp.w / 2), z: fz > 0 ? bp.d - 1 : 0 }
  }
  let blocks = bp.blocks.filter(b => !(doorRel && b.tag === 'wall' && b.x === doorRel.x && b.z === doorRel.z && b.y < 2))
  // foundation: neeche gap ho to bharo
  const foundation = []
  if (!bp.floorOnly) {
    for (let x = 0; x < bp.w; x++) for (let z = 0; z < bp.d; z++) {
      const g = groundY(bot, x0 + x, z0 + z, y0)
      if (g) for (let y = g.y + 1; y < y0; y++) foundation.push({ x, y: y - y0, z, order: -1, tag: 'floor' })
    }
  }
  blocks = foundation.concat(blocks)
  blocks.sort((a, b) => (a.y - b.y) || (a.order - b.order))

  let placed = 0, failed = 0
  say(`Build shuru: (${x0}, ${y0}, ${z0})`)
  for (const b of blocks) {
    S.checkCancel(bot)
    while (bot.__state && bot.__state.fighting) await sleep(300)
    let mat = matFor(bot, b)
    if (mat === 'SKIP') continue
    if (!mat) { await gatherMaterials(bot, 20); mat = matFor(bot, b); if (!mat) { say('Material khatam ho gaya.'); break } if (mat === 'SKIP') continue }
    const pos = new Vec3(x0 + b.x, y0 + b.y, z0 + b.z)
    const ok = await S.placeAt(bot, pos, mat)
    if (ok) placed++; else failed++
    if (failed > 25) { say('Bahut placements fail ho rahe hain, ruk raha hoon.'); break }
    if (placed && placed % 30 === 0) log(`build progress ${placed}/${blocks.length}`)
  }
  // finishing touches
  try {
    if (bp.door && doorRel) {
      const planks = bot.inventory.items().find(i => /_planks$/.test(i.name))
      if (planks && !S.hasAny(bot, /_door$/) && planks.count >= 6) await S.craft(bot, planks.name.replace('_planks', '_door'), 3)
      const door = bot.inventory.items().find(i => /_door$/.test(i.name) && !/trap/.test(i.name))
      if (door) await S.placeAt(bot, new Vec3(x0 + doorRel.x, y0, z0 + doorRel.z), door.name)
    }
    if (bp.door && S.hasItem(bot, 'torch')) await S.placeAt(bot, new Vec3(x0 + 1, y0, z0 + 1), 'torch')
  } catch (e) { if (e.cancelled) throw e }
  bot.__lastBuild = { kind, x0, y0, z0, w: bp.w, d: bp.d }
  if (placed > 20 && bot.__mem && opts.setHome !== false && bp.w >= 5 && bp.d >= 5) bot.__mem.setHome(new Vec3(x0 + Math.floor(bp.w / 2), y0, z0 + Math.floor(bp.d / 2)))
  if (!placed) { say(`${kind} nahi ban paaya, yahan block rakh nahi pa raha.`); return false }
  say(`${kind} ban gaya! (${placed} blocks placed${failed ? `, ${failed} fail` : ''})`)
  return placed > 0
}

async function buildAny(bot, spec, say = () => {}) {
  let bp = null, label = spec.kind || spec.name || 'structure'
  try {
    if (spec.url) { say('Schematic download kar raha hoon...'); bp = await ST.importUrl(spec.url); label = 'schematic' }
    else if (spec.name && ST.load(spec.name)) { bp = ST.load(spec.name); label = spec.name }
    else if (spec.description) {
      say('Design bana raha hoon (AI)...')
      const r = await ST.design(spec.description)
      if (!r) { say('AI design nahi bana paya (limit ya key). Built-in house/tower/wall/pyramid try karo.'); return false }
      bp = r.bp; label = r.name
    }
  } catch (e) { say('Structure load nahi hua: ' + e.message); return false }
  if (bp) { say(`"${label}" ban raha hai: ${bp.blocks.length} blocks, ${bp.w}x${bp.h}x${bp.d}`); return build(bot, label, { blueprint: bp, who: spec.who }, say) }
  return build(bot, spec.kind || 'house', { w: spec.w, d: spec.d, h: spec.h, who: spec.who }, say)
}

module.exports = { buildAny, build, makeBlueprint, buildCount, gatherMaterials, pickMaterial }
