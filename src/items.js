// Shared item/ore tables
const S = require('./skills')
const ITEMS = [
  { re: /\b(wood|log|logs|lakdi|lakri|tree|ped)\b/, blocks: S.LOGS, count: bot => S.logCount(bot), label: 'logs' },
  { re: /\b(stone|cobble|cobblestone|patthar|pathar)\b/, blocks: ['stone', 'cobblestone'], count: bot => S.count(bot, 'cobblestone'), label: 'cobblestone' },
  { re: /\b(coal|koyla)\b/, blocks: ['coal_ore', 'deepslate_coal_ore'], count: bot => S.count(bot, 'coal'), label: 'coal' },
  { re: /\b(iron|loha)\b/, blocks: ['iron_ore', 'deepslate_iron_ore'], count: bot => S.count(bot, 'raw_iron') + S.count(bot, 'iron_ingot'), label: 'iron' },
  { re: /\b(diamond|heera)\b/, blocks: ['diamond_ore', 'deepslate_diamond_ore'], count: bot => S.count(bot, 'diamond'), label: 'diamond' },
  { re: /\b(sand|ret)\b/, blocks: ['sand'], count: bot => S.count(bot, 'sand'), label: 'sand' },
  { re: /\b(dirt|mitti)\b/, blocks: ['dirt', 'grass_block'], count: bot => S.count(bot, 'dirt'), label: 'dirt' },
]
// ore -> (blocks, drop item, best Y level, minimum pickaxe)
const ORES = {
  coal: { blocks: ['coal_ore', 'deepslate_coal_ore'], item: 'coal', y: 45, pick: /_pickaxe$/ },
  copper: { blocks: ['copper_ore', 'deepslate_copper_ore'], item: 'raw_copper', y: 40, pick: /^(stone|iron|diamond|netherite)_pickaxe$/ },
  iron: { blocks: ['iron_ore', 'deepslate_iron_ore'], item: 'raw_iron', y: 16, pick: /^(stone|iron|diamond|netherite)_pickaxe$/ },
  lapis: { blocks: ['lapis_ore', 'deepslate_lapis_ore'], item: 'lapis_lazuli', y: 0, pick: /^(stone|iron|diamond|netherite)_pickaxe$/ },
  gold: { blocks: ['gold_ore', 'deepslate_gold_ore'], item: 'raw_gold', y: -16, pick: /^(iron|diamond|netherite)_pickaxe$/ },
  redstone: { blocks: ['redstone_ore', 'deepslate_redstone_ore'], item: 'redstone', y: -58, pick: /^(iron|diamond|netherite)_pickaxe$/ },
  diamond: { blocks: ['diamond_ore', 'deepslate_diamond_ore'], item: 'diamond', y: -58, pick: /^(iron|diamond|netherite)_pickaxe$/ },
}
function findItem(text) { const t = String(text || '').toLowerCase(); return ITEMS.find(i => i.label === t || i.re.test(t)) }
module.exports = { ITEMS, ORES, findItem }
