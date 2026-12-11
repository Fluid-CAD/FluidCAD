// fluidcad/sheet-metal — the sheet metal tools: parts made of one sheet of
// constant thickness, folded along straight bends. Their names (`tab`,
// `flange`, `bend`, `hem`, `cutout`) are common words, so they are kept out of
// fluidcad/core.

export { default as sheetMetal } from './sheet-metal.js';
export { default as tab } from './tab.js';
export { default as flange } from './flange.js';
export { default as contourFlange } from './contour-flange.js';
export { default as flatPattern } from './flat-pattern.js';
export { default as bend } from './bend.js';
export { default as hem } from './hem.js';
export { default as cutout } from './cutout.js';
export type { ISheetMetalRules, ITab, IFlange, IContourFlange, IFlatPattern, IBend, IHem, ICutout } from '../interfaces.js';
