// Public surface of the code-editor toolkit: tree-sitter backed edits of .fluid.js source.
// Every consumer imports from here; the modules behind it are grouped by concern.

export { getJavaScriptParser, loadedJavaScriptParser, type TSNode, type TSTree } from './parser.ts';
export { CallSites } from './call-sites.ts';
export { isExpressionText } from './expression-text.ts';
export {
  RenderedProperties,
  type PropertySourceCall,
  type PropertySourceKind,
  type RenderedInstanceProperties,
  type RenderedPartProperties,
  type RenderedPropertySources,
  type RenderedPropertyValue,
} from './rendered-properties.ts';
export { LexicalBindings, type Binding, type BindingKind, type ValueKind } from './lexical-bindings.ts';
export {
  applySpliceEdits,
  indentOf,
  isBlankRow,
  joinLines,
  quoteForSingleQuotes,
  spliceCode,
  splitLines,
  type CodeEditResult,
  type SpliceEdit,
} from './lines.ts';
export {
  chainBaseCall,
  chainRootCallee,
  collectBoundNames,
  enclosingStatementOf,
  findEditableCallAt,
  getArgumentsNode,
  stringLiteralValue,
  walkTree,
} from './nodes.ts';
export { addGuide, getPointExpression, insertPoint, removeGuide, removePoint } from './points.ts';
export {
  addBreakpoint,
  BreakpointMarker,
  breakpointRemovalEdit,
  breakpointSiteOf,
  clearBreakpoints,
  findActiveBreakpointStatement,
  findAllBreakpointStatements,
  isBreakpointStatement,
  listBreakpoints,
  removeBreakpoint,
  toggleBreakpoint,
  type BreakpointEditResult,
  type BreakpointSite,
} from './breakpoints.ts';
export {
  clearDocumentUnit,
  findTopLevelUnitStatement,
  isUnitStatement,
  readUnitStatement,
  setDocumentUnit,
  unitStatementLiteral,
  type SetUnitResult,
  type UnitStatement,
} from './units.ts';
export { ensureSymbolImport, importLocalName, namedImportBindings, removeSymbolImport, type NamedImportBinding } from './imports.ts';
export {
  findSketchBody,
  insertGeometryCall,
  insertLoadCall,
  loadsModel,
  isDerivedOpStatement,
  isRegionDeclarationStatement,
  isRegionCornerArgument,
  isSolvedConstraintStatement,
  isSolvedSketchCall,
  removeStatement,
  removeStatementNode,
  setFeatureName,
  statementRemovalEdit,
  setPartMaterial,
  setPartAppearance,
  setPartStringChain,
  type PartStringChain,
  setSectionOptions,
  setSketchClosed,
  insertSketchImage,
  setSketchImage,
  type SketchImageEdit,
} from './statements.ts';
export {
  updateSketchPositions,
  type SketchPositionEdit,
  type SketchPositionPointEdit,
  type SketchPositionsResult,
} from './sketch-positions.ts';
export { getDimensionExpression, updateDimension, updateDimensionExpression } from './dimensions.ts';
export { declareTopLevelVariable, findTopLevelDeclarationAnchor } from './declarations.ts';
export {
  bareProperties,
  declarationImports,
  declareInPartBody,
  declareParamStatements,
  declareParamStatementsFor,
  findEnclosingPart,
  findPartAt,
  freeIdentifiers,
  isPartLevelInitializer,
  partBodyTopSlot,
  slotBelow,
  type BareProperty,
  type PartBody,
  type StatementSlot,
} from './parts.ts';
export {
  declareSketchVariable,
  extractVariablesInPart,
  extractVariablesInAssembly,
  extractVariablesInScope,
  insertGeometryCallWithVariable,
  updateDimensionExpressionWithVariable,
  type NewVariableDecl,
  type ParamValueSource,
  type ScopeGlobals,
  type VariableGlobalInfo,
  type VariableInfo,
  type VariableLiteral,
} from './variables.ts';
