// Structure library: ASCII layers (LLM design), .schem / vanilla .nbt import, saved library
const fs = require('fs'), path = require('path')
const zlib = require('zlib')
const nbt = require('prismarine-nbt')
const llm = require('./llm')
const log = require('./log')

const LIB = path.join(__dirname, '..', 'data', 'library')
fs.mkdirSync(LIB, { recursive: true })
const MAX_BLOCKS = parseInt(process.env.MAX_BUILD_BLOCKS || '1500', 10)
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'structure'

function save(name, bp) { fs.writeFileSync(path.join(LIB, slug(name) + '.json'), JSON.stringify(bp)) }
function load(name) { try { return JSON.parse(fs.readFileSync(path.join(LIB, slug(name) + '.json'), 'utf8')) } catch (_) { return null } }
function list() { try { return fs.readdirSync(LIB).filter(f => f.endsWith('.json')).map(f => f.replace('.json', '')) } catch (_) { return [] } }

function finish(blocks, w, h, d) {
  blocks = blocks.filter(b => b.name !== 'air')
  if (!blocks.length) return null
  if (blocks.length > MAX_BLOCKS) throw new Error(`structure bahut bada hai (${blocks.length} blocks, limit ${MAX_BLOCKS})`)
  blocks.forEach((b, i) => { b.order = i })
  return { w, d, h, door: false, blocks, custom: true }
}

// layers[y][z] = "row of chars along x"; legend maps char -> block name or role (main/roof/floor/glass/torch/door)
function fromLayers(spec) {
  const layers = spec.layers, legend = spec.legend || {}
  if (!Array.isArray(layers) || !layers.length) throw new Error('layers missing')
  const blocks = []
  let w = 0, d = 0
  layers.forEach((layer, y) => {
    if (!Array.isArray(layer)) throw new Error('layer must be list of rows')
    d = Math.max(d, layer.length)
    layer.forEach((row, z) => {
      w = Math.max(w, String(row).length)
      String(row).split('').forEach((ch, x) => {
        if (ch === '.' || ch === ' ') return
        const name = legend[ch]
        if (!name) return
        blocks.push({ x, y, z, name: String(name).replace(/^minecraft:/, '') })
      })
    })
  })
  return finish(blocks, w, layers.length, d)
}

function readVarints(arr) { const out = []; let i = 0; while (i < arr.length) { let v = 0, s = 0, b; do { b = arr[i++] & 0xff; v |= (b & 0x7f) << s; s += 7 } while (b & 0x80 && i < arr.length); out.push(v) } return out }
const clean = n => String(n).replace(/^minecraft:/, '').replace(/\[.*$/, '')

async function parseSchematicBuffer(buf) {
  const { parsed } = await nbt.parse(buf)
  let root = nbt.simplify(parsed)
  if (root.Schematic) root = root.Schematic            // Sponge v3
  const blocks = []
  if (root.Palette !== undefined || (root.Blocks && root.Blocks.Palette)) {
    const pal = root.Palette || root.Blocks.Palette
    const data = root.BlockData || (root.Blocks && root.Blocks.Data)
    const W = root.Width, H = root.Height, L = root.Length
    const inv = {}; for (const [k, v] of Object.entries(pal)) inv[v] = clean(k)
    const idx = readVarints(data)
    for (let i = 0; i < idx.length; i++) {
      const name = inv[idx[i]]; if (!name || /^(air|cave_air|void_air)$/.test(name)) continue
      const x = i % W, z = Math.floor(i / W) % L, y = Math.floor(i / (W * L))
      blocks.push({ x, y, z, name })
    }
    return finish(blocks, W, H, L)
  }
  if (root.palette && root.blocks && root.size) { // vanilla structure .nbt
    const names = root.palette.map(p => clean(p.Name))
    for (const b of root.blocks) { const name = names[b.state]; if (!name || /^(air|cave_air|void_air|structure_void)$/.test(name)) continue; blocks.push({ x: b.pos[0], y: b.pos[1], z: b.pos[2], name }) }
    return finish(blocks, root.size[0], root.size[1], root.size[2])
  }
  throw new Error('format samajh nahi aaya (sirf .schem aur vanilla .nbt)')
}

async function importUrl(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'mc-bot/1.0' } })
  if (!r.ok) throw new Error('download fail http ' + r.status)
  const buf = Buffer.from(await r.arrayBuffer())
  if (buf.length > 5e6) throw new Error('file bahut badi')
  return parseSchematicBuffer(buf)
}

const DESIGN_SYSTEM = `You design small Minecraft structures. Output ONLY JSON:
{"name":"short-name","legend":{"#":"main","R":"roof","G":"glass","D":"door","T":"torch","F":"floor"},"layers":[["row","row",...],...]}
layers[0] is the ground layer (y=0), each next entry is one block higher; each layer is a list of rows (z), each row a string of chars along x. "." = air. Legend values: main, roof, floor, glass, torch, door, or an exact block name (e.g. "stone_bricks"). Max size 15x12x15, max 900 solid blocks. Keep it recognisable, hollow inside, with a 1x2 doorway. No prose.`
async function design(description) {
  const out = await llm.json(DESIGN_SYSTEM, 'Design: ' + description, { tier: 'smart', maxTokens: 1500, timeoutMs: 45000 })
  if (!out) return null
  const bp = fromLayers(out)
  if (!bp) return null
  const name = slug(out.name || description)
  save(name, bp); log('DESIGN saved', name, bp.blocks.length, 'blocks')
  return { name, bp }
}

module.exports = { fromLayers, parseSchematicBuffer, importUrl, design, save, load, list, slug, MAX_BLOCKS }
