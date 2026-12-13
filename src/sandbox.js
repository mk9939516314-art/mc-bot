// Self-development: bot khud naye "skills" (JS) likhta hai (LLM se), worker thread ke sandbox me test karta hai,
// kaam kare to data me save karke baad me dobara use karta hai. Skill code sirf `api` object use kar sakta hai.
const { Worker } = require('worker_threads')
const S = require('./skills')
const X = require('./skills2')
const llm = require('./llm')
const log = require('./log')
const { sleep } = require('./util')
const { Vec3, goals } = S

const BAN = /\b(require|import|export|process|global|globalThis|eval|Function|constructor|prototype|__proto__|child_process|fs|fetch|XMLHttpRequest|WebSocket|Buffer|Proxy|Reflect|Symbol|window|module|exports|worker_threads|setInterval|setImmediate|Atomics|SharedArrayBuffer|WebAssembly|getPrototypeOf|defineProperty)\b/
const DENY_DIG = /chest|barrel|shulker|_bed$|bedrock|barrier|command_block|portal|spawner|furnace|crafting_table|enchanting|anvil|beacon/

const DOC = `api (all async, use await): say(text) sleep(ms<=10000) pos()->{x,y,z} stats()->{hp,food,time,y} inv()->{item:count} count(item)
blockAt(x,y,z)->name find(blockName,radius<=64,n<=20)->[{x,y,z}] entities(radius<=32)->[{name,dist,x,y,z}] goto(x,y,z,range=2)->bool
dig(x,y,z)->bool place(x,y,z,item)->bool mine(blockName,n)->collected craft(item,n)->bool smelt(item,n)->bool equip(item)->bool eat()->bool
attack(mobName)->bool (hostile/animals, never players) toss(item,n) home()->{x,y,z}|null remember(key,text) recall(key)`

function validate(code) {
  if (typeof code !== 'string' || code.length < 20 || code.length > 7000) throw new Error('code length invalid')
  const m = code.match(BAN); if (m) throw new Error('banned word: ' + m[0])
  if (!/async\s+function\s+run\s*\(\s*api\s*(,\s*args\s*)?\)/.test(code)) throw new Error('must define: async function run(api, args)')
}

const num = v => { v = Number(v); if (!Number.isFinite(v)) throw new Error('bad number'); return v }
const nm = v => { v = String(v).replace(/^minecraft:/, ''); if (!/^[a-z0-9_]{1,64}$/.test(v)) throw new Error('bad name'); return v }

function makeApi(bot, say) {
  const mem = bot.__mem
  return {
    say: async t => { say(String(t).slice(0, 200)); return true },
    sleep: async ms => { await sleep(Math.min(10000, Math.max(0, num(ms)))); return true },
    pos: async () => { const p = bot.entity.position; return { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) } },
    stats: async () => ({ hp: Math.round(bot.health), food: bot.food, time: bot.time ? bot.time.timeOfDay : 0, y: Math.floor(bot.entity.position.y) }),
    inv: async () => { const o = {}; bot.inventory.items().forEach(i => { o[i.name] = (o[i.name] || 0) + i.count }); return o },
    count: async item => S.count(bot, nm(item)),
    blockAt: async (x, y, z) => { const b = bot.blockAt(new Vec3(num(x), num(y), num(z))); return b ? b.name : null },
    find: async (name, radius = 32, n = 10) => S.findBlocks(bot, [nm(name)], Math.min(64, num(radius)), Math.min(20, num(n))).map(p => ({ x: p.x, y: p.y, z: p.z })),
    entities: async (r = 24) => Object.values(bot.entities).filter(e => e !== bot.entity && e.position && e.position.distanceTo(bot.entity.position) < Math.min(32, num(r))).slice(0, 20).map(e => ({ name: e.name || e.type, dist: Math.round(e.position.distanceTo(bot.entity.position)), x: Math.floor(e.position.x), y: Math.floor(e.position.y), z: Math.floor(e.position.z) })),
    goto: async (x, y, z, range = 2) => S.goto(bot, new goals.GoalNear(num(x), num(y), num(z), Math.max(1, num(range))), 60000),
    dig: async (x, y, z) => { const p = new Vec3(num(x), num(y), num(z)); const b = bot.blockAt(p); if (!b || DENY_DIG.test(b.name)) return false; return X.digAt(bot, p) },
    place: async (x, y, z, item) => S.placeAt(bot, new Vec3(num(x), num(y), num(z)), nm(item), { dig: false }),
    mine: async (name, n = 1) => {
      const b = nm(name); if (DENY_DIG.test(b)) return 0
      let got = 0
      for (let i = 0; i < Math.min(32, num(n)); i++) {
        S.checkCancel(bot)
        const p = S.findBlocks(bot, [b], 48, 1)[0]; if (!p) break
        const blk = bot.blockAt(p); if (!blk) break
        await S.makeRoom(bot, 1)
        try { await bot.collectBlock.collect(blk, { ignoreNoPath: true, count: 1 }); got++ } catch (e) { if (e.cancelled) throw e; break }
      }
      return got
    },
    craft: async (item, n = 1) => S.craft(bot, nm(item), Math.min(64, num(n))),
    smelt: async (item, n = 1) => S.smelt(bot, nm(item), Math.min(64, num(n))),
    equip: async item => { const it = bot.inventory.items().find(i => i.name === nm(item)); if (!it) return false; await bot.equip(it, 'hand'); return true },
    eat: async () => S.eat(bot),
    attack: async mob => {
      const n = nm(mob); if (n === 'player') return false
      const e = Object.values(bot.entities).filter(x => x.name === n && x.position).sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0]
      if (!e) return false
      await S.gotoNear(bot, e.position, 2, 15000); await S.fight(bot, e, 15000); return true
    },
    toss: async (item, n = 1) => { const it = bot.inventory.items().find(i => i.name === nm(item)); if (!it) return false; await bot.toss(it.type, null, Math.min(it.count, num(n))); return true },
    home: async () => (mem && mem.data.home) || null,
    remember: async (k, v) => { if (!mem) return false; const keys = Object.keys(mem.data.notes); if (keys.length >= 40 && !(k in mem.data.notes)) return false; mem.data.notes[String(k).slice(0, 40)] = String(v).slice(0, 200); return true },
    recall: async k => (mem && mem.data.notes[String(k).slice(0, 40)]) || null,
  }
}

const WORKER = `
const { parentPort, workerData } = require('worker_threads')
const vm = require('vm')
let id = 0; const pending = new Map()
parentPort.on('message', m => { const p = pending.get(m.id); if (!p) return; pending.delete(m.id); m.ok ? p.res(m.value) : p.rej(new Error(m.error)) })
const call = (name, json) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); parentPort.postMessage({ id: i, name, json }) })
const ctx = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } })
ctx.__call = call; ctx.__args = workerData.args
vm.runInContext('(function(){ const c = __call; delete globalThis.__call; const names = ' + JSON.stringify(workerData.names) + '; const api = {}; for (const n of names) api[n] = async (...a) => JSON.parse(await c(n, JSON.stringify(a))); globalThis.api = Object.freeze(api) })()', ctx)
try {
  vm.runInContext(workerData.code + '\\n;globalThis.__run = run;', ctx, { timeout: 1000 })
  vm.runInContext('globalThis.__out = (async () => { const r = await __run(api, JSON.parse(__args)); return JSON.stringify(r === undefined ? null : r) })()', ctx, { timeout: 1000 })
  ctx.__out.then(r => parentPort.postMessage({ done: true, result: r }), e => parentPort.postMessage({ done: true, error: String((e && e.message) || e) }))
} catch (e) { parentPort.postMessage({ done: true, error: String((e && e.message) || e) }) }
`

function runSkill(bot, code, args = {}, { say = () => {}, timeoutMs = 150000 } = {}) {
  try { validate(code) } catch (e) { return Promise.resolve({ ok: false, error: e.message }) }
  const API = makeApi(bot, say)
  const worker = new Worker(WORKER, { eval: true, workerData: { code, args: JSON.stringify(args || {}), names: Object.keys(API) }, resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 } })
  let calls = 0
  return new Promise(resolve => {
    let over = false
    const done = r => { if (over) return; over = true; clearTimeout(t); worker.terminate().catch(() => {}); resolve(r) }
    const t = setTimeout(() => done({ ok: false, error: 'timeout' }), timeoutMs)
    worker.on('error', e => done({ ok: false, error: 'worker error: ' + e.message }))
    worker.on('message', async m => {
      if (m.done) return done(m.error ? { ok: false, error: m.error } : { ok: true, result: m.result })
      try {
        if (++calls > 500) throw new Error('too many api calls')
        S.checkCancel(bot)
        const fn = API[m.name]; if (!fn) throw new Error('unknown api ' + m.name)
        const v = await fn(...JSON.parse(m.json))
        if (!over) worker.postMessage({ id: m.id, ok: true, value: JSON.stringify(v === undefined ? null : v) })
      } catch (e) {
        if (e.cancelled) return done({ ok: false, error: 'cancelled' })
        if (!over) worker.postMessage({ id: m.id, ok: false, error: String(e.message).slice(0, 200) })
      }
    })
  })
}

const SKILL_SYSTEM = `You write a Minecraft bot skill in JavaScript. Output ONLY JSON:
{"name":"snake_case_name","description":"one line what it does","code":"async function run(api, args) { ...; return 'short result'; }"}
${DOC}
Rules: use ONLY the api object, always await. No require/import/process/fetch/eval/constructor. Under 60 lines. Bound every loop (max ~30 iterations). Check api.stats() hp>8 before risky actions. Return a short string.`
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'skill'

async function createSkill(bot, goal, say = () => {}) {
  const mem = bot.__mem; if (!mem) return null
  let feedback = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const out = await llm.json(SKILL_SYSTEM, `Goal: ${goal}\n${feedback}`, { tier: 'smart', maxTokens: 1400, timeoutMs: 45000 })
    if (!out || !out.code) return null
    try { validate(out.code) } catch (e) { feedback = `Your last code was rejected: ${e.message}. Fix it.`; continue }
    const name = slug(out.name || goal)
    say(`Naya skill seekh raha hoon: ${name}`)
    const r = await runSkill(bot, out.code, {}, { say })
    log('SKILL test', name, JSON.stringify(r).slice(0, 220))
    if (r.ok) {
      mem.data.skills[name] = { desc: String(out.description || goal).slice(0, 120), code: out.code, ok: 1, fail: 0, t: Date.now() }
      mem.lesson(`naya skill seekha: ${name}`); mem.save()
      return { name, result: r.result }
    }
    feedback = `The code failed with error: ${r.error}\nCode was:\n${out.code}\nFix it and return the full JSON again.`
  }
  return null
}

async function useSkill(bot, name, args, say) {
  const mem = bot.__mem; const sk = mem && mem.data.skills[name]
  if (!sk) return false
  const r = await runSkill(bot, sk.code, args || {}, { say })
  if (r.ok) sk.ok++; else { sk.fail++; mem.lesson(`skill ${name} fail: ${String(r.error).slice(0, 80)}`) }
  if (sk.fail >= 3 && sk.fail > sk.ok) { delete mem.data.skills[name]; log('skill hata diya (bekaar):', name) }
  return r.ok
}
const listSkills = bot => Object.entries((bot.__mem && bot.__mem.data.skills) || {}).slice(0, 10).map(([k, v]) => `${k}: ${v.desc}`)

module.exports = { runSkill, createSkill, useSkill, listSkills, validate, DOC }
