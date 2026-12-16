// Re-rendering a parsed feature statement with the edits a dialog committed.

import { renderEditedBoolean } from '../features/boolean.ts';
import { renderEditedColor } from '../features/color.ts';
import { renderChamferValueArgs, validChamferOptions } from '../features/chamfer.ts';
import {
  CONNECTOR_NAME,
  renderConnectorAnchorSuffix,
  renderConnectorChain,
  validConnectorAnchor,
  validConnectorOffset,
  validConnectorRotate,
} from '../features/connector.ts';
import { renderEditedCopy } from '../features/copy.ts';
import { ConnectorAxisSpecs } from '../features/connector-axis.ts';
import {
  faceProfileRefusal,
  renderExtrudeStatement,
  renderFaceTargetExpr,
  surfaceShapeError,
  type ExtrudeTargetKind,
} from '../features/extrude.ts';
import { Directions } from '../features/direction.ts';
import { renderHelixSourceExpr, renderHelixStatement } from '../features/helix.ts';
import { renderEditedIntersectionCurve } from '../features/intersection-curve.ts';
import { renderLoftConnections, renderLoftStatement, resolveLoftSources, validEditCondition } from '../features/loft.ts';
import { renderEditedMirror } from '../features/mirror.ts';
import { renderOffsetStatement } from '../features/offset.ts';
import { renderEditedPlane } from '../features/plane.ts';
import { renderEditedProjectedCurve } from '../features/projected-curve.ts';
import { renderEditedOffsetCurve } from '../features/offset-curve.ts';
import { renderEditedOffsetSurface } from '../features/offset-surface.ts';
import { renderEditedBridge } from '../features/bridge.ts';
import { renderSheetMetalRulesStatement, sheetMetalRulesError } from '../features/sheet-metal-rules.ts';
import { renderEditedFill } from '../features/fill.ts';
import { renderEditedDeleteFace } from '../features/delete-face.ts';
import { COMPOSITE_CURVE_FEATURE, renderEditedCompositeCurve } from '../features/composite-curve.ts';
import { renderEditedRepeat } from '../features/repeat.ts';
import { renderRevolveAxisExpr, renderRevolveStatement } from '../features/revolve.ts';
import { renderRibStatement } from '../features/rib.ts';
import { renderHolePlacementExprs, renderHoleStatement, validHoleFasten, validHoleOptions, type HoleFastenSpec } from '../features/hole.ts';
import { renderEditedRotate } from '../features/rotate.ts';
import { renderEditedTranslate } from '../features/translate.ts';
import { renderEditedSplit } from '../features/split.ts';
import { renderShellJoinChain, validShellJoin } from '../features/shell.ts';
import { OperandPicks } from '../features/operand-picks.ts';
import { SurfaceProfiles } from '../features/surface-profile.ts';
import { renderSweepStatement, sweepPathEdit } from '../features/sweep.ts';
import { renderTextStatement, textLiteralBlank, textOptionsNeedPath, validTextStatementOptions } from '../features/text.ts';
import { renderEditedThicken } from '../features/thicken.ts';
import { renderEditedTab } from '../features/tab.ts';
import { renderEditedFlange } from '../features/flange.ts';
import { renderEditedContourFlange } from '../features/contour-flange.ts';
import { renderEditedLoftedFlange } from '../features/lofted-flange.ts';
import { renderEditedBend } from '../features/bend.ts';
import { renderEditedJog } from '../features/jog.ts';
import { renderEditedHem } from '../features/hem.ts';
import { renderEditedCutout } from '../features/cutout.ts';
import { renderEditedRebend, renderEditedUnbend } from '../features/unbend.ts';
import { renderWrapStatement } from '../features/wrap.ts';
import { CustomFeatureStatement } from '../features/custom.ts';
import { profileArguments, type ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import { isAxisProducer, isPlaneProducer } from '../producers/predicates.ts';
import { editedSelectorArgs, editSourceVar, resolveEditedScopeExprs } from './edit-sources.ts';
import { renderSelectorPartExpr } from './selectors.ts';
import { validEditOp, type ApplyFeatureEditSpec, type EditRenderSpec } from '../spec.ts';
import {
  formatValue,
  validEditExtend,
  validEditThin,
  validNonzeroOrNull,
  validValueExpr,
  validValueExprOrNull,
  type RegionName,
} from '../value-expr.ts';
import { ValueSlots } from '../value-slots.ts';

/**
 * The `.region(…)` list an edit writes: the dialog's full replacement when
 * it sent one (an empty list drops the chain), else the statement's own
 * picks, kept verbatim.
 */
function editedRegions(edited: RegionName[] | undefined, parsed: RegionName[]): RegionName[] {
  return edited ?? parsed;
}

/**
 * Render the statement `spec`'s dialog options produce over the parsed
 * statement, keeping the expressions the dialog doesn't edit verbatim.
 * Re-sourced slots (a re-picked profile/path/selection) render from
 * `producers`/`parts` through `varFor` — the transform passes its bindings'
 * names, the route's preview passes its namer's, so both emit identical
 * text. Shared with the route's preview so the previewed text is exactly
 * what the transform writes.
 */
export function renderEditedStatement(
  parsed: ParsedFeatureStatement,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null = () => null,
): { statement: string } | { error: string } {
  if (spec.feature !== parsed.feature) {
    return {
      error: `the statement is a ${parsed.feature}, not a ${spec.feature} — `
        + 'is the file in sync with the last render?',
    };
  }
  if (parsed.feature === 'custom') {
    // The statement's own callee and call shape; the values the dialog
    // kept read from its own text.
    const opts = spec.edit?.custom;
    if (!opts) {
      return { error: 'malformed custom feature edit spec' };
    }
    if (opts.id !== parsed.id) {
      return {
        error: `the statement builds '${parsed.id}', not '${opts.id}' — is the file in sync with the last render?`,
      };
    }
    return CustomFeatureStatement.render(parsed.callee, opts, spec, varFor, parsed);
  }
  // The expressions the statement already holds: a dialog row left alone
  // sends its own back, which the write takes whatever the text.
  const kept = ValueSlots.kept(parsed);
  if (parsed.feature === 'extrude') {
    const opts = spec.edit?.extrude;
    if (!opts || !validEditOp(opts.op) || !validEditThin(opts.thin)
      || !validNonzeroOrNull(opts.distance2) || !validNonzeroOrNull(opts.draft)
      || !validNonzeroOrNull(opts.endOffset)
      || (opts.surface !== undefined && typeof opts.surface !== 'boolean')
      || typeof opts.symmetric !== 'boolean' || !ValueSlots.validBoolean(opts.drill, kept)) {
      return { error: 'malformed extrude edit spec' };
    }
    const surface = opts.surface === true;
    // A surface's re-picked curves: bound sketches or curves, the edges'
    // selector parts, and the statement's own arguments kept as written.
    const curves = SurfaceProfiles.edited(opts.profile, spec, profileArguments(parsed));
    if ('error' in curves) {
      return { error: `malformed extrude edit spec: ${curves.error}` };
    }
    const curvesPicks = curves.picks;
    const shape = surfaceShapeError({
      surface,
      toFace: opts.toFace !== undefined,
      faceProfile: opts.profile?.kind === 'selector',
      curvesProfile: curvesPicks !== null,
      scoped: (opts.scope?.length ?? 0) > 0,
    });
    if (shape) {
      return { error: `malformed extrude edit spec: ${shape}` };
    }
    // The re-picked faces — the target and a face profile — are one selector
    // part each, addressed by index; so are a surface's re-picked edges.
    const partExpr = (index: number): string => {
      const part = spec.parts[index];
      return renderSelectorPartExpr(part, part.producer === null ? null : varFor(part.producer), varFor);
    };
    const partAt = (index: unknown): index is number =>
      Number.isInteger(index) && (index as number) >= 0 && (index as number) < spec.parts.length;
    const faceProfilePart = opts.profile?.kind === 'selector' ? opts.profile.part : null;
    const targetPart = opts.toFace?.kind === 'selector' ? opts.toFace.part ?? 0 : null;
    const curvesParts = SurfaceProfiles.partsOf(curvesPicks ?? []);
    if (spec.parts.length !== (faceProfilePart === null ? 0 : 1) + (targetPart === null ? 0 : 1) + curvesParts.length
      || (faceProfilePart !== null && (!partAt(faceProfilePart) || faceProfilePart === targetPart))) {
      return {
        error: targetPart === null && faceProfilePart === null && curvesParts.length === 0
          ? 'malformed extrude edit spec: selector parts without a re-picked face'
          : 'malformed extrude edit spec: a re-picked face is exactly one part',
      };
    }
    let faceExpr: string | null = null;
    let target: ExtrudeTargetKind | undefined;
    if (opts.toFace !== undefined) {
      if (opts.distance !== null || opts.distance2 !== null || opts.symmetric) {
        return { error: 'a to-face extrude takes no distance and cannot be symmetric' };
      }
      if (opts.toFace.kind === 'keep') {
        if (parsed.toFaceText === null) {
          return { error: 'the statement has no to-face target to keep — pick a face' };
        }
        faceExpr = parsed.toFaceText;
        target = parsed.toFaceKind ?? 'selector';
      } else if (opts.toFace.kind === 'selector') {
        if (!partAt(targetPart)) {
          return { error: 'malformed extrude edit spec: a re-picked target is exactly one part' };
        }
        faceExpr = partExpr(targetPart);
        target = 'selector';
      } else if (opts.toFace.kind === 'first-face' || opts.toFace.kind === 'last-face') {
        faceExpr = renderFaceTargetExpr(opts.toFace.kind);
        target = opts.toFace.kind;
      } else {
        return { error: 'malformed extrude edit spec: unknown to-face target' };
      }
    } else {
      if (opts.distance === null) {
        if (opts.op !== 'remove') {
          return { error: 'distance may be null (through-all) only for a remove' };
        }
        if (opts.distance2 !== null) {
          return { error: 'a two-distance extrude cannot be through-all' };
        }
      } else if (!validValueExpr(opts.distance, { nonzero: true })) {
        return { error: 'malformed extrude edit spec' };
      }
      if (opts.distance2 !== null && opts.symmetric) {
        return { error: 'a two-distance extrude cannot be symmetric' };
      }
    }
    let profileText = parsed.profileText;
    if (faceProfilePart !== null) {
      // A face is swept as it stands: nothing to offset, no region to pick,
      // and one argument alone would read as the up-to-face target.
      const refusal = faceProfileRefusal({
        distance: opts.distance, thin: opts.thin, toFace: opts.toFace,
        regionCount: (opts.regions?.length ?? 0) + (opts.regionPicks?.length ?? 0),
      });
      if (refusal) {
        return { error: refusal };
      }
      profileText = partExpr(faceProfilePart);
    } else if (curvesPicks !== null) {
      profileText = SurfaceProfiles.render(curvesPicks, spec.parts, OperandPicks.editNamer(spec, varFor), profileArguments(parsed));
    } else if (opts.profile !== undefined && opts.profile.kind === 'sketch') {
      const varName = editSourceVar(spec, opts.profile.producer, varFor);
      if (typeof varName !== 'string') {
        return varName;
      }
      profileText = varName;
    }
    // A surface writes no scope: the statement's own goes with the solid it was.
    const scope = surface ? { exprs: [] } : resolveEditedScopeExprs(spec, 'extrude', opts.scope, parsed.scopeTexts, varFor);
    if ('error' in scope) {
      return scope;
    }
    const { toFace, scope: _scope, ...rest } = opts;
    return {
      statement: renderExtrudeStatement(
        {
          ...rest, profile: profileText ? 'bound' : 'implicit', toFace: target,
          // A face profile carries no region chain — the statement's own goes with its sketch.
          regions: faceProfilePart !== null ? undefined : editedRegions(opts.regions, parsed.regions),
        },
        profileText,
        faceExpr,
        scope.exprs,
      ),
    };
  }
  if (parsed.feature === 'rib') {
    const opts = spec.edit?.rib;
    if (!opts || !validEditOp(opts.op)
      || !validValueExpr(opts.thickness, { nonzero: true })
      || !validNonzeroOrNull(opts.draft)
      || typeof opts.parallel !== 'boolean' || typeof opts.extend !== 'boolean') {
      return { error: 'malformed rib edit spec' };
    }
    if (spec.parts.length > 0) {
      return { error: 'malformed rib edit spec: a rib takes no selector parts' };
    }
    let spineText = parsed.spineText;
    if (opts.spine !== undefined && opts.spine.kind !== 'keep') {
      const varName = editSourceVar(spec, opts.spine.producer, varFor);
      if (typeof varName !== 'string') {
        return varName;
      }
      spineText = varName;
    }
    const scope = resolveEditedScopeExprs(spec, 'rib', opts.scope, parsed.scopeTexts, varFor);
    if ('error' in scope) {
      return scope;
    }
    return {
      statement: renderRibStatement(opts, spineText, scope.exprs),
    };
  }
  if (parsed.feature === 'hole') {
    const opts = spec.edit?.hole;
    if (!opts || !validHoleOptions(opts, { kept })) {
      return { error: 'malformed hole edit spec' };
    }
    // Absent placements keep every argument as written; a sent list replaces
    // them whole (keeps by position, re-picked kinds rendered anew).
    const placements = opts.placements
      ?? parsed.placementTexts.map((_, sourceIndex) => ({ kind: 'verbatim' as const, sourceIndex }));
    if (!Array.isArray(placements) || placements.length === 0) {
      return { error: 'the hole needs at least one placement — pick a connector, a sketch vertex or a face' };
    }
    const exprs = renderHolePlacementExprs(placements, spec.parts, varFor, parsed.placementTexts);
    if ('error' in exprs) {
      return exprs;
    }
    const scope = resolveEditedScopeExprs(spec, 'hole', opts.scope, parsed.scopeTexts, varFor);
    if ('error' in scope) {
      return scope;
    }
    // An absent fasten keeps the statement's own chain; null drops it. A
    // clearance hole no more (the type moved to Tapped or Drilled) drops it too.
    let fasten: HoleFastenSpec | null = null;
    const clearance = opts.size.kind === 'fastener' && opts.fastener?.type !== 'tapped';
    if (opts.fasten === undefined) {
      fasten = parsed.fasten && clearance ? parsed.fasten : null;
    } else if (opts.fasten !== null) {
      if (!validHoleFasten(opts.fasten, opts, { kept })) {
        return { error: 'malformed hole edit spec: .fasten() goes with a clearance hole of a fastener size' };
      }
      fasten = opts.fasten;
    }
    return { statement: renderHoleStatement(opts, exprs.exprs, scope.exprs, fasten) };
  }
  if (parsed.feature === 'sweep') {
    const opts = spec.edit?.sweep;
    if (!opts || !validEditOp(opts.op) || !validEditThin(opts.thin)
      || (opts.surface !== undefined && typeof opts.surface !== 'boolean')
      || !validEditExtend(opts.extendStart) || !validEditExtend(opts.extendEnd)) {
      return { error: 'malformed sweep edit spec' };
    }
    const surface = opts.surface === true;
    // A surface's re-picked curves: bound sketches or curves, the edges'
    // selector parts — parts after a re-picked path's, the first — and the
    // statement's own arguments kept as written.
    const curves = SurfaceProfiles.edited(opts.profile, spec, profileArguments(parsed));
    if ('error' in curves) {
      return { error: `malformed sweep edit spec: ${curves.error}` };
    }
    const curvesPicks = curves.picks;
    const shape = SurfaceProfiles.shapeError({
      surface, curvesProfile: curvesPicks !== null, scoped: (opts.scope?.length ?? 0) > 0,
    });
    if (shape) {
      return { error: `malformed sweep edit spec: ${shape}` };
    }
    // The path is one curve operand: kept, a wire statement, or the first
    // selector part; re-picked edges of the profile are the parts after it.
    const path = sweepPathEdit(opts.path);
    const profileParts = SurfaceProfiles.partsOf(curvesPicks ?? []);
    if (path.kind === 'keep' || path.picks[0].kind !== 'selector') {
      if (spec.parts.length !== profileParts.length) {
        return { error: 'malformed sweep edit spec: selector parts without a re-sourced path' };
      }
    } else if (spec.parts.length !== 1 + profileParts.length || profileParts.includes(0)) {
      return { error: 'malformed sweep edit spec: a selector path is exactly one part' };
    }
    if (path.kind !== 'keep') {
      const picks = OperandPicks.validate('curve', path.picks, 'the path', spec);
      if ('error' in picks) {
        return { error: `malformed sweep edit spec: ${picks.error}` };
      }
    }
    const [pathText] = OperandPicks.edited(
      path, [parsed.pathText], spec.parts, producer => varFor(producer) ?? spec.producers[producer].nameHint ?? 's',
    );
    let profileText = parsed.profileText;
    if (curvesPicks !== null) {
      profileText = SurfaceProfiles.render(curvesPicks, spec.parts, OperandPicks.editNamer(spec, varFor), profileArguments(parsed));
    } else if (opts.profile !== undefined && opts.profile.kind === 'sketch') {
      const varName = editSourceVar(spec, opts.profile.producer, varFor);
      if (typeof varName !== 'string') {
        return varName;
      }
      profileText = varName;
    }
    // A surface writes no scope: the statement's own goes with the solid it was.
    const scope = surface ? { exprs: [] } : resolveEditedScopeExprs(spec, 'sweep', opts.scope, parsed.scopeTexts, varFor);
    if ('error' in scope) {
      return scope;
    }
    return {
      statement: renderSweepStatement(
        {
          op: opts.op, thin: opts.thin, extendStart: opts.extendStart, extendEnd: opts.extendEnd, surface,
          regions: editedRegions(opts.regions, parsed.regions),
        },
        pathText, profileText, scope.exprs,
      ),
    };
  }
  if (parsed.feature === 'wrap') {
    const opts = spec.edit?.wrap;
    if (!opts || !validEditOp(opts.op) || !validValueExpr(opts.thickness, { positive: true })) {
      return { error: 'malformed wrap edit spec' };
    }
    let faceText = parsed.faceText;
    if (opts.face !== undefined) {
      if (spec.parts.length !== 1) {
        return { error: 'malformed wrap edit spec: a re-picked face is exactly one part' };
      }
      const part = spec.parts[0];
      faceText = renderSelectorPartExpr(part, part.producer === null ? null : varFor(part.producer), varFor);
    } else if (spec.parts.length > 0) {
      return { error: 'malformed wrap edit spec: selector parts without a re-picked face' };
    }
    let sketchText = parsed.sketchText;
    if (opts.sketch !== undefined && opts.sketch.kind !== 'keep') {
      const varName = editSourceVar(spec, opts.sketch.producer, varFor);
      if (typeof varName !== 'string') {
        return varName;
      }
      sketchText = varName;
    }
    return {
      statement: renderWrapStatement(
        { op: opts.op, thickness: opts.thickness, regions: editedRegions(opts.regions, parsed.regions) },
        sketchText, faceText,
      ),
    };
  }
  if (parsed.feature === 'revolve') {
    const opts = spec.edit?.revolve;
    if (!opts || !validEditOp(opts.op) || !validEditThin(opts.thin)
      || !validValueExpr(opts.angle, { nonzero: true })
      || (opts.surface !== undefined && typeof opts.surface !== 'boolean')
      || typeof opts.symmetric !== 'boolean') {
      return { error: 'malformed revolve edit spec' };
    }
    const surface = opts.surface === true;
    // A surface's re-picked curves: bound sketches or curves, the edges'
    // selector parts — parts after a re-picked axis's, the first — and the
    // statement's own arguments kept as written.
    const curves = SurfaceProfiles.edited(opts.profile, spec, profileArguments(parsed));
    if ('error' in curves) {
      return { error: `malformed revolve edit spec: ${curves.error}` };
    }
    const curvesPicks = curves.picks;
    const shape = SurfaceProfiles.shapeError({
      surface, curvesProfile: curvesPicks !== null, scoped: (opts.scope?.length ?? 0) > 0,
    });
    if (shape) {
      return { error: `malformed revolve edit spec: ${shape}` };
    }
    // A re-picked axis is the first selector part; re-picked edges of the
    // profile are the parts after it.
    const profileParts = SurfaceProfiles.partsOf(curvesPicks ?? []);
    const curvesParts = profileParts.length;
    if (opts.axis?.kind === 'selector') {
      if (spec.parts.length !== 1 + curvesParts || profileParts.includes(0)) {
        return { error: 'malformed revolve edit spec: a re-picked axis is exactly one part' };
      }
    } else if (opts.axis === undefined && spec.parts.length !== curvesParts) {
      return { error: 'malformed revolve edit spec: selector parts without a re-sourced axis' };
    }
    let axisExpr = parsed.axisText;
    if (opts.axis !== undefined) {
      if (opts.axis.kind === 'axis' && !isAxisProducer(spec as ApplyFeatureEditSpec, opts.axis.producer)) {
        return { error: 'malformed revolve edit spec: the axis references a non-axis producer' };
      } else if (opts.axis.kind === 'connector' && !ConnectorAxisSpecs.valid(spec, opts.axis)) {
        return { error: 'malformed revolve edit spec: the axis references a non-connector producer' };
      } else if (opts.axis.kind === 'standard'
        && opts.axis.axis !== 'x' && opts.axis.axis !== 'y' && opts.axis.axis !== 'z') {
        return { error: 'malformed revolve edit spec: bad standard axis' };
      }
      axisExpr = renderRevolveAxisExpr(opts.axis, spec.parts, varFor);
    }
    let profileText = parsed.profileText;
    if (curvesPicks !== null) {
      profileText = SurfaceProfiles.render(curvesPicks, spec.parts, OperandPicks.editNamer(spec, varFor), profileArguments(parsed));
    } else if (opts.profile !== undefined && opts.profile.kind === 'sketch') {
      const varName = editSourceVar(spec, opts.profile.producer, varFor);
      if (typeof varName !== 'string') {
        return varName;
      }
      profileText = varName;
    }
    // A surface writes no scope: the statement's own goes with the solid it was.
    const scope = surface ? { exprs: [] } : resolveEditedScopeExprs(spec, 'revolve', opts.scope, parsed.scopeTexts, varFor);
    if ('error' in scope) {
      return scope;
    }
    return {
      statement: renderRevolveStatement(
        {
          op: opts.op, angle: opts.angle, symmetric: opts.symmetric, thin: opts.thin, surface,
          regions: editedRegions(opts.regions, parsed.regions),
        },
        axisExpr, profileText, scope.exprs,
      ),
    };
  }
  if (parsed.feature === 'helix') {
    const opts = spec.edit?.helix;
    if (!opts
      || !validValueExprOrNull(opts.radius, { positive: true })
      || !validValueExprOrNull(opts.endRadius, { positive: true })
      || !validValueExprOrNull(opts.pitch, { nonzero: true })
      || !validValueExprOrNull(opts.turns, { positive: true })
      || !validValueExprOrNull(opts.height, { positive: true })
      || !validValueExprOrNull(opts.startOffset)
      || !validValueExprOrNull(opts.endOffset)) {
      return { error: 'malformed helix edit spec' };
    }
    let sourceExpr = parsed.sourceText;
    if (opts.source !== undefined) {
      if ((opts.source.kind === 'edge' || opts.source.kind === 'face') && spec.parts.length !== 1) {
        return { error: 'malformed helix edit spec: a re-picked source is exactly one part' };
      }
      const source = Directions.validate(opts.source, spec, 'source');
      if ('error' in source) {
        return { error: `malformed helix edit spec: ${source.error}` };
      }
      if (source.kind === 'standard-plane' || source.kind === 'plane') {
        return { error: 'malformed helix edit spec: a helix source is an axis or a face, not a plane' };
      }
      sourceExpr = renderHelixSourceExpr(source, spec.parts, varFor);
    } else if (spec.parts.length > 0) {
      return { error: 'malformed helix edit spec: selector parts without a re-sourced source' };
    }
    return { statement: renderHelixStatement(opts, sourceExpr) };
  }
  if (parsed.feature === 'loft') {
    const opts = spec.edit?.loft;
    if (!opts || !validEditOp(opts.op) || !validEditThin(opts.thin)
      || (opts.surface !== undefined && typeof opts.surface !== 'boolean')
      || !validEditCondition(opts.startCondition, kept) || !validEditCondition(opts.endCondition, kept)) {
      return { error: 'malformed loft edit spec' };
    }
    const surface = opts.surface === true;
    const shape = SurfaceProfiles.shapeError({ surface, curvesProfile: false, scoped: (opts.scope?.length ?? 0) > 0 });
    if (shape) {
      return { error: `malformed loft edit spec: ${shape}` };
    }
    const sources = resolveLoftSources(parsed, spec, varFor);
    if ('error' in sources) {
      return sources;
    }
    const connections = renderLoftConnections(opts.connections, sources.profileExprs.length, varFor, parsed);
    if ('error' in connections) {
      return connections;
    }
    // The guides⊕thin exclusion holds for the statement being WRITTEN — the
    // edited guide list when one rides the spec, not the stale parsed one; a
    // surface writes no thin walls.
    if (sources.guideExprs.length > 0 && opts.thin && !surface) {
      return { error: 'loft guides cannot be combined with thin walls' };
    }
    // A surface writes no scope: the statement's own goes with the solid it was.
    const scope = surface ? { exprs: [] } : resolveEditedScopeExprs(spec, 'loft', opts.scope, parsed.scopeTexts, varFor);
    if ('error' in scope) {
      return scope;
    }
    return {
      statement: renderLoftStatement(
        { op: opts.op, thin: opts.thin, surface, startCondition: opts.startCondition, endCondition: opts.endCondition },
        sources.profileExprs,
        sources.guideExprs,
        scope.exprs,
        connections.args,
      ),
    };
  }
  if (parsed.feature === 'sketch') {
    const target = spec.edit?.sketch?.target;
    let targetExpr: string;
    if (target?.kind === 'standard') {
      if (target.plane !== 'xy' && target.plane !== 'xz' && target.plane !== 'yz') {
        return { error: 'malformed sketch edit spec: bad standard plane' };
      }
      if (spec.parts.length > 0) {
        return { error: 'malformed sketch edit spec: selector parts on a standard-plane target' };
      }
      targetExpr = `'${target.plane}'`;
    } else if (target?.kind === 'plane') {
      if (!isPlaneProducer(spec as ApplyFeatureEditSpec, target.producer)) {
        return { error: 'malformed sketch edit spec: the target references a non-plane producer' };
      }
      if (spec.parts.length > 0) {
        return { error: 'malformed sketch edit spec: selector parts on a plane-feature target' };
      }
      targetExpr = varFor(target.producer) ?? spec.producers[target.producer].nameHint ?? 'p';
    } else if (target?.kind === 'selector') {
      // The target argument is ONE SceneObject — a multi-part selection has
      // no single-expression rendering.
      if (spec.parts.length !== 1) {
        return { error: 'malformed sketch edit spec: a re-picked target is exactly one part' };
      }
      const part = spec.parts[0];
      targetExpr = renderSelectorPartExpr(part, part.producer === null ? null : varFor(part.producer), varFor);
    } else {
      return { error: 'malformed sketch edit spec' };
    }
    return {
      statement: `sketch(${targetExpr}, ${parsed.bodyText}${parsed.solvedText ? `, ${parsed.solvedText}` : ''})`,
    };
  }
  if (parsed.feature === 'repeat') {
    return renderEditedRepeat(parsed, spec, varFor);
  }
  if (parsed.feature === 'copy') {
    return renderEditedCopy(parsed, spec, varFor);
  }
  if (parsed.feature === 'mirror') {
    return renderEditedMirror(parsed, spec, varFor);
  }
  if (parsed.feature === 'rotate') {
    return renderEditedRotate(parsed, spec, varFor);
  }
  if (parsed.feature === 'translate') {
    return renderEditedTranslate(parsed, spec, varFor);
  }
  if (parsed.feature === 'split') {
    return renderEditedSplit(parsed, spec, varFor);
  }
  if (parsed.feature === 'boolean') {
    return renderEditedBoolean(parsed, spec, varFor);
  }
  if (parsed.feature === 'color') {
    return renderEditedColor(parsed, spec, varFor);
  }
  if (parsed.feature === 'plane') {
    return renderEditedPlane(parsed, spec, varFor);
  }
  if (parsed.feature === 'intersection-curve') {
    return renderEditedIntersectionCurve(parsed, spec, varFor);
  }
  if (parsed.feature === 'projected-curve') {
    return renderEditedProjectedCurve(parsed, spec, varFor);
  }
  if (parsed.feature === 'offset-curve') {
    return renderEditedOffsetCurve(parsed, spec, varFor);
  }
  if (parsed.feature === 'offset-surface') {
    return renderEditedOffsetSurface(parsed, spec, varFor);
  }
  if (parsed.feature === 'fill') {
    return renderEditedFill(parsed, spec, varFor);
  }
  if (parsed.feature === 'delete-face') {
    return renderEditedDeleteFace(parsed, spec, varFor);
  }
  if (parsed.feature === 'bridge') {
    return renderEditedBridge(parsed, spec, varFor);
  }
  if (parsed.feature === 'sheet-metal-rules') {
    const rules = spec.edit?.sheetMetalRules;
    const refusal = sheetMetalRulesError(rules);
    if (refusal || spec.producers.length > 0 || spec.parts.length > 0) {
      return { error: `malformed sheet metal rules edit spec${refusal ? `: ${refusal}` : ''}` };
    }
    return { statement: renderSheetMetalRulesStatement(rules!) };
  }
  if (parsed.feature === COMPOSITE_CURVE_FEATURE) {
    return renderEditedCompositeCurve(parsed, spec, varFor);
  }
  if (parsed.feature === 'thicken') {
    return renderEditedThicken(parsed, spec, varFor);
  }
  if (parsed.feature === 'tab') {
    return renderEditedTab(parsed, spec, varFor);
  }
  if (parsed.feature === 'flange') {
    return renderEditedFlange(parsed, spec, varFor);
  }
  if (parsed.feature === 'contour-flange') {
    return renderEditedContourFlange(parsed, spec, varFor);
  }
  if (parsed.feature === 'lofted-flange') {
    return renderEditedLoftedFlange(parsed, spec, varFor);
  }
  if (parsed.feature === 'bend') {
    return renderEditedBend(parsed, spec, varFor);
  }
  if (parsed.feature === 'jog') {
    return renderEditedJog(parsed, spec, varFor);
  }
  if (parsed.feature === 'hem') {
    return renderEditedHem(parsed, spec, varFor);
  }
  if (parsed.feature === 'cutout') {
    return renderEditedCutout(parsed, spec, varFor);
  }
  if (parsed.feature === 'unbend') {
    return renderEditedUnbend(parsed, spec, varFor);
  }
  if (parsed.feature === 'rebend') {
    return renderEditedRebend(parsed, spec, varFor);
  }
  if (parsed.feature === 'text') {
    const opts = spec.edit?.text;
    if (!validTextStatementOptions(opts, kept)) {
      return { error: 'malformed text edit spec' };
    }
    if (textLiteralBlank(opts.text)) {
      return { error: 'the text string is empty' };
    }
    // The path argument: the statement's own text stands unless the dialog
    // re-picked a geometry (the single folded part, a bare variable) or
    // dropped the path outright.
    const pathField = spec.edit!.text!.path;
    let pathExpr: string | null;
    if (pathField === undefined) {
      pathExpr = parsed.pathText;
    } else if (pathField.kind === 'none') {
      pathExpr = null;
    } else {
      if (spec.parts.length !== 1) {
        return { error: 'a re-picked text path is exactly one geometry' };
      }
      const part = spec.parts[0];
      pathExpr = renderSelectorPartExpr(part, part.producer === null ? null : varFor(part.producer), varFor);
    }
    if (pathExpr === null && textOptionsNeedPath(opts)) {
      return { error: 'the distributed alignments, offset, start-at and flip only apply to text following a path' };
    }
    return { statement: renderTextStatement(opts, pathExpr, parsed.fontOptionsText) };
  }
  if (parsed.feature === 'project') {
    // No value slot: the args are the whole statement — the edited expression
    // row, the re-picked selector parts, or the statement's own list — under
    // the statement's own callee.
    return { statement: `${parsed.op}(${editedSelectorArgs(spec, parsed.argsText, varFor)})` };
  }
  if (parsed.feature === 'connector') {
    const opts = spec.edit?.connector;
    if (!opts || typeof opts.name !== 'string' || !CONNECTOR_NAME.test(opts.name)
      || !validConnectorRotate(opts.rotate ?? undefined, kept)
      || !validConnectorAnchor(opts.anchor)
      || !validConnectorOffset(opts.offset ?? undefined)) {
      return { error: 'malformed connector edit spec' };
    }
    const args = editedSelectorArgs(spec, parsed.argsText, varFor);
    if (!args) {
      return { error: 'the connector needs its source — pick a face or edge' };
    }
    // Only re-picked parts need the anchor appended (they render the bare
    // accessor, exactly like the create path); the expression row and the
    // statement's own text already spell it out.
    const repicked = !spec.rawArgs?.trim() && spec.parts.length > 0;
    const anchor = repicked ? renderConnectorAnchorSuffix(opts.anchor) : '';
    const chain = renderConnectorChain({
      rotate: opts.rotate ?? undefined,
      offset: opts.offset ?? undefined,
    });
    return { statement: `connector('${opts.name}', ${args}${anchor})${chain}` };
  }
  if (!validValueExpr(spec.value, { nonzero: true })) {
    return { error: `the ${parsed.feature} value must be a nonzero number or expression` };
  }
  if (parsed.feature === 'offset') {
    // An edit spec without offset options keeps the statement's own toggle.
    const offset = spec.offset ?? { close: parsed.close };
    if (typeof offset.close !== 'boolean') {
      return { error: 'malformed offset edit spec' };
    }
    return {
      statement: renderOffsetStatement(spec.value, editedSelectorArgs(spec, parsed.argsText, varFor), offset),
    };
  }
  let joinChain = '';
  if (parsed.feature === 'shell') {
    // An edit spec without shell options keeps the statement's own join type;
    // the statement's own expression passes whatever its text, typed text is
    // checked as a number row's is.
    const joinType = spec.edit?.shell?.joinType ?? parsed.joinType;
    if (!validShellJoin(joinType, kept)) {
      return { error: 'malformed shell edit spec' };
    }
    joinChain = renderShellJoinChain(joinType);
  }
  let valueArgs = formatValue(spec.value);
  if (parsed.feature === 'chamfer') {
    // An edit spec without chamfer options keeps the statement's own second
    // value; explicit options replace it (null returns to equal distance).
    const chamfer = spec.edit?.chamfer ?? { distance2: parsed.distance2, isAngle: parsed.isAngle };
    if (!validChamferOptions(chamfer)) {
      return { error: 'malformed chamfer edit spec' };
    }
    valueArgs = renderChamferValueArgs(spec.value, chamfer);
  }
  const args = editedSelectorArgs(spec, parsed.argsText, varFor);
  return {
    statement: args
      ? `${parsed.feature}(${valueArgs}, ${args})${joinChain}`
      : `${parsed.feature}(${valueArgs})${joinChain}`,
  };
}
