export {
  far, crossing, regionItemOf, regionCrossingOf, itemCovers, keyCovers, sameItem, sameKey, edgeSubKey, edgeIndexOfSubKey,
  RegionSideRef, RegionCornerRef, isRegionEdgeTarget,
} from "./region-ref.js";
export type { RegionItem, RegionEdgeKey, RegionCrossing, RegionTarget, RegionEdgeTarget } from "./region-ref.js";
export { RegionMeetings } from "./region-meetings.js";
export type { MeetingEdge } from "./region-meetings.js";
export { SketchRegionDeclaration } from "./region-declaration.js";
export { StatementLabels, statementCallee } from "./statement-label.js";
export { SketchRegionBuilder } from "./region-builder.js";
export type { SketchRegion } from "./region-builder.js";
export { resolveRegions, matchItems } from "./region-match.js";
export type { RegionRequest, RegionResolution, DeclaredRegion } from "./region-match.js";
export {
  itemRefOf, itemOfRef, edgeRefOf, edgeOfRef, crossingRefOf, crossingOfRef, statementsAt, writableItems, writableBoundary,
} from "./region-wire.js";
export type { RegionItemRef, RegionEdgeRef, RegionCrossingRef, RegionPick, WritableBoundary } from "./region-wire.js";
export {
  sourceRegions, enclosingSketchOf, sourceSketchOf, sourceLabels, sourceDeclarations,
  sourceRegionContext, resolveRegionPicks,
} from "./source-regions.js";
export type { SourceRegionContext } from "./source-regions.js";
