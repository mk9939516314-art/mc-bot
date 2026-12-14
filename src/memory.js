// Persistent memory: ghar, stations, POIs (ore/village...), visited chunks, deaths, lessons, ore-Y stats
const fs = require('fs'), path = require('path')
const FILE = process.env.MEMORY_FILE || path.join(__dirname, '..', 'data', 'memory.json')
const log = require('./log')

function load() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true })
  let d = {}
  try { d = JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch (_) {}
  d = Object.assign({ home: null, stations: {}, pois: [], visited: [], deaths: [], oreY: {}, lessons: [], unknown: [], requests: [], placed: [], skills: {}, insights: [], tune: {}, notes: {}, stats: { runs: 0, deaths: 0, builds: 0 } }, d)
  d.stats.runs++
  const visited = new Set(d.visited)
  const api = {
    data: d,
    visitedCount: () => visited.size,
    isVisited: (cx, cz) => visited.has(cx + ',' + cz),
    visit(pos) { const k = Math.floor(pos.x / 16) + ',' + Math.floor(pos.z / 16); if (!visited.has(k)) { visited.add(k); if (visited.size > 6000) visited.delete(visited.values().next().value) } },
    setHome(p) { d.home = { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }; log('MEMORY home =', JSON.stringify(d.home)); api.save() },
    station(name, p) { d.stations[name] = { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) } },
    addPoi(type, p) {
      if (d.pois.some(o => o.type === type && Math.abs(o.x - p.x) + Math.abs(o.z - p.z) < 12)) return
      d.pois.push({ type, x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z), t: Date.now() })
      if (d.pois.length > 300) d.pois.shift()
    },
    nearestPoi(type, from) { let best = null, bd = 1e9; for (const o of d.pois) if (o.type === type) { const dd = Math.hypot(o.x - from.x, o.z - from.z); if (dd < bd) { bd = dd; best = o } } return best && { ...best, dist: Math.round(bd) } },
    noteDeath(p) { d.deaths.push({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z), t: Date.now(), recovered: false }); d.stats.deaths++; if (d.deaths.length > 20) d.deaths.shift(); api.save() },
    noteOre(key, y) { const b = Math.round(y / 8) * 8; d.oreY[key] = d.oreY[key] || {}; d.oreY[key][b] = (d.oreY[key][b] || 0) + 1 },
    bestY(key, def) { const o = d.oreY[key]; if (!o) return def; const e = Object.entries(o).sort((a, b) => b[1] - a[1])[0]; return e && e[1] >= 3 ? parseInt(e[0], 10) : def },
    lesson(t) { d.lessons.push(`${new Date().toISOString().slice(5, 16)} ${t}`); if (d.lessons.length > 60) d.lessons.shift() },
    unknownMsg(u, t) { d.unknown.push({ u, t, at: Date.now() }); if (d.unknown.length > 30) d.unknown.shift() },
    // naya world (server reset/shift) ho to world-specific yaaddasht saaf; skills/insights/tune bachaye
    checkWorld(fp) {
      if (d.world === fp) return false
      log('MEMORY: world badla ho sakta hai (', d.world, '->', fp, ') -> ghar/POI/visited reset, skills & seekh safe')
      d.world = fp; d.anchor = null; d.home = null; d.stations = {}; d.pois = []; d.placed = []; d.deaths = []; d.oreY = {}; visited.clear(); api.save(); return true
    },
    save() { try { d.visited = [...visited]; fs.writeFileSync(FILE, JSON.stringify(d)) } catch (e) { log('memory save fail', e.message) } },
  }
  setInterval(() => api.save(), 20000).unref()
  log(`MEMORY loaded: home=${d.home ? 'yes' : 'no'} pois=${d.pois.length} visited=${visited.size} deaths=${d.stats.deaths} runs=${d.stats.runs}`)
  return api
}
module.exports = { load }
