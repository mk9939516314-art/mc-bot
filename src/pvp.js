// PvP: sirf tab jab owner bole (!pvp naam). Strafe + critical jumps + shield + healing.
const S = require('./skills')
const { sleep } = require('./util')
const log = require('./log')

async function duel(bot, name, say = () => {}, maxMs = 180000) {
  const get = () => bot.players[name] && bot.players[name].entity
  if (!get()) { say(`${name} mujhe dikh nahi raha.`); return false }
  const st = bot.__state
  let dead = false
  const onDead = e => { if (get() && e === get()) dead = true }
  bot.on('entityDead', onDead)
  const t0 = Date.now()
  st.fighting = true
  log('PVP start vs', name)
  try {
    await S.equipWeapon(bot)
    const shield = bot.inventory.items().find(i => i.name === 'shield')
    if (shield) { try { await bot.equip(shield, 'off-hand') } catch (_) {} }
    bot.pvp.attack(get())
    let strafe = 1, lastStrafe = 0, lastJump = 0
    while (Date.now() - t0 < maxMs && !dead) {
      S.checkCancel(bot)
      const e = get(); if (!e) break
      const d = e.position.distanceTo(bot.entity.position)
      if (d < 4.5 && Date.now() - lastStrafe > 650) {
        bot.setControlState('left', strafe > 0); bot.setControlState('right', strafe < 0); strafe *= -1; lastStrafe = Date.now()
      }
      if (d < 3.2 && bot.entity.onGround && Date.now() - lastJump > 900) { // critical hit
        bot.setControlState('jump', true); setTimeout(() => bot.setControlState('jump', false), 120); lastJump = Date.now()
      }
      if (bot.health < 9 && !bot.__eating) {
        const gap = bot.inventory.items().find(i => /golden_apple/.test(i.name))
        if (gap) { bot.__eating = true; try { await bot.equip(gap, 'hand'); await bot.consume() } catch (_) {} bot.__eating = false; await S.equipWeapon(bot); bot.pvp.attack(get() || e) }
        else if (S.foodCount(bot) > 0 && bot.food < 18) S.eat(bot).then(() => S.equipWeapon(bot))
      }
      await sleep(60)
    }
    say(dead ? `${name} ko hara diya.` : 'PvP khatam.')
    return true
  } finally {
    bot.removeListener('entityDead', onDead)
    bot.pvp.stop()
    for (const c of ['left', 'right', 'jump', 'forward', 'sprint']) bot.setControlState(c, false)
    st.fighting = false
    log('PVP end')
  }
}
module.exports = { duel }
