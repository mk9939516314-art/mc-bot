// Entry point. Chalao:  node index.js
const mineflayer = require('mineflayer')
const { pathfinder } = require('mineflayer-pathfinder')
const collectBlock = require('mineflayer-collectblock').plugin
const pvp = require('mineflayer-pvp').plugin
const tool = require('mineflayer-tool').plugin
const armorManager = require('mineflayer-armor-manager')
const cfg = require('./config')
const log = require('./src/log')
const S = require('./src/skills')
const X = require('./src/skills2')
const { createBrain } = require('./src/brain')
const { makeChat } = require('./src/chat')
const llm = require('./src/llm')

const SAFE = process.env.MC_SAFE === '1', DEBUG = process.env.MC_DEBUG === '1'
let delay = cfg.reconnectBaseMs
process.on('uncaughtException', e => log('uncaught', e))
process.on('unhandledRejection', e => log('unhandled', e))

function start() {
  log('LLM:', JSON.stringify(llm.info()), '| owners:', JSON.stringify(cfg.owners))
  log(`Connecting to ${cfg.host}:${cfg.port} as ${cfg.username}`)
  const bot = mineflayer.createBot({
    host: cfg.host, port: cfg.port, username: cfg.username, auth: cfg.auth, version: cfg.version,
    checkTimeoutInterval: 90000, hideErrors: false,
  })
  let brain = null, ended = false
  if (DEBUG) {
    let n = 0, w = 0
    const js = o => { try { return JSON.stringify(o, (k, v) => typeof v === 'bigint' ? String(v) : v).slice(0, 260) } catch (_) { return '?' } }
    bot._client.on('packet', (d, m) => { if (/position|teleport|look|respawn|login|abilities/.test(m.name) && n++ < 14) log('IN', m.name, js(d)) })
    bot._client.on('writePacket', (name, p) => { if (w++ < 40 && /position|look|teleport|flying|move|settings|brand|input|command/.test(name)) log('OUT', name, js(p)) })
  }

  bot.loadPlugin(pathfinder); bot.loadPlugin(tool); bot.loadPlugin(collectBlock); bot.loadPlugin(pvp); bot.loadPlugin(armorManager)

  const joinTimer = setTimeout(() => { log('join timeout: server off/starting ho sakta hai'); try { bot.end() } catch (_) {} finish('join timeout') }, 90000)
  bot.once('spawn', () => {
    clearTimeout(joinTimer)
    log('Spawned at', bot.entity.position.floored().toString(), 'version', bot.version)
    delay = cfg.reconnectBaseMs
    if (SAFE) { log('SAFE mode: brain off'); return }
    S.setupMovements(bot)
    X.installMLG(bot)
    let sayFn = () => {}
    brain = createBrain(bot, cfg, t => sayFn(t))
    const real = makeChat(bot, brain, cfg, log)
    sayFn = real.say
    bot.on('chat', (u, m) => real.onMessage(u, m))
    bot.on('whisper', (u, m) => real.onMessage(u, '!' + m))
    if (process.env.MC_TEST_GIVE) { // sirf testing: creative server me items do
      const Item = require('prismarine-item')(bot.registry)
      process.env.MC_TEST_GIVE.split(',').forEach((nm, i) => bot.creative.setInventorySlot(36 + i, new Item(bot.registry.itemsByName[nm].id, 64)).catch(e => log('give fail', e.message)))
    }
    real.say('Hello! Main ' + cfg.username + ' hoon. "help" likho.')
  })
  bot.on('death', () => log('DIED'))
  bot.on('respawn', () => { log('respawned'); if (brain) brain.cancelAll() })
  let lastHp = 20
  bot.on('health', () => {
    if (bot.health < lastHp - 0.5) {
      const near = Object.values(bot.entities).filter(e => e.position && e !== bot.entity && e.position.distanceTo(bot.entity.position) < 8 && e.type !== 'orb' && e.name !== 'item').map(e => e.name).slice(0, 5)
      log(`HURT hp=${Math.round(bot.health)} water=${bot.entity.isInWater} lava=${bot.entity.isInLava} oxygen=${bot.oxygenLevel} pos=${bot.entity.position.floored()} near=[${near}]`)
    }
    lastHp = bot.health
    if (bot.health <= 0) log('health 0')
  })
  bot.on('kicked', r => log('KICKED', typeof r === 'string' ? r : JSON.stringify(r)))
  bot.on('error', e => log('ERROR', e.message))
  bot.on('end', finish)
  function finish(reason) {
    if (ended) return; ended = true
    clearTimeout(joinTimer)
    log('Disconnected:', reason, `-> reconnect in ${delay / 1000}s`)
    if (brain) brain.stop()
    setTimeout(start, delay); delay = Math.min(delay * 2, cfg.reconnectMaxMs)
  }
}
start()
