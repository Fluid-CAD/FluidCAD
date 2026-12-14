// Rendering a create spec into its feature statement.

import { renderBooleanStatement } from '../features/boolean.ts';
import { renderColorStatement } from '../features/color.ts';
import { renderChamferValueArgs } from '../features/chamfer.ts';
import { renderConnectorAnchorSuffix, renderConnectorChain } from '../features/connector.ts';
import { renderCopyAxisExpr, renderCopyCenterExpr, renderCopyStatement } from '../features/copy.ts';
import { extrudeCallee, renderCreatedExtrude } from '../features/extrude.ts';
import { renderHelixSourceExpr, renderHelixStatement } from '../features/helix.ts';
import { renderIntersectionCurveStatement } from '../features/intersection-curve.ts';
import { renderCreatedLoft } from '../features/loft.ts';
import { renderMirrorAxisExpr, renderMirrorStatement } from '../features/mirror.ts';
import { renderOffsetStatement } from '../features/offset.ts';
import { renderPlaneBaseExprs, renderPlaneStatement } from '../features/plane.ts';
import { renderProjectedCurveStatement } from '../features/projected-curve.ts';
import { renderOffsetCurveStatement } from '../features/offset-curve.ts';
import { renderOffsetSurfaceStatement } from '../features/offset-surface.ts';
import { renderBridgeStatement } from '../features/bridge.ts';
import { renderFillStatement } from '../features/fill.ts';
import { DELETE_FACE_CALLEE, renderDeleteFaceStatement } from '../features/delete-face.ts';
import { COMPOSITE_CURVE_FEATURE, renderCompositeCurveStatement } from '../features/composite-curve.ts';
import { projectionCallee } from '../features/projection.ts';
import { renderRepeatAxisExpr, renderRepeatPlaneExpr, renderRepeatStatement } from '../features/repeat.ts';
import { renderCreatedRevolve } from '../features/revolve.ts';
import { renderRibStatement } from '../features/rib.ts';
import { renderHolePlacementExprs, renderHoleStatement } from '../features/hole.ts';
import { renderRotateStatement } from '../features/rotate.ts';
import { renderTranslateStatement } from '../features/translate.ts';
import { renderSectionPlaneExpr, renderSectionStatement } from '../features/section.ts';
import { renderSplitCutExpr, renderSplitStatement, renderSplitTargetExprs } from '../features/split.ts';
import { renderShellJoinChain } from '../features/shell.ts';
import { renderCreatedSweep } from '../features/sweep.ts';
import { renderTextStatement } from '../features/text.ts';
import { renderThickenStatement } from '../features/thicken.ts';
import { renderCreatedTab } from '../features/tab.ts';
import { renderCreatedFlange } from '../features/flange.ts';
import { CONTOUR_FLANGE_CALLEE, renderCreatedContourFlange } from '../features/contour-flange.ts';
import { LOFTED_FLANGE_CALLEE, renderCreatedLoftedFlange } from '../features/lofted-flange.ts';
import { renderBendStatement } from '../features/bend.ts';
import { renderJogStatement } from '../features/jog.ts';
import { renderCreatedHem } from '../features/hem.ts';
import { renderCreatedCutout } from '../features/cutout.ts';
import { renderCreatedRebend, renderCreatedUnbend } from '../features/unbend.ts';
import { FLAT_PATTERN_CALLEE, renderFlatPatternStatement } from '../features/flat-pattern.ts';
import { renderSheetMetalRulesStatement, SHEET_METAL_RULES_CALLEE } from '../features/sheet-metal-rules.ts';
import { renderWrapStatement } from '../features/wrap.ts';
import { partToolCallee } from '../parse/parsed-statement.ts';
import type { ProducerBinding } from '../producers/bindings.ts';
import { renderSelectorArgs, renderSelectorPartExpr } from './selectors.ts';
import type { ApplyFeatureEditSpec } from '../spec.ts';
import { formatValue } from '../value-expr.ts';

/** The function the rendered statement calls — extrude's remove op is `cut()`, a part-scope tool's the callee it shares (`offset`), the delete face's `deleteFace()`. */
export function statementCallee(spec: ApplyFeatureEditSpec): string {
  if (spec.feature === 'extrude') {
    return extrudeCallee(spec.extrude!);
  }
  if (spec.feature === 'boolean') {
    return spec.boolean!.kind;
  }
  if (spec.feature === 'project') {
    return projectionCallee(spec);
  }
  if (spec.feature === 'delete-face') {
    return DELETE_FACE_CALLEE;
  }
  if (spec.feature === 'sheet-metal-rules') {
    return SHEET_METAL_RULES_CALLEE;
  }
  if (spec.feature === 'contour-flange') {
    return CONTOUR_FLANGE_CALLEE;
  }
  if (spec.feature === 'lofted-flange') {
    return LOFTED_FLANGE_CALLEE;
  }
  if (spec.feature === 'flat-pattern') {
    return FLAT_PATTERN_CALLEE;
  }
  return partToolCallee(spec.feature) ?? spec.feature;
}

/**
 * Render the feature statement. Most features are
 * `<feature>(<value>, <selectors>)`; `sketch` instead wraps the selector with
 * an empty callback body — a blank line for the user's first sketch entity,
 * with the closing brace at the statement's own indent; `extrude` renders
 * from its options — `extrude(25)` / `cut()` (through-all) / a bound profile
 * variable as the trailing argument — plus `.thin(…)` and `.new()` chains.
 */
export function buildStatement(
  spec: ApplyFeatureEditSpec,
  bindings: ProducerBinding[],
  indent: string,
  foreignArgs: string[] = [],
): string {
  /** The bound variable names of a create spec's `.scope(…)` producers. */
  const scopeVarNames = (scope: number[] | undefined): string[] =>
    (scope ?? []).map(p => bindings[p].varName!);
  if (spec.feature === 'extrude') {
    const ext = spec.extrude!;
    return renderCreatedExtrude(ext, spec.parts, i => bindings[i].varName, scopeVarNames(ext.scope));
  }
  if (spec.feature === 'rib') {
    const rb = spec.rib!;
    const spineVar = rb.spine === 'bound' ? bindings[0].varName : null;
    return renderRibStatement(rb, spineVar, scopeVarNames(rb.scope));
  }
  if (spec.feature === 'hole') {
    const ho = spec.hole!;
    const placements = renderHolePlacementExprs(ho.placements, spec.parts, i => bindings[i]?.varName ?? null);
    if ('error' in placements) {
      // The create arm validated the placements; an unstaged one here is a programming error.
      throw new Error(placements.error);
    }
    return renderHoleStatement(ho, placements.exprs, scopeVarNames(ho.scope), ho.fasten ?? null);
  }
  if (spec.feature === 'sweep') {
    const sw = spec.sweep!;
    return renderCreatedSweep(sw, spec.parts, i => bindings[i].varName, scopeVarNames(sw.scope));
  }
  if (spec.feature === 'wrap') {
    const wr = spec.wrap!;
    const part = spec.parts[0];
    const faceExpr = renderSelectorPartExpr(part, part.producer === null ? null : bindings[part.producer].varName, i => bindings[i].varName);
    return renderWrapStatement(wr, bindings[wr.sketch.producer].varName ?? 's', faceExpr);
  }
  if (spec.feature === 'revolve') {
    const rev = spec.revolve!;
    return renderCreatedRevolve(rev, spec.parts, i => bindings[i].varName, scopeVarNames(rev.scope));
  }
  if (spec.feature === 'helix') {
    const hx = spec.helix!;
    const sourceExpr = renderHelixSourceExpr(hx.source, spec.parts, i => bindings[i].varName);
    return renderHelixStatement(hx, sourceExpr);
  }
  if (spec.feature === 'intersection-curve') {
    return renderIntersectionCurveStatement(spec.intersectionCurve!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'projected-curve') {
    return renderProjectedCurveStatement(spec.projectedCurve!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'offset-curve') {
    return renderOffsetCurveStatement(spec.offsetCurve!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'offset-surface') {
    return renderOffsetSurfaceStatement(spec.offsetSurface!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'fill') {
    return renderFillStatement(spec.fill!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'delete-face') {
    return renderDeleteFaceStatement(spec.deleteFace!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'bridge') {
    return renderBridgeStatement(spec.bridge!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'sheet-metal-rules') {
    return renderSheetMetalRulesStatement(spec.sheetMetalRules!);
  }
  if (spec.feature === 'tab') {
    const tab = spec.tab!;
    return renderCreatedTab(tab, i => bindings[i].varName, scopeVarNames(tab.scope));
  }
  if (spec.feature === 'flange') {
    return renderCreatedFlange(spec.flange!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'contour-flange') {
    return renderCreatedContourFlange(spec.contourFlange!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'lofted-flange') {
    return renderCreatedLoftedFlange(spec.loftedFlange!, i => bindings[i].varName);
  }
  if (spec.feature === 'bend') {
    return renderBendStatement(spec.bend!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'jog') {
    return renderJogStatement(spec.jog!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'hem') {
    return renderCreatedHem(spec.hem!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'cutout') {
    const cutout = spec.cutout!;
    return renderCreatedCutout(cutout, i => bindings[i].varName, scopeVarNames(cutout.scope));
  }
  if (spec.feature === 'unbend') {
    return renderCreatedUnbend(spec.unbend!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'rebend') {
    return renderCreatedRebend(spec.rebend!, i => bindings[i].varName);
  }
  if (spec.feature === 'flat-pattern') {
    return renderFlatPatternStatement(spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === COMPOSITE_CURVE_FEATURE) {
    return renderCompositeCurveStatement(spec.compositeCurve!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'thicken') {
    return renderThickenStatement(spec.thicken!, spec.parts, i => bindings[i].varName);
  }
  if (spec.feature === 'repeat') {
    const rp = spec.repeat!;
    const varFor = (i: number): string | null => bindings[i].varName;
    const inputExprs = rp.kind === 'mirror'
      ? [renderRepeatPlaneExpr(rp.plane!, spec.parts, varFor)]
      : rp.kind === 'linear'
        ? rp.directions!.map(d => renderRepeatAxisExpr(d.axis, spec.parts, varFor))
        : [renderRepeatAxisExpr(rp.axis!, spec.parts, varFor)];
    return renderRepeatStatement(rp, inputExprs, rp.targets.map(t => bindings[t.producer].varName!));
  }
  if (spec.feature === 'copy') {
    const cp = spec.copy!;
    const varFor = (i: number): string | null => bindings[i].varName;
    // The follow form's one input is the repeat it follows, by its variable.
    const inputExprs = cp.kind === 'pattern'
      ? [bindings[cp.pattern!.producer].varName!]
      : cp.kind === 'linear'
        ? cp.directions!.map(d => renderCopyAxisExpr(d.axis, spec.parts, varFor))
        : [cp.center ? renderCopyCenterExpr(cp.center) : renderCopyAxisExpr(cp.axis!, spec.parts, varFor)];
    return renderCopyStatement(cp, inputExprs, cp.targets.map(t => bindings[t.producer].varName!));
  }
  if (spec.feature === 'mirror') {
    const mo = spec.mirror!;
    const varFor = (i: number): string | null => bindings[i].varName;
    const inputExpr = mo.axis
      ? renderMirrorAxisExpr(mo.axis, spec.parts, varFor)
      : renderRepeatPlaneExpr(mo.plane!, spec.parts, varFor);
    return renderMirrorStatement(mo, inputExpr, mo.targets.map(t => bindings[t.producer].varName!));
  }
  if (spec.feature === 'section') {
    const so = spec.section!;
    return renderSectionStatement(so, renderSectionPlaneExpr(so, spec.parts, i => bindings[i].varName));
  }
  if (spec.feature === 'split') {
    const so = spec.split!;
    const varFor = (i: number): string | null => bindings[i].varName;
    return renderSplitStatement(so, renderSplitCutExpr(so, spec.parts, varFor),
      renderSplitTargetExprs(so.targets, spec.parts, varFor));
  }
  if (spec.feature === 'rotate') {
    const ro = spec.rotate!;
    const axisExpr = renderRepeatAxisExpr(ro.axis, spec.parts, i => bindings[i].varName);
    return renderRotateStatement(ro, axisExpr, ro.targets.map(t => bindings[t.producer].varName!));
  }
  if (spec.feature === 'translate') {
    const to = spec.translate!;
    return renderTranslateStatement(to, to.targets.map(t => bindings[t.producer].varName!));
  }
  if (spec.feature === 'boolean') {
    const bo = spec.boolean!;
    return renderBooleanStatement(bo.kind, bo.targets.map(t => bindings[t.producer].varName!));
  }
  if (spec.feature === 'color') {
    // Whole objects by their bound variables (the Solid tab), else the
    // picked faces' selectors or the expression row's text (the Face tab).
    const co = spec.color!;
    const args = co.targets.length > 0
      ? co.targets.map(t => bindings[t.producer].varName!).join(', ')
      : renderSelectorArgs(spec, bindings, foreignArgs);
    return renderColorStatement(co.value, args);
  }
  if (spec.feature === 'loft') {
    const lo = spec.loft!;
    const rendered = renderCreatedLoft(lo, spec.parts, i => bindings[i]?.varName ?? null, scopeVarNames(lo.scope));
    if ('error' in rendered) {
      throw new Error(rendered.error);
    }
    return rendered.statement;
  }
  if (spec.feature === 'plane') {
    const pl = spec.plane!;
    return renderPlaneStatement(
      pl, renderPlaneBaseExprs(pl, spec.parts, i => bindings[i].varName, foreignArgs),
    );
  }
  if (spec.feature === 'sketch' && spec.sketchOnPlane) {
    return `sketch(${bindings[0].varName}, () => {\n\n${indent}})`;
  }
  const args = renderSelectorArgs(spec, bindings, foreignArgs);
  if (spec.feature === 'sketch') {
    return `sketch(${args}, () => {\n\n${indent}})`;
  }
  if (spec.feature === 'connector') {
    // The name is a validated identifier, so the quoting is safe. A raw
    // override already carries the anchor suffix (the UI edits the suffixed
    // expression); the rendered-parts path appends it here.
    const co = spec.connector!;
    const anchor = spec.rawArgs?.trim() ? '' : renderConnectorAnchorSuffix(co.anchor);
    return `connector('${co.name}', ${args}${anchor})${renderConnectorChain(co)}`;
  }
  if (spec.feature === 'expose') {
    // The name is a validated identifier, so the quoting is safe.
    return `expose('${spec.expose!.name}', ${args})`;
  }
  if (spec.feature === 'chamfer') {
    return `chamfer(${renderChamferValueArgs(spec.value, spec.chamfer)}, ${args})`;
  }
  // Project carries no numeric parameter — the args ARE the statement
  // (`project(e.face('top')`), and `intersect(…)` is the same statement
  // under its sibling callee.
  if (spec.feature === 'project') {
    return `${projectionCallee(spec)}(${args})`;
  }
  if (spec.feature === 'offset') {
    return renderOffsetStatement(spec.value, args, spec.offset);
  }
  if (spec.feature === 'text') {
    return renderTextStatement(spec.text!, args);
  }
  const joinChain = spec.feature === 'shell' ? renderShellJoinChain(spec.shell?.joinType) : '';
  return `${spec.feature}(${formatValue(spec.value)}, ${args})${joinChain}`;
}
