const fs = require('fs'), path = require('path')
const dir = path.join(__dirname, '..', 'logs'); fs.mkdirSync(dir, { recursive: true })
const file = path.join(dir, 'bot.log')
function log(...a) {
  const line = `[${new Date().toISOString()}] ${a.map(x => typeof x === 'string' ? x : (x && x.stack) || JSON.stringify(x)).join(' ')}`
  console.log(line)
  try {
    if (fs.existsSync(file) && fs.statSync(file).size > 2e6) fs.renameSync(file, file + '.old')
    fs.appendFileSync(file, line + '\n')
  } catch (_) {}
}
module.exports = log
