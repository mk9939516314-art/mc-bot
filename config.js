// Sab settings yaha hain. Env variable se bhi badal sakte ho (MC_HOST, MC_PORT, ...)
module.exports = {
  host: process.env.MC_HOST || 'LendiSMP-gCV4.aternos.me',
  port: parseInt(process.env.MC_PORT || '42829', 10),
  username: process.env.MC_USER || 'Builder_Bot',
  auth: 'offline',                       // server online-mode=false hai
  version: process.env.MC_VERSION || '1.21.11', // ViaVersion ke saath purana version chalta hai; server jaisa ho waisa badlo
  owners: (process.env.MC_OWNERS || '').split(',').map(s => s.trim()).filter(Boolean), // khali = sab commands de sakte hain
  autonomous: process.env.MC_AUTO !== '0', // true = khud survival khelta rahe
  chatReplies: true,
  reconnectBaseMs: 5000,
  reconnectMaxMs: 60000,
}
