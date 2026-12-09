// fluidcad/sheet-metal — the sheet metal tools: parts made of one sheet of
// constant thickness, folded along straight bends. Their names (`tab`,
// `flange`, `bend`, `hem`) are common words, so they are kept out of
// fluidcad/core.

export { default as sheetMetal } from './sheet-metal.js';
export { default as tab } from './tab.js';
export type { ISheetMetalRules, ITab } from '../interfaces.js';
