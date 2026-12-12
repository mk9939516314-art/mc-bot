// Chat commands: pehle rules (fast, hamesha chalte), na samjhe to local LLM
const B = require('./builder')
const S = require('./skills')
const llm = require('./llm')
const { Vec3 } = S

const { ITEMS, ORES, findItem } = require('./items')
const X = require('./skills2')
const P = require('./pvp')
const ST = require('./structures')
const B2 = B

function num(s, d) { const m = s.match(/\b(\d{1,3})\b/); return m ? parseInt(m[1], 10) : d }

function parseRules(msg) {
  const m = msg.toLowerCase().replace(/[!?.,]/g, ' ').replace(/\s+/g, ' ').trim()
  if (/^(hi+|hello+|hey+|hlo|helo|namaste|salaam|sup|yo|kya haal|kaise ho|kya hal)\b/.test(m)) return { action: 'chat', reply: 'Hello! Main ' + 'Builder_Bot' + ' hoon. Bolo kya karna hai: build, mine, bring, scan, pvp NAME... ya "help" likho.' }
  if (/\b(thanks|thank you|shukriya|dhanyavad|thx)\b/.test(m)) return { action: 'chat', reply: 'Koi baat nahi!' }
  if (/\b(who are you|tum kaun|kaun ho|tera naam|naam kya)\b/.test(m)) return { action: 'chat', reply: 'Main Builder_Bot hoon, tumhara Minecraft helper: mining, building, khana, ladai sab.' }
  if (/\b(stop|ruk|ruko|ruk ja|cancel|band kar|bas)\b/.test(m)) return { action: 'stop' }
  const pv = msg.match(/\b(?:pvp|fight|duel)\s+(?:with\s+)?([A-Za-z0-9_]{3,16})/i)
  if (pv && !/^(me|with|pro|please)$/i.test(pv[1])) return { action: 'pvp', args: { name: pv[1] } }
  if (/\b(sort|sorting|arrange|organize|organise)\b/.test(m)) return { action: 'sort' }
  if (/\b(stash|store everything|chest me rakh)\b/.test(m)) return { action: 'stash' }
  if (/\b(scan|aas paas|around|nearby|kya kya hai|what do you see|dikh raha)\b/.test(m)) return { action: 'scan' }
  if (/\b(help|commands|madad)\b/.test(m)) return { action: 'help' }
  if (/\b(status|kya kar raha|kya kr rha|health|hp)\b/.test(m)) return { action: 'status' }
  if (/\b(inventory|inv|bag|saman)\b/.test(m)) return { action: 'inventory' }
  if (/\b(auto on|autonomous on|khud khel|free play)\b/.test(m)) return { action: 'auto_on' }
  if (/\b(auto off|autonomous off|khud mat)\b/.test(m)) return { action: 'auto_off' }
  const g = m.match(/(?:goto|go to|jao|chal)\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)/)
  if (g) return { action: 'goto', args: { x: +g[1], y: +g[2], z: +g[3] } }
  const url = msg.match(/https?:\/\/\S+\.(?:schem|nbt)\b\S*/i)
  if (url) return { action: 'build', args: { url: url[0] } }
  const dz = msg.match(/\b(?:design|imagine|invent)\b\s+(?:me\s+|a\s+|an\s+)?(.{4,120})/i)
  if (dz) return { action: 'design', args: { description: dz[1].trim() } }
  for (const nm of ST.list()) if (m.includes(nm.replace(/-/g, ' ')) || m.includes(nm)) if (/\b(build|bana|banao|bna)\b/.test(m)) return { action: 'build', args: { name: nm } }
  if (/\b(build|bana|banao|bna|construct|make me)\b/.test(m)) {
    const kinds = [['house', /(house|ghar|home|hut|makaan)/], ['tower', /(tower|minar)/], ['wall', /(wall|deewar|diwar)/], ['platform', /(platform|floor|chabutra)/], ['pillar', /(pillar|pole|khamba)/], ['pyramid', /(pyramid)/]]
    for (const [k, re] of kinds) if (re.test(m)) {
      const args = { kind: k }
      if (/\b(big|large|bada|badi)\b/.test(m)) { args.w = 7; args.d = 7; args.h = 4 }
      const dim = m.match(/(\d+)\s*x\s*(\d+)(?:\s*x\s*(\d+))?/)
      if (dim) { args.w = +dim[1]; args.d = +dim[2]; if (dim[3]) args.h = +dim[3] }
      const h = m.match(/(\d+)\s*(?:high|tall|height|unch)/); if (h) args.h = +h[1]
      if (k === 'wall' || k === 'tower' || k === 'pillar') { const n = num(m, null); if (n && !dim) { if (k === 'wall') args.w = n; else args.h = n } }
      return { action: 'build', args }
    }
  }
  const ore = m.match(/\b(coal|copper|iron|lapis|gold|redstone|diamond|koyla|loha|heera)\b/)
  const oreKey = ore && ({ koyla: 'coal', loha: 'iron', heera: 'diamond' }[ore[1]] || ore[1])
  if (/\b(bring|give me|de do|dedo|de de|chahiye|laa ke do|le ke aa)\b/.test(m)) {
    if (oreKey) return { action: 'bring', args: { item: ORES[oreKey].item, ore: oreKey, n: num(m, 5) } }
    for (const it of ITEMS) if (it.re.test(m)) return { action: 'bring', args: { item: it.label, n: num(m, 16) } }
  }
  if (oreKey && /\b(mine|dig|khod|khodo|nikal|find|dhund)\b/.test(m)) return { action: 'mine_ore', args: { ore: oreKey, n: num(m, 5) } }
  if (/\b(collect|mine|gather|le aa|laao|lao|nikal|kaat|chop|get me|laa)\b/.test(m)) {
    for (const it of ITEMS) if (it.re.test(m)) return { action: 'collect', args: { item: it.label, n: num(m, 16) } }
    if (/\b(food|khana|meat)\b/.test(m)) return { action: 'collect', args: { item: 'food', n: num(m, 8) } }
  }
  if (/\b(sleep|so ja|sona|neend)\b/.test(m)) return { action: 'sleep' }
  if (/\b(follow|peeche|saath chal|mere sath)\b/.test(m)) return { action: 'follow' }
  if (/\b(come|aa ja|aajao|idhar aa|yaha aa|yahan aa|aao|here)\b/.test(m)) return { action: 'come' }
  return null
}

function makeChat(bot, brain, cfg, log) {
  let lastSay = 0
  const queue = []
  async function drain() {
    if (drain.run) return; drain.run = true
    while (queue.length) {
      const w = 1200 - (Date.now() - lastSay)
      if (w > 0) await new Promise(r => setTimeout(r, w))
      const t = queue.shift()
      try { bot.chat(t.slice(0, 250)) } catch (_) {}
      lastSay = Date.now()
    }
    drain.run = false
  }
  const say = t => { log('SAY', t); if (cfg.chatReplies) { queue.push(String(t)); drain() } }

  async function execute(cmd, username) {
    const a = cmd.args || {}
    const player = bot.players[username] && bot.players[username].entity
    switch (cmd.action) {
      case 'stop': brain.cancelAll(); say('Ruk gaya.'); break
      case 'help': say('build house/tower/wall/pyramid/<saved name> | build <url.schem> | design a small castle | collect wood 20 | mine iron 5 | bring diamond 3 | pvp NAME | sort | stash | come | follow | stop | status | sleep | goto x y z | auto on/off'); break
      case 'status': say(`HP ${Math.round(bot.health)}/20, food ${bot.food}/20, task: ${brain.currentName() || 'idle'}, pos ${bot.entity.position.floored()}`); break
      case 'inventory': { const inv = {}; bot.inventory.items().forEach(i => inv[i.name] = (inv[i.name] || 0) + i.count); say('Inv: ' + (Object.entries(inv).slice(0, 14).map(([k, v]) => `${k}x${v}`).join(', ') || 'khali')); break }
      case 'auto_on': brain.setAutonomous(true); say('Ab khud khelunga.'); break
      case 'auto_off': brain.setAutonomous(false); say('Ab sirf tumhare commands.'); break
      case 'come': brain.enqueue('come', async () => { if (!player) return say('Tum mujhe dikh nahi rahe.'); await S.gotoNear(bot, player.position, 2, 60000) }, true); break
      case 'follow': brain.enqueue('follow', async () => {
        if (!player) return say('Tum mujhe dikh nahi rahe.')
        say('Peeche aa raha hoon, "stop" bolo rukne ke liye.')
        while (true) { S.checkCancel(bot); const p = bot.players[username] && bot.players[username].entity; if (!p) break; await S.goto(bot, new S.goals.GoalFollow(p, 3), 4000).catch(e => { if (e.cancelled) throw e }); await new Promise(r => setTimeout(r, 400)) }
      }, true); break
      case 'goto': brain.enqueue('goto', async () => { await S.goto(bot, new S.goals.GoalNear(a.x, a.y, a.z, 1), 120000) }, true); break
      case 'sleep': brain.enqueue('sleep', () => brain.trySleep(true), true); break
      case 'collect': {
        const it = ITEMS.find(i => i.label === a.item || (a.item && i.re.test(String(a.item).toLowerCase())))
        if (a.item === 'food') { brain.enqueue('food', () => S.huntFood(bot, a.n || 8), true); say('Khana dhoondh raha hoon.'); break }
        if (!it) return say('Ye item mujhe nahi pata.')
        const target = it.count(bot) + (a.n || 16)
        brain.enqueue('collect ' + it.label, async () => { const ok = await S.mineUntil(bot, it.blocks, () => it.count(bot), target, { maxMs: 300000 }); say(ok ? `${it.label} le aaya.` : `${it.label} poora nahi mila (${it.count(bot)}).`) }, true)
        say(`${it.label} collect kar raha hoon.`); break
      }
      case 'scan': say((bot.__world && bot.__world.describe(true)) || 'scan ready nahi'); break
      case 'sort': brain.enqueue('sort', async () => { await X.sortInventory(bot); say('Inventory sort ho gayi.') }, true); break
      case 'stash': brain.enqueue('stash', () => X.stash(bot, say), true); break
      case 'mine_ore': brain.enqueue('mine ' + a.ore, async () => { const ok = await X.mineOre(bot, a.ore, a.n || 5, say); say(ok ? `${a.ore} mil gaya.` : `${a.ore} poora nahi mila.`) }, true); break
      case 'pvp': brain.enqueue('pvp ' + a.name, () => P.duel(bot, a.name, say), true); break
      case 'bring': brain.enqueue('bring ' + a.item, async () => {
        const n = a.n || 8
        if (a.ore) { await X.mineOre(bot, a.ore, n, say) }
        else { const it = findItem(a.item); if (!it) return say('Ye item mujhe nahi pata.'); const t = it.count(bot) + n; await S.mineUntil(bot, it.blocks, () => it.count(bot), t, { maxMs: 240000 }) }
        const name = a.ore ? ORES[a.ore].item : (a.item === 'logs' ? 'logs' : (findItem(a.item) || {}).label === 'cobblestone' ? 'cobblestone' : a.item)
        const ok = await X.giveTo(bot, username, name, n); say(ok ? 'Ye lo!' : 'Tumhe de nahi paaya.')
      }, true); say('Le aa raha hoon.'); break
      case 'build': brain.enqueue('build ' + (a.kind || a.name || 'schem'), async () => { await B.buildAny(bot, { ...a, who: bot.players[username] }, say) }, true); break
      case 'design': brain.enqueue('design', async () => { await B.buildAny(bot, { description: a.description, who: bot.players[username] }, say) }, true); break
      case 'chat': break
      default: say('Samajh nahi aaya. "help" likho.')
    }
    if (cmd.reply && cmd.action !== 'chat') log('LLM reply', cmd.reply)
    if (cmd.action === 'chat' && cmd.reply) say(cmd.reply)
  }

  let lastMsg = { k: '', t: 0 }
  async function onMessage(username, message) {
    if (username === bot.username) return
    const k = username + '|' + message.replace(/^!+/, '')
    if (k === lastMsg.k && Date.now() - lastMsg.t < 1500) return // kuch servers chat do baar bhejte hain
    lastMsg = { k, t: Date.now() }
    if (cfg.owners.length && !cfg.owners.includes(username)) return
    const addressed = cfg.owners.includes(username) || /^!/.test(message) || new RegExp(bot.username.replace(/_/g, '[_ ]?'), 'i').test(message) || /\bbot\b/i.test(message)
    if (!addressed) return
    const text = message.replace(/^!/, '').replace(new RegExp(bot.username.replace(/_/g, '[_ ]?'), 'ig'), '').trim()
    log('CHAT', username, text)
    let cmd = parseRules(text)
    if (!cmd) {
      cmd = await llm.understand(text, `Bot is at ${bot.entity.position.floored()}, health ${Math.round(bot.health)}.`)
      if (!cmd) { say('Samajh nahi aaya. "help" likho.'); return }
    }
    await execute(cmd, username).catch(e => { log('cmd error', e); say('Kuch gadbad ho gayi.') })
  }
  return { say, onMessage }
}

module.exports = { makeChat, parseRules }
