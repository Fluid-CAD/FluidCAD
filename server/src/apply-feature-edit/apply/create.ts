// The generic create path: validate, bind producers, render and land the statement.

import {
  chainRootCallee,
  declarationImports,
  declareParamStatements,
  declareParamStatementsFor,
  enclosingStatementOf,
  ensureSymbolImport,
  findEditableCallAt,
  findEnclosingPart,
  findPartAt,
  getJavaScriptParser,
  indentOf,
  removeStatementNode,
  spliceCode,
  splitLines,
} from '../../code-editor/index.ts';
import { SelectHoist } from '../../select-hoist.ts';
import { enclosingStatement, rowOfIndex } from '../ast/nodes.ts';
import { validChamferOptions } from '../features/chamfer.ts';
import { ColorValues } from '../features/color.ts';
import { extrudeCreateError } from '../features/extrude.ts';
import { CONNECTOR_NAME, validConnectorAnchor, validConnectorOffset, validConnectorRotate } from '../features/connector.ts';
import type { CopyAxisSpec } from '../features/copy.ts';
import { ConnectorAxisSpecs } from '../features/connector-axis.ts';
import { renderHelixSourceExpr, renderHelixStatement } from '../features/helix.ts';
import { intersectionCurveCreateError } from '../features/intersection-curve.ts';
import { projectedCurveCreateError } from '../features/projected-curve.ts';
import { offsetCurveCreateError } from '../features/offset-curve.ts';
import { offsetSurfaceCreateError } from '../features/offset-surface.ts';
import { bridgeCreateError } from '../features/bridge.ts';
import {
  renderSheetMetalRulesStatement,
  sheetMetalRulesError,
  SHEET_METAL_RULES_CALLEE,
  StatedRules,
  type SheetMetalRulesOptions,
} from '../features/sheet-metal-rules.ts';
import { tabCreateError } from '../features/tab.ts';
import { flangeCreateError } from '../features/flange.ts';
import { contourFlangeCreateError } from '../features/contour-flange.ts';
import { loftedFlangeCreateError } from '../features/lofted-flange.ts';
import { bendCreateError } from '../features/bend.ts';
import { jogCreateError } from '../features/jog.ts';
import { hemCreateError } from '../features/hem.ts';
import { cutoutCreateError } from '../features/cutout.ts';
import { UNBEND_CALLEE, rebendCreateError, renderCreatedUnbend, unbendCreateError } from '../features/unbend.ts';
import { FLAT_PATTERN_CALLEE, flatPatternCreateError } from '../features/flat-pattern.ts';
import { relocateCallLines } from '../call-site-relocation.ts';
import { fillCreateError } from '../features/fill.ts';
import { deleteFaceCreateError } from '../features/delete-face.ts';
import { COMPOSITE_CURVE_FEATURE, compositeCurveCreateError } from '../features/composite-curve.ts';
import { thickenCreateError } from '../features/thicken.ts';
import { loftCreateError } from '../features/loft.ts';
import { revolveCreateError } from '../features/revolve.ts';
import { sweepCreateError } from '../features/sweep.ts';
import type { MirrorAxisSpec } from '../features/mirror.ts';
import { isLocalAxes, renderPlaneBaseExprs, renderPlaneStatement, validPlaneRotationAxes } from '../features/plane.ts';
import { renderSectionPlaneExpr, renderSectionStatement, validSectionOptions } from '../features/section.ts';
import { renderSplitCutExpr, renderSplitStatement, validSplitCut, validSplitOptions, validSplitTargets } from '../features/split.ts';
import { PROJECTION_OPS } from '../features/projection.ts';
import type { RepeatAxisSpec, RepeatPlaneSpec } from '../features/repeat.ts';
import { textLiteralBlank, validTextStatementOptions } from '../features/text.ts';
import { validTranslation } from '../features/translate.ts';
import { validHoleFasten, validHoleOptions, validHolePlacementSlot } from '../features/hole.ts';
import { CustomFeatureImport, CustomFeatureStatement } from '../features/custom.ts';
import { appendTopLevelStatement, declarationsBefore, resolveInsertion } from '../insertion.ts';
import { FeatureNames } from '../../feature-names.ts';
import { allocateNames, resolveProducerBindings } from '../producers/bindings.ts';
import type { FeatureCallees } from '../producers/callees.ts';
import {
  isAxisProducer,
  isConnectorProducer,
  isCopyTargetProducer,
  isFeatureProducer,
  isPlaneProducer,
  isScopeTargetProducer,
  isSketchProducer,
  isWireProducer,
} from '../producers/predicates.ts';
import { importsForRawArgs, moduleForImport } from '../render/selectors.ts';
import { buildStatement, statementCallee } from '../render/statement.ts';
import { renderNewVariableDecls } from '../render/variable-decls.ts';
import type { ApplyFeatureEditResult, ApplyFeatureEditSpec } from '../spec.ts';
import { validCountValue, validValueExpr } from '../value-expr.ts';
import { ValueSlots } from '../value-slots.ts';

/**
 * The generic create path: validate the spec's shape for its feature, bind
 * the producers, render the statement and land it at its insertion point.
 * `extras.foreignArgs` are the pre-rendered `<ident>.features.<name>`
 * cross-part references, resolved before it gets here: a projection appends
 * them after its selector parts ({@link applyProjectForeign}), a plane's
 * `foreign` bases render them by index ({@link applyPlaneForeign}).
 * `extras.callees` are the custom features the file imports, which bind as
 * producers like the built-ins (see {@link FeatureCallees}).
 */
export async function applyCreateEdit(
  code: string,
  spec: ApplyFeatureEditSpec,
  extras: { foreignArgs?: string[]; callees?: FeatureCallees } = {},
): Promise<ApplyFeatureEditResult> {
  // A custom feature's builder is imported from its own module, under the
  // name the file already reads it by or a free one.
  let customImport: CustomFeatureImport | null = null;
  if (spec.feature === 'extrude') {
    const refusal = extrudeCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'rib') {
    // The spine sketch (implicit consumption or a bound variable) is always
    // producers[0]; the scope targets are bound feature producers following
    // it. A rib carries no selector parts.
    const rb = spec.rib;
    const valid = rb !== undefined && spec.producers.length >= 1
      && spec.producers[0].featureType === 'sketch'
      && validValueExpr(rb.thickness, { nonzero: true })
      && (rb.draft === null || validValueExpr(rb.draft, { nonzero: true }))
      && spec.parts.length === 0
      && rb.scope.every(p => isScopeTargetProducer(spec, p));
    if (!valid) {
      return { newCode: code, error: 'malformed rib edit spec' };
    }
  } else if (spec.feature === 'hole') {
    // Placements render from the list: a connector producer (with the slot
    // of one of its copies), an anchored selector part (its producers ride
    // the list) or an expression the staging pass authored; the scope
    // targets are bound feature producers. A sketch export or a new
    // connector still in the list was never staged.
    const ho = spec.hole;
    const valid = ho !== undefined && validHoleOptions(ho)
      && Array.isArray(ho.placements) && ho.placements.length >= 1
      && ho.placements.every(placement =>
        (placement.kind === 'connector' && isConnectorProducer(spec, placement.producer)
          && validHolePlacementSlot(placement.slot))
        || (placement.kind === 'part' && Number.isInteger(placement.part) && placement.part >= 0
          && placement.part < spec.parts.length && typeof placement.suffix === 'string')
        || (placement.kind === 'expression' && typeof placement.expression === 'string' && placement.expression.trim() !== ''))
      && Array.isArray(ho.scope) && ho.scope.every(p => isScopeTargetProducer(spec, p))
      && validHoleFasten(ho.fasten, ho);
    if (!valid) {
      return { newCode: code, error: 'malformed hole edit spec' };
    }
  } else if (spec.feature === 'sweep') {
    const refusal = sweepCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'wrap') {
    // The sketch is always a bound producer (wrap never consumes the active
    // sketch implicitly); the single selector part is the target face, whose
    // own producers ride the list alongside the sketch.
    const wr = spec.wrap;
    const valid = wr !== undefined
      && validValueExpr(wr.thickness, { positive: true })
      && spec.parts.length === 1
      && isSketchProducer(spec, wr.sketch?.producer);
    if (!valid) {
      return { newCode: code, error: 'malformed wrap edit spec' };
    }
  } else if (spec.feature === 'revolve') {
    const refusal = revolveCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'helix') {
    // A helix consumes no sketch: the source is a standard axis (no producer),
    // an axis statement (one bound producer), or a picked edge/face (exactly
    // one selector part, whose own producers ride the list).
    const hx = spec.helix;
    const valid = hx !== undefined
      && (hx.source.kind === 'edge' || hx.source.kind === 'face'
        ? spec.parts.length === 1
        : spec.parts.length === 0
          && (hx.source.kind === 'standard'
            ? spec.producers.length === 0
            : hx.source.kind === 'connector'
              ? ConnectorAxisSpecs.valid(spec, hx.source)
              : isAxisProducer(spec, hx.source.producer)));
    if (!valid) {
      return { newCode: code, error: 'malformed helix edit spec' };
    }
    // A standard axis references no existing statement — the helix appends at
    // top level like the pick-less sketch/plane.
    if (spec.producers.length === 0 && spec.parts.length === 0) {
      return appendTopLevelStatement(
        code,
        () => renderHelixStatement(hx, renderHelixSourceExpr(hx.source, spec.parts, () => null)),
        'helix',
        spec.newVariables,
        spec.activePart,
      );
    }
  } else if (spec.feature === 'intersection-curve') {
    // Both arguments hold picks: bound surface producers, or face selector
    // parts whose own producers ride the list — each part one pick's.
    const refusal = intersectionCurveCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'projected-curve') {
    // The source holds curve picks and the target surface picks, a picked
    // edge or face direction renders its own selector part, and a direction
    // with mode 'normal' is refused as the engine refuses it.
    const refusal = projectedCurveCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'offset-curve') {
    // The edges hold curve picks and `{ on }` surface picks, each a bound
    // producer or a selector part; a literal zero distance is refused as
    // the engine refuses it.
    const refusal = offsetCurveCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'offset-surface') {
    // The faces hold surface picks, each a bound producer or a face
    // selector part; any distance is written, zero a copy.
    const refusal = offsetSurfaceCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'delete-face') {
    // The faces hold surface picks, each a face selector part or a bound
    // statement naming faces; the mode is one of the three.
    const refusal = deleteFaceCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'fill') {
    // The boundary holds curve picks, the adjacent faces surface picks and
    // the guides curve picks or points, a sketch point staged; the two
    // chained rows may be empty.
    const refusal = fillCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'sheet-metal-rules') {
    // The rules reference no existing code: no producers, no selector
    // parts. The statement lands where the spec's position says.
    const rules = spec.sheetMetalRules;
    const refusal = sheetMetalRulesError(rules);
    if (refusal || spec.producers.length > 0 || spec.parts.length > 0) {
      return { newCode: code, error: `malformed sheet metal rules edit spec${refusal ? `: ${refusal}` : ''}` };
    }
    return writeRulesStatement(code, rules!, spec.activePart, spec.position, spec.newVariables);
  } else if (spec.feature === 'tab') {
    const refusal = tabCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'flange') {
    // The edge is one selector part, the target an origin plane, a bound
    // plane statement or a selector part of its own; a literal the engine
    // refuses is refused as it refuses it.
    const refusal = flangeCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'contour-flange') {
    // The profile a bound sketch, the edges selector parts — none for one
    // that starts a part, which alone may state the rules with it.
    const refusal = contourFlangeCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'lofted-flange') {
    // The two profiles bound sketches, two different ones; no selector
    // parts. It may state the rules with it, as a tab does.
    const refusal = loftedFlangeCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'hem') {
    // The edges selector parts, as a flange's; a roll without a length,
    // every other type with one; a literal the engine refuses is refused as
    // it refuses it.
    const refusal = hemCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'cutout') {
    // The profile a bound sketch, the scope bound solid statements after
    // it; a cut-out has no selector parts.
    const refusal = cutoutCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'unbend') {
    // The bends' faces selector parts — none for every bend of the part —
    // and the fixed face one more, or none.
    const refusal = unbendCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
    // Every bend, no face picked: the statement reads no existing one and
    // appends like a pick-less sketch, in the file's semicolon style.
    if (spec.producers.length === 0 && spec.parts.length === 0) {
      return appendTopLevelStatement(
        code,
        () => renderCreatedUnbend(spec.unbend!, spec.parts, () => null),
        UNBEND_CALLEE,
        spec.newVariables,
        spec.activePart,
      );
    }
  } else if (spec.feature === 'rebend') {
    // The unbend it folds back, one bound producer; no selector parts.
    const refusal = rebendCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'bend') {
    // The lines hold curve picks — a sketch line staged into its export —
    // each a bound producer or an edge selector part; a literal the engine
    // refuses is refused as it refuses it.
    const refusal = bendCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'jog') {
    // The line one curve pick — a sketch line staged into its export — a
    // bound producer or an edge selector part; a literal the engine refuses
    // is refused as it refuses it.
    const refusal = jogCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'flat-pattern') {
    // One face, a selector part. A statement it replaces goes first, in the
    // same edit; the create then runs on the code without it.
    const refusal = flatPatternCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
    if (spec.flatPattern!.replace) {
      return replaceFlatPattern(code, spec, extras);
    }
  } else if (spec.feature === 'bridge') {
    // Each end an edge's selector part or a bound curve with its start or
    // end, or a staged sketch point; a literal zero or negative magnitude
    // at an end that writes one is refused as the engine refuses it.
    const refusal = bridgeCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === COMPOSITE_CURVE_FEATURE) {
    // The pieces hold curve picks, each a bound producer or an edge
    // selector part of its own; none, or a face among them, is refused.
    const refusal = compositeCurveCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'thicken') {
    // The surfaces hold surface picks, each a bound producer or a face
    // selector part, the scope bound solid producers; a literal zero
    // thickness is refused as the engine refuses it.
    const refusal = thickenCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'chamfer') {
    if (!validChamferOptions(spec.chamfer)) {
      return { newCode: code, error: 'malformed chamfer edit spec' };
    }
  } else if (spec.feature === 'loft') {
    // Profiles one argument each — a solid's sketches and faces, a
    // surface's curves, entities and edges too — guides, the scope, the
    // conditions and a connection row per profile.
    const refusal = loftCreateError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
  } else if (spec.feature === 'plane') {
    const pl = spec.plane;
    const selectorParts = pl?.bases
      ?.filter((b): b is { kind: 'selector'; part: number } => b?.kind === 'selector')
      .map(b => b.part) ?? [];
    // The references a cross-part base renders were resolved by the foreign
    // rail, one expression per reference.
    const foreignRefs = pl?.foreign ?? [];
    const foreignBases = pl?.bases
      ?.filter((b): b is { kind: 'foreign'; ref: number } => b?.kind === 'foreign')
      .map(b => b.ref) ?? [];
    const valid = pl !== undefined
      && Array.isArray(pl.bases)
      && (pl.type === 'mid' ? pl.bases.length === 2
        : (pl.type === 'offset' || pl.type === 'edge') && pl.bases.length === 1)
      && pl.bases.every(b =>
        b?.kind === 'standard' ? (b.plane === 'xy' || b.plane === 'xz' || b.plane === 'yz')
          : b?.kind === 'plane' ? isPlaneProducer(spec, b.producer)
            // A wire base (a helix's edge) belongs to the edge form only.
            : b?.kind === 'wire' ? (pl.type === 'edge' && isWireProducer(spec, b.producer))
              : b?.kind === 'foreign' ? Number.isInteger(b.ref) && b.ref >= 0 && b.ref < foreignRefs.length
                : b?.kind === 'selector' && Number.isInteger(b.part) && b.part >= 0 && b.part < spec.parts.length)
      // Every selector part belongs to exactly one base.
      && selectorParts.length === spec.parts.length
      && new Set(selectorParts).size === selectorParts.length
      // Every reference belongs to exactly one base, and was resolved.
      && Array.isArray(foreignRefs)
      && foreignBases.length === foreignRefs.length
      && new Set(foreignBases).size === foreignBases.length
      && (extras.foreignArgs?.length ?? 0) === foreignRefs.length
      && [pl.offset, pl.rotateX, pl.rotateY, pl.rotateZ]
        .every(v => v === null || validValueExpr(v))
      && validPlaneRotationAxes(pl.rotationAxes)
      // The edge form is an edge source (a picked edge — own or another
      // part's — or a helix) plus a normalized position — the second
      // argument slot is taken, so no offset/rotation can ride.
      && (pl.type !== 'edge' || (
        (pl.bases[0]?.kind === 'selector' || pl.bases[0]?.kind === 'wire' || pl.bases[0]?.kind === 'foreign')
        && pl.position !== null && pl.position !== undefined
        && validValueExpr(pl.position)
        && (typeof pl.position !== 'number' || (pl.position >= 0 && pl.position <= 1))
        && [pl.offset, pl.rotateX, pl.rotateY, pl.rotateZ].every(v => v === null)
        && isLocalAxes(pl.rotationAxes)));
    if (!valid) {
      return { newCode: code, error: 'malformed plane edit spec' };
    }
    // Standard-only bases involve no existing statement — the plane appends
    // at top level like the pick-less sketch. So do another part's bases:
    // the reference reads that part's exposure from wherever the plane is.
    if (spec.producers.length === 0 && spec.parts.length === 0) {
      return appendTopLevelStatement(
        code,
        () => renderPlaneStatement(pl, renderPlaneBaseExprs(pl, spec.parts, () => null, extras.foreignArgs)),
        'plane',
        spec.newVariables,
        spec.activePart,
      );
    }
  } else if (spec.feature === 'repeat') {
    // Every target is a bound feature producer; each picked axis edge or
    // mirror face references its own selector part, and every part must
    // belong to exactly one such input — the parts' producers ride the list
    // alongside the targets.
    const rp = spec.repeat;
    const targets = rp?.targets ?? [];
    const selectorParts: number[] = [];
    const validPart = (part: number): boolean => {
      if (!Number.isInteger(part) || part < 0 || part >= spec.parts.length) {
        return false;
      }
      selectorParts.push(part);
      return true;
    };
    const validAxis = (axis: RepeatAxisSpec | undefined): boolean =>
      axis !== undefined && (axis.kind === 'selector'
        ? validPart(axis.part)
        : axis.kind === 'standard'
          ? axis.axis === 'x' || axis.axis === 'y' || axis.axis === 'z'
          : axis.kind === 'connector'
            ? ConnectorAxisSpecs.valid(spec, axis)
          : axis.kind === 'axis' && isAxisProducer(spec, axis.producer));
    const validPlane = (plane: RepeatPlaneSpec | undefined): boolean =>
      plane !== undefined && (plane.kind === 'selector'
        ? validPart(plane.part)
        : plane.kind === 'standard'
          ? plane.plane === 'xy' || plane.plane === 'xz' || plane.plane === 'yz'
          : isPlaneProducer(spec, plane.producer));
    const validSweep = rp?.sweep !== undefined
      && (rp.sweep.mode === 'angle' || rp.sweep.mode === 'offset')
      && validValueExpr(rp.sweep.value, { nonzero: true });
    const validDirections = Array.isArray(rp?.directions) && rp!.directions!.length >= 1
      && rp!.directions!.every(d => validAxis(d?.axis)
        && validCountValue(d.count)
        && validValueExpr(d.value, { nonzero: true }));
    const valid = rp !== undefined
      && targets.length >= 1
      && targets.every(t => isFeatureProducer(spec, t.producer))
      && new Set(targets.map(t => t.producer)).size === targets.length
      && (rp.kind === 'linear'
        ? validDirections && (rp.spacingMode === 'offset' || rp.spacingMode === 'length')
          && (rp.centered === undefined || ValueSlots.validBoolean(rp.centered))
          && rp.axis === undefined && rp.plane === undefined
          && rp.count === undefined && rp.sweep === undefined && rp.angle === undefined
        : rp.kind === 'circular'
          ? validAxis(rp.axis) && rp.plane === undefined && rp.directions === undefined
            && validCountValue(rp.count) && validSweep
            && rp.spacingMode === undefined && rp.angle === undefined
          : rp.kind === 'mirror'
            ? validPlane(rp.plane) && rp.axis === undefined && rp.directions === undefined
              && rp.count === undefined && rp.spacingMode === undefined
              && rp.sweep === undefined && rp.angle === undefined
            : rp.kind === 'rotate'
              && validAxis(rp.axis) && rp.plane === undefined && rp.directions === undefined
              && validValueExpr(rp.angle, { nonzero: true })
              && rp.count === undefined && rp.spacingMode === undefined && rp.sweep === undefined)
      // Every selector part belongs to exactly one axis/plane input.
      && selectorParts.length === spec.parts.length
      && new Set(selectorParts).size === selectorParts.length;
    if (!valid) {
      return { newCode: code, error: 'malformed repeat edit spec' };
    }
  } else if (spec.feature === 'copy') {
    // Every target is a bound feature or connector producer; each picked
    // axis edge references its own selector part, and every part must
    // belong to exactly one axis — the parts' producers ride the list
    // alongside the targets. A connector axis is a bound connector producer.
    // The follow form names a bound repeat — a feature producer, never one
    // of its targets — copies bound connectors only, and states nothing else.
    const cp = spec.copy;
    const targets = cp?.targets ?? [];
    const selectorParts: number[] = [];
    const validPart = (part: number): boolean => {
      if (!Number.isInteger(part) || part < 0 || part >= spec.parts.length) {
        return false;
      }
      selectorParts.push(part);
      return true;
    };
    const validAxis = (axis: CopyAxisSpec | undefined): boolean =>
      axis !== undefined && (axis.kind === 'selector'
        ? validPart(axis.part)
        : axis.kind === 'standard'
          ? axis.axis === 'x' || axis.axis === 'y' || axis.axis === 'z'
          : axis.kind === 'local'
            ? axis.axis === 'x' || axis.axis === 'y'
          : axis.kind === 'connector'
            ? ConnectorAxisSpecs.valid(spec, axis)
          : axis.kind === 'axis' && isAxisProducer(spec, axis.producer));
    const validSweep = cp?.sweep !== undefined
      && (cp.sweep.mode === 'angle' || cp.sweep.mode === 'offset')
      && validValueExpr(cp.sweep.value, { nonzero: true });
    const validDirections = Array.isArray(cp?.directions) && cp!.directions!.length >= 1
      && cp!.directions!.every(d => validAxis(d?.axis)
        && validCountValue(d.count)
        && validValueExpr(d.value, { nonzero: true }));
    const valid = cp !== undefined
      && targets.length >= 1
      && targets.every(t => isCopyTargetProducer(spec, t.producer))
      && new Set(targets.map(t => t.producer)).size === targets.length
      && (cp.kind === 'linear'
        ? validDirections && (cp.spacingMode === 'offset' || cp.spacingMode === 'length')
          && (cp.centered === undefined || ValueSlots.validBoolean(cp.centered))
          && cp.axis === undefined && cp.center === undefined
          && cp.count === undefined && cp.sweep === undefined
        : cp.kind === 'circular'
          // The 2D in-sketch form carries a center pair instead of an axis.
          ? (cp.center !== undefined
            ? cp.axis === undefined && Array.isArray(cp.center) && cp.center.length === 2
              && cp.center.every(v => validValueExpr(v))
            : validAxis(cp.axis))
            && cp.directions === undefined
            && validCountValue(cp.count) && validSweep
            && cp.spacingMode === undefined && cp.centered === undefined
          : cp.kind === 'pattern'
            && cp.pattern !== undefined && isFeatureProducer(spec, cp.pattern.producer)
            && targets.every(t => isConnectorProducer(spec, t.producer) && t.producer !== cp.pattern!.producer)
            && cp.directions === undefined && cp.spacingMode === undefined && cp.axis === undefined
            && cp.center === undefined && cp.count === undefined && cp.sweep === undefined
            && cp.centered === undefined && cp.skip === undefined)
      // Every selector part belongs to exactly one axis input.
      && selectorParts.length === spec.parts.length
      && new Set(selectorParts).size === selectorParts.length;
    if (!valid) {
      return { newCode: code, error: 'malformed copy edit spec' };
    }
  } else if (spec.feature === 'mirror') {
    // Every target is a bound feature producer (solids, like a copy's — or
    // sketch geometry for the 2D form); a picked mirror face or line
    // references its own selector part, and every part must belong to
    // exactly one input — for a mirror that input can only be the plane
    // (3D) or the axis (2D), never both.
    const mo = spec.mirror;
    const targets = mo?.targets ?? [];
    const selectorParts: number[] = [];
    const validPart = (part: number): boolean => {
      if (!Number.isInteger(part) || part < 0 || part >= spec.parts.length) {
        return false;
      }
      selectorParts.push(part);
      return true;
    };
    const validPlane = (plane: RepeatPlaneSpec | undefined): boolean =>
      plane !== undefined && (plane.kind === 'selector'
        ? validPart(plane.part)
        : plane.kind === 'standard'
          ? plane.plane === 'xy' || plane.plane === 'xz' || plane.plane === 'yz'
          : isPlaneProducer(spec, plane.producer));
    const validAxis = (axis: MirrorAxisSpec | undefined): boolean =>
      axis !== undefined && (axis.kind === 'selector'
        ? validPart(axis.part)
        : axis.kind === 'local' && (axis.axis === 'x' || axis.axis === 'y'));
    const valid = mo !== undefined
      && targets.length >= 1
      && targets.every(t => isCopyTargetProducer(spec, t.producer))
      && new Set(targets.map(t => t.producer)).size === targets.length
      && (mo.axis !== undefined
        ? mo.plane === undefined && validAxis(mo.axis) && mo.op === 'add'
        : validPlane(mo.plane) && (mo.op === 'add' || mo.op === 'remove' || mo.op === 'new'))
      // Every selector part belongs to exactly one input (the plane or axis).
      && selectorParts.length === spec.parts.length
      && new Set(selectorParts).size === selectorParts.length;
    if (!valid) {
      return { newCode: code, error: 'malformed mirror edit spec' };
    }
  } else if (spec.feature === 'section') {
    // A section names one plane: a standard origin plane (no producer), an
    // existing plane feature, or a picked face's own selector part. It
    // consumes no target, so the plane is the only input.
    const so = spec.section;
    const validPlane = (plane: RepeatPlaneSpec | undefined): boolean =>
      plane !== undefined && (plane.kind === 'selector'
        ? Number.isInteger(plane.part) && plane.part >= 0 && plane.part < spec.parts.length && spec.parts.length === 1
        : plane.kind === 'standard'
          ? (plane.plane === 'xy' || plane.plane === 'xz' || plane.plane === 'yz') && spec.parts.length === 0
          : isPlaneProducer(spec, plane.producer) && spec.parts.length === 0);
    if (!validSectionOptions(so) || !validPlane(so.plane)) {
      return { newCode: code, error: 'malformed section edit spec' };
    }
    // A standard-plane section references no existing statement: it appends
    // at the end of the file, after the last feature, whatever part is active
    // — a section view is a view of the whole model.
    if (spec.producers.length === 0 && spec.parts.length === 0) {
      return appendTopLevelStatement(
        code,
        () => renderSectionStatement(so, renderSectionPlaneExpr(so, spec.parts, () => null)),
        'section',
        spec.newVariables,
      );
    }
  } else if (spec.feature === 'split') {
    // The targets are of one mode: bound feature producers, the solids it
    // cuts — none for the implicit split of every solid — or the faces it
    // divides: bound surface producers and face selector parts. The cut is
    // a standard plane, a plane producer, a picked face's own selector
    // part, or a seed line already staged into its sketch export (an
    // unstaged seed never reaches here — see SplitSeeds) — or a surface or
    // a curve: a bound producer, or the selector part of the faces or edges
    // picked. Every part must belong to exactly one input: the cut, or a
    // target.
    const so = spec.split;
    const selectorParts: number[] = [];
    const claimPart = (part: number): boolean => {
      if (!Number.isInteger(part) || part < 0 || part >= spec.parts.length) {
        return false;
      }
      selectorParts.push(part);
      return true;
    };
    const valid = so !== undefined
      && validSplitOptions(so)
      && validSplitTargets(spec, so.targets ?? [], claimPart)
      && so.plane?.kind !== 'sketchEdge'
      && validSplitCut(spec, so, claimPart)
      && selectorParts.length === spec.parts.length
      && new Set(selectorParts).size === selectorParts.length;
    if (!valid) {
      return { newCode: code, error: 'malformed split edit spec' };
    }
    // A standard-plane split of every solid references no existing
    // statement: it appends at the end of the active part's body (or the
    // file), after the last feature — the bodies it cuts are the ones built
    // before it.
    if (spec.producers.length === 0 && spec.parts.length === 0) {
      return appendTopLevelStatement(
        code,
        () => renderSplitStatement(so, renderSplitCutExpr(so, spec.parts, () => null), []),
        'split',
        spec.newVariables,
        spec.activePart,
      );
    }
  } else if (spec.feature === 'rotate') {
    // Every target is a bound feature producer (solids, like a copy's); a
    // picked axis edge references its own selector part, and every part must
    // belong to exactly one input — for a rotate that input can only be the
    // axis.
    const ro = spec.rotate;
    const targets = ro?.targets ?? [];
    const selectorParts: number[] = [];
    const validPart = (part: number): boolean => {
      if (!Number.isInteger(part) || part < 0 || part >= spec.parts.length) {
        return false;
      }
      selectorParts.push(part);
      return true;
    };
    const validAxis = (axis: RepeatAxisSpec | undefined): boolean =>
      axis !== undefined && (axis.kind === 'selector'
        ? validPart(axis.part)
        : axis.kind === 'standard'
          ? axis.axis === 'x' || axis.axis === 'y' || axis.axis === 'z'
          : axis.kind === 'connector'
            ? ConnectorAxisSpecs.valid(spec, axis)
          : axis.kind === 'axis' && isAxisProducer(spec, axis.producer));
    const valid = ro !== undefined
      && targets.length >= 1
      && targets.every(t => isCopyTargetProducer(spec, t.producer))
      && new Set(targets.map(t => t.producer)).size === targets.length
      && validAxis(ro.axis)
      && validValueExpr(ro.angle, { nonzero: true })
      && typeof ro.copy === 'boolean'
      // Every selector part belongs to exactly one input (the axis).
      && selectorParts.length === spec.parts.length
      && new Set(selectorParts).size === selectorParts.length;
    if (!valid) {
      return { newCode: code, error: 'malformed rotate edit spec' };
    }
  } else if (spec.feature === 'translate') {
    // Every target is a bound feature producer; a translate renders no
    // selector parts — its distances are values, not picks.
    const to = spec.translate;
    const targets = to?.targets ?? [];
    const valid = to !== undefined
      && targets.length >= 1
      && targets.every(t => isFeatureProducer(spec, t.producer))
      && new Set(targets.map(t => t.producer)).size === targets.length
      && validTranslation(to.translation)
      && typeof to.copy === 'boolean'
      && spec.parts.length === 0;
    if (!valid) {
      return { newCode: code, error: 'malformed translate edit spec' };
    }
  } else if (spec.feature === 'boolean') {
    // Every target is a bound feature producer; booleans render no selector
    // parts at all. A subtract takes exactly a base and a tool; fuse and
    // common take two or more.
    const bo = spec.boolean;
    const targets = bo?.targets ?? [];
    const valid = bo !== undefined
      && (bo.kind === 'fuse' || bo.kind === 'subtract' || bo.kind === 'common')
      && (bo.kind === 'subtract' ? targets.length === 2 : targets.length >= 2)
      && targets.every(t => isFeatureProducer(spec, t.producer))
      && new Set(targets.map(t => t.producer)).size === targets.length
      && spec.parts.length === 0;
    if (!valid) {
      return { newCode: code, error: 'malformed boolean edit spec' };
    }
  } else if (spec.feature === 'color') {
    // Whole objects are bound feature producers and render no selector parts
    // (the Solid tab); with none, the painted faces come as selector parts
    // or an expression override (the Face tab).
    const co = spec.color;
    const targets = co?.targets ?? [];
    const valid = co !== undefined
      && ColorValues.validSlot(co.value)
      && targets.every(t => isFeatureProducer(spec, t.producer))
      && new Set(targets.map(t => t.producer)).size === targets.length
      && (targets.length > 0
        ? spec.parts.length === 0
        : spec.parts.length > 0 || Boolean(spec.rawArgs?.trim()));
    if (!valid) {
      return { newCode: code, error: 'malformed color edit spec' };
    }
  } else if (spec.feature === 'sketch' && spec.sketchOnPlane) {
    // The single producer is the plane statement the sketch targets; there is
    // no selector to render.
    const valid = spec.producers.length === 1 && isPlaneProducer(spec, 0) && spec.parts.length === 0;
    if (!valid) {
      return { newCode: code, error: 'malformed sketch-on-plane edit spec' };
    }
  } else if (spec.feature === 'project') {
    // The selector parts are ordinary 3D picks; what the payload adds is the
    // sketch call site whose body receives the statement. A foreign-only
    // projection carries no picks of its own — its arguments are the
    // resolved cross-part references alone.
    const pj = spec.project;
    const foreignOnly = (pj?.foreign?.length ?? 0) > 0
      && spec.producers.length === 0 && spec.parts.length === 0;
    const valid = pj !== undefined
      && Number.isInteger(pj.sketch?.line) && Number.isInteger(pj.sketch?.column)
      && (pj.op === undefined || PROJECTION_OPS.includes(pj.op))
      && ((spec.producers.length > 0 && spec.parts.length > 0) || foreignOnly);
    if (!valid) {
      return { newCode: code, error: 'malformed project edit spec' };
    }
  } else if (spec.feature === 'text') {
    // Text-on-path takes ONE whole path geometry: exactly one bound producer
    // rendered as a bare variable, plus the dialog's full option payload.
    if (spec.producers.length !== 1 || spec.parts.length !== 1
      || !validTextStatementOptions(spec.text)) {
      return { newCode: code, error: 'malformed text edit spec' };
    }
    if (textLiteralBlank(spec.text!.text)) {
      return { newCode: code, error: 'the text string is empty' };
    }
  } else if (spec.feature === 'connector') {
    // A named connector: exactly one selector part (the frame derives from a
    // single face/edge), a valid identifier name, and the part() call site
    // whose callback body receives the statement.
    const co = spec.connector;
    const valid = co !== undefined
      && typeof co.name === 'string' && CONNECTOR_NAME.test(co.name)
      && Number.isInteger(co.part?.line) && Number.isInteger(co.part?.column)
      && spec.producers.length >= 1 && spec.parts.length === 1
      && validConnectorAnchor(co.anchor)
      && validConnectorRotate(co.rotate)
      && validConnectorOffset(co.offset);
    if (!valid) {
      return { newCode: code, error: 'malformed connector edit spec' };
    }
  } else if (spec.feature === 'expose') {
    // A named exposure: exactly one selector part (the source is a single
    // face/edge), a valid identifier name, and the part() call site whose
    // callback body receives the statement.
    const ex = spec.expose;
    const valid = ex !== undefined
      && typeof ex.name === 'string' && CONNECTOR_NAME.test(ex.name)
      && Number.isInteger(ex.part?.line) && Number.isInteger(ex.part?.column)
      && spec.producers.length >= 1 && spec.parts.length === 1;
    if (!valid) {
      return { newCode: code, error: 'malformed expose edit spec' };
    }
  } else if (spec.feature === 'custom') {
    // Every value renders through the feature's call shape: picked elements
    // from the producers and parts, typed-in ones as written. A statement
    // that reads no existing one (typed-in values, a world axis) appends
    // like a pick-less sketch — to the active part when one is set.
    const refusal = CustomFeatureStatement.createError(spec);
    if (refusal) {
      return { newCode: code, error: refusal };
    }
    const custom = spec.custom!;
    customImport = await CustomFeatureImport.plan(code, spec.filePath, custom.exportName!, custom.modulePath!, custom.importFrom);
    if (spec.producers.length === 0 && spec.parts.length === 0) {
      const rendered = CustomFeatureStatement.render(customImport.local, custom, spec, () => null);
      if ('error' in rendered) {
        return { newCode: code, error: rendered.error };
      }
      const importer = customImport;
      return appendTopLevelStatement(
        code, () => rendered.statement, customImport.local, spec.newVariables, spec.activePart,
        result => importer.ensure(result),
      );
    }
  } else if (!spec.producers.length || !spec.parts.length) {
    return { newCode: code, error: 'empty edit spec' };
  }
  if (spec.feature === 'sketch' && spec.parts.length > 1 && !spec.rawArgs?.trim()) {
    return { newCode: code, error: 'sketch takes a single face selection' };
  }

  const parser = await getJavaScriptParser();
  const tree = parser.parse(code);
  const lines = splitLines(code);

  const resolved = resolveProducerBindings(tree, lines, spec, extras.callees);
  if ('error' in resolved) {
    return { newCode: code, error: resolved.error };
  }
  const bindings = resolved.bindings;

  allocateNames(tree.rootNode, bindings, spec);

  const insertion = resolveInsertion(spec, bindings, lines, tree);
  if ('error' in insertion) {
    return { newCode: code, error: insertion.error };
  }
  let statementText: string;
  if (customImport) {
    const rendered = CustomFeatureStatement.render(customImport.local, spec.custom!, spec, i => bindings[i].varName);
    if ('error' in rendered) {
      return { newCode: code, error: rendered.error };
    }
    statementText = rendered.statement;
  } else {
    statementText = buildStatement(spec, bindings, insertion.indent, extras.foreignArgs ?? []);
    // The row's name, written with the statement (D2): "<DisplayType> <n>"
    // past every such name the file holds. Nothing inside a sketch body and
    // no callee without a display type takes one.
    statementText += FeatureNames.chainFor(tree, statementCallee(spec), insertion.index, spec.feature);
  }
  let useSemicolon = bindings.some(b => b.statement.text.trimEnd().endsWith(';'));

  type Edit = { index: number; text: string };
  const hoistEdits: Edit[] = [];
  // Selections that would run after the feature they feed (a loft
  // connection's, inside `.connect(…)`) become declarations directly before
  // the statement.
  const selectDecls: string[] = [];
  const usedNames = SelectHoist.usedNames(
    tree, [...bindings.map(b => b.varName), ...(spec.newVariables ?? []).map(v => v?.name)],
  );
  // A projection's global `select(…)` arguments must run OUTSIDE the sketch
  // body — select captures whatever container it executes in, so from inside
  // the sketch callback it resolves against the sketch's own scope and the
  // projection silently drops. Lift each to a declaration before the sketch.
  if (spec.feature === 'project') {
    const sketchCall = findEditableCallAt(tree, lines, spec.project!.sketch.line);
    if (!sketchCall) {
      return {
        newCode: code,
        error: `no sketch() call found at line ${spec.project!.sketch.line} — is the file in sync with the last render?`,
      };
    }
    const sketchStatement = enclosingStatement(sketchCall) ?? sketchCall;
    if (bindings.length === 0) {
      // Nothing bound to read the style off — follow the sketch statement.
      useSemicolon = sketchStatement.text.trimEnd().endsWith(';');
    }
    const hoisted = await SelectHoist.extract(statementText, 'all', usedNames, useSemicolon);
    statementText = hoisted.statement;
    hoistEdits.push(...declarationsBefore(sketchStatement, hoisted.decls, lines));
  } else {
    const hoisted = await SelectHoist.extract(statementText, 'late', usedNames, useSemicolon);
    statementText = hoisted.statement;
    selectDecls.push(...hoisted.decls);
  }

  // Declarations a dialog expression field committed land directly before
  // the statement, at its indent; its `param()` ones at the top of the part
  // body the statement goes into. That part is read off the insertion point
  // now — every edit below lands inside its body, so its own line holds.
  const declsResult = renderNewVariableDecls(code, spec.newVariables, useSemicolon);
  if ('error' in declsResult) {
    return { newCode: code, error: declsResult.error };
  }
  const block = [...declsResult.decls, ...selectDecls, statementText + (useSemicolon ? ';' : '')]
    .join(`\n${insertion.indent}`);
  const enclosingPart = findEnclosingPart(tree, rowOfIndex(code, insertion.index));
  const partLine = enclosingPart ? enclosingPart.call.startPosition.row + 1 : null;

  const edits: Edit[] = [
    { index: insertion.index, text: insertion.wrap(block) },
    ...hoistEdits,
  ];
  for (const binding of bindings) {
    if (binding.needsBinding) {
      edits.push({ index: binding.call.startIndex, text: `const ${binding.varName} = ` });
    }
  }
  edits.sort((a, b) => b.index - a.index);

  let result = code;
  for (const edit of edits) {
    result = spliceCode(result, edit.index, edit.index, edit.text);
  }

  const landed = await declareParamStatements(result, partLine, declsResult.paramDecls);
  if ('error' in landed) {
    return { newCode: code, error: landed.error };
  }
  result = landed.newCode;
  const imported = customImport
    ? await customImport.ensure(result)
    : await ensureSymbolImport(result, statementCallee(spec), moduleForImport(statementCallee(spec)));
  const broughtRules = spec.feature === 'tab' ? spec.tab!.rules
    : spec.feature === 'contour-flange' ? spec.contourFlange!.rules
      : spec.feature === 'lofted-flange' ? spec.loftedFlange!.rules
        : undefined;
  if (broughtRules) {
    // After the tool's own import, so the module's import names the rules
    // first, as the part does. The part the tool landed in held its line
    // through every edit before the import: they all went into its body,
    // or onto lines that already existed.
    const stated = await stateMissingRules(imported, broughtRules, await relocatedPartLine(result, imported, partLine));
    if (stated.error) {
      return { newCode: code, error: stated.error };
    }
    result = stated.newCode;
  } else {
    result = imported;
  }
  const imports = new Set(spec.imports ?? []);
  if (spec.rawArgs?.trim()) {
    for (const symbol of importsForRawArgs(spec.rawArgs)) {
      imports.add(symbol);
    }
  }
  for (const symbol of declarationImports(declsResult.paramDecls)) {
    imports.add(symbol);
  }
  for (const symbol of imports) {
    result = await ensureSymbolImport(result, symbol, moduleForImport(symbol));
  }
  return { newCode: result };
}

/**
 * The flat pane's "Set" on a part whose flat pattern names a face already:
 * the old `flatPattern(…)` statement is removed and the new one written, as
 * one edit. The rows the removal took away shift every producer below it up
 * (the old statement is no producer: nothing can read it), then the create
 * runs on the code without it.
 */
async function replaceFlatPattern(
  code: string,
  spec: ApplyFeatureEditSpec,
  extras: { foreignArgs?: string[]; callees?: FeatureCallees },
): Promise<ApplyFeatureEditResult> {
  const replace = spec.flatPattern!.replace!;
  const parser = await getJavaScriptParser();
  const tree = parser.parse(code);
  const lines = splitLines(code);
  const call = findEditableCallAt(tree, lines, replace.line);
  const statement = call && chainRootCallee(call) === FLAT_PATTERN_CALLEE ? enclosingStatementOf(call) : null;
  if (!statement) {
    return {
      newCode: code,
      error: `no ${FLAT_PATTERN_CALLEE}() statement found at line ${replace.line} — is the file in sync with the last render?`,
    };
  }
  const without = removeStatementNode(code, lines, statement);
  const removedRows = lines.length - splitLines(without).length;
  const lastRow = statement.endPosition.row + 1;
  const shift = <T extends { line: number }>(loc: T): T => (loc.line > lastRow ? { ...loc, line: loc.line - removedRows } : loc);
  const created = await applyCreateEdit(without, {
    ...spec,
    flatPattern: { replace: null },
    producers: spec.producers.map(shift),
    ...(spec.activePart ? { activePart: shift(spec.activePart) } : {}),
  }, extras);
  return created.error ? { newCode: code, error: created.error } : created;
}

/**
 * Write a rules statement where nothing it reads from exists yet: in the
 * part at `partLoc`, or the file's top level without one, at `position`.
 */
function writeRulesStatement(
  code: string,
  rules: SheetMetalRulesOptions,
  partLoc: { line: number; column: number } | undefined,
  position: ApplyFeatureEditSpec['position'],
  newVariables?: ApplyFeatureEditSpec['newVariables'],
): Promise<ApplyFeatureEditResult> {
  return appendTopLevelStatement(
    code,
    () => renderSheetMetalRulesStatement(rules),
    SHEET_METAL_RULES_CALLEE,
    newVariables,
    partLoc,
    undefined,
    position,
  );
}

/** The line of the part at `partLine` of `before` once an import was written above it; null for no part. */
async function relocatedPartLine(before: string, after: string, partLine: number | null): Promise<number | null> {
  if (partLine === null || before === after) {
    return partLine;
  }
  return (await relocateCallLines(before, after, [partLine]))?.get(partLine) ?? partLine;
}

/**
 * State `rules` at the top of the part starting on `partLine` — of the
 * file, when null — unless that scope states rules already: a tool written
 * into a part with none brings them, and never a second set.
 */
async function stateMissingRules(code: string, rules: SheetMetalRulesOptions, partLine: number | null): Promise<ApplyFeatureEditResult> {
  const parser = await getJavaScriptParser();
  const tree = parser.parse(code);
  let scope = tree.rootNode;
  if (partLine !== null) {
    const part = findPartAt(tree, splitLines(code), partLine);
    if ('error' in part) {
      return { newCode: code, error: part.error };
    }
    scope = part.body;
  }
  if (StatedRules.in(scope)) {
    return { newCode: code };
  }
  return writeRulesStatement(code, rules, partLine === null ? undefined : { line: partLine, column: 0 }, 'top');
}

/**
 * Land `newVariables` declarations around an already-edited statement:
 * plain `const`s directly before line `sourceLine` at its indent, `param()`
 * declarations at the top of the part body enclosing the statement — after
 * the imports when no part does (import ensured). Splices AFTER the main
 * edit so the spec's source line stays valid throughout; errors return the
 * ORIGINAL code, keeping the transform all-or-nothing.
 */
export async function landNewVariableDecls(
  code: string,
  edited: string,
  sourceLine: number,
  newVariables: ApplyFeatureEditSpec['newVariables'],
): Promise<ApplyFeatureEditResult> {
  if (!newVariables || newVariables.length === 0) {
    return { newCode: edited };
  }
  let working = edited;
  const parser = await getJavaScriptParser();
  const useSemicolon = parser.parse(working).rootNode.namedChildren
    .some(c => c.text.trimEnd().endsWith(';'));
  const declsResult = renderNewVariableDecls(working, newVariables, useSemicolon);
  if ('error' in declsResult) {
    return { newCode: code, error: declsResult.error };
  }
  if (declsResult.decls.length > 0) {
    const lines = splitLines(working);
    const row = sourceLine - 1;
    if (row < 0 || row >= lines.length) {
      return { newCode: code, error: `no line ${sourceLine} to declare variables before` };
    }
    const indent = indentOf(lines, row);
    let lineStart = 0;
    for (let i = 0; i < row; i++) {
      lineStart += lines[i].length + 1;
    }
    const block = declsResult.decls.map(d => `${indent}${d}\n`).join('');
    working = spliceCode(working, lineStart, lineStart, block);
  }
  if (declsResult.paramDecls.length > 0) {
    // The statement's line still points into its part after the local
    // declarations went in above it; the import comes last so it cannot
    // shift that line first.
    working = await declareParamStatementsFor(working, sourceLine, declsResult.paramDecls);
    for (const symbol of declarationImports(declsResult.paramDecls)) {
      working = await ensureSymbolImport(working, symbol);
    }
  }
  return { newCode: working };
}

/**
 * The pick-less sketch statement: no face selector — `sketch('<plane>', ()
 * => {})` on an origin plane (bare `sketch(() => {})` when no plane rides
 * the spec), appended at top level.
 */
export async function applyPlaneSketch(
  code: string,
  plane: 'xy' | 'xz' | 'yz' | undefined,
  activePart?: { line: number; column: number },
): Promise<ApplyFeatureEditResult> {
  const args = plane ? `'${plane}', ` : '';
  return appendTopLevelStatement(
    code, indent => `sketch(${args}() => {\n\n${indent}})`, 'sketch', undefined, activePart,
  );
}
