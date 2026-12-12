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
const { createBrain } = require('./src/brain')
const { makeChat } = require('./src/chat')

let delay = cfg.reconnectBaseMs
process.on('uncaughtException', e => log('uncaught', e))
process.on('unhandledRejection', e => log('unhandled', e))

function start() {
  log(`Connecting to ${cfg.host}:${cfg.port} as ${cfg.username}`)
  const bot = mineflayer.createBot({
    host: cfg.host, port: cfg.port, username: cfg.username, auth: cfg.auth, version: cfg.version,
    checkTimeoutInterval: 90000, hideErrors: false,
  })
  let brain = null, ended = false

  bot.loadPlugin(pathfinder); bot.loadPlugin(tool); bot.loadPlugin(collectBlock); bot.loadPlugin(pvp); bot.loadPlugin(armorManager)

  bot.once('spawn', () => {
    log('Spawned at', bot.entity.position.floored().toString(), 'version', bot.version)
    delay = cfg.reconnectBaseMs
    S.setupMovements(bot)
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
  bot.on('health', () => { if (bot.health <= 0) log('health 0') })
  bot.on('kicked', r => log('KICKED', typeof r === 'string' ? r : JSON.stringify(r)))
  bot.on('error', e => log('ERROR', e.message))
  bot.on('end', reason => {
    if (ended) return; ended = true
    log('Disconnected:', reason, `-> reconnect in ${delay / 1000}s`)
    if (brain) brain.stop()
    setTimeout(start, delay); delay = Math.min(delay * 2, cfg.reconnectMaxMs)
  })
}
start()
