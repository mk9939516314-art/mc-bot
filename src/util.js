const sleep = ms => new Promise(r => setTimeout(r, ms))
const withTimeout = (p, ms, label = 'timeout') => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error(label)), ms)
  p.then(v => { clearTimeout(t); res(v) }, e => { clearTimeout(t); rej(e) })
})
module.exports = { sleep, withTimeout }
