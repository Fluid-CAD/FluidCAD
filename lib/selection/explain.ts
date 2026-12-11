import { SceneObject } from "../common/scene-object.js";
import { Edge } from "../common/edge.js";
import { Face } from "../common/face.js";
import { EdgeProps } from "../oc/edge-props.js";
import { FaceProps } from "../oc/face-props.js";
import { FaceOps } from "../oc/face-ops.js";
import { FaceQuery } from "../oc/face-query.js";
import { BucketHit, BucketRecord, SelectionIndex } from "./selection-index.js";
import { attributePick, inPartScope, pickPartScope, PickAttribution } from "./attribution.js";
import {
  BucketArguments, canBindProducer, checkBindable, producerBinding, producerFeatureType, synthesizeSelectors, SelectorChain,
  SelectorPart, StatementBindable,
} from "./synthesis.js";
import { isSolidReshaper, offSolidPart, offSolidRefusal } from "../common/operand-check.js";
import {
  ApplyFeatureEditSpec,
  ApplyFeatureKind,
  ApplyFeatureSynthesis,
  CONNECTOR_NAME_PATTERN,
  MEMBER_NAME_PATTERN,
  ExplainResult,
  PickChain,
  PickDescriptors,
  PickExplanation,
  PickRef,
  PickSubRef,
  ProducerBindable,
  ProducerNamer,
  SelectionScene,
  SynthesizeOptions,
  nameHintFor,
  connectorRotateActive,
  renderConnectorAdjustments,
  renderConnectorAnchorSuffix,
} from "./types.js";
import { Part } from "../features/part.js";
import { SplitCutSource } from "../features/split-cutter.js";
import { mmTol } from "../units/tolerance.js";
import { SubShapeLineage } from "../helpers/sub-shape-lineage.js";

/**
 * Read-only attribution report for a set of picks: which feature bucket each
 * pick belongs to and the expression that names it. Backs the
 * `/api/selection/explain` endpoint and the attribution regression tests.
 */
export function explainSelection(scene: SelectionScene, refs: PickRef[]): ExplainResult {
  const index = new SelectionIndex(scene);
  try {
    return { picks: refs.map(ref => explainPick(scene, index, ref)) };
  } finally {
    index.dispose();
  }
}

/**
 * Synthesize the code edit for applying a feature to the picked edges and
 * faces: oracle-verified selector parts plus the producer call sites the
 * transform must bind. `fillet`/`chamfer` take edges (a face pick fillets all
 * of the face's edges), `shell` takes the faces to remove, `sketch` takes
 * exactly one face and no numeric value, `plane` takes exactly one face or
 * edge (a plane base) and no numeric value, `project` takes any mix of edges
 * and faces — each pick is one projected source — and no numeric value.
 * Tangent chains (right-click "Select
 * with tangents") arrive as seed + expanded members and synthesize
 * `.withTangents()` selectors. The result carries the winning argument list
 * plus up to three verified alternative renderings for the UI's expression
 * dropdown. Returns a structured refusal (with the failing pick) when the
 * selection can't be expressed safely.
 */
export function synthesizeApplyFeature(
  scene: SelectionScene,
  refs: PickRef[],
  feature: ApplyFeatureKind,
  value?: number | string,
  chains: PickChain[] = [],
  options: SynthesizeOptions = {},
): ApplyFeatureSynthesis {
  if (refs.length === 0 && chains.length === 0) {
    return { ok: false, reason: 'nothing selected' };
  }
  if (feature === 'sketch') {
    if (chains.length > 0 || refs.length !== 1 || refs[0].sub.type !== 'face') {
      return {
        ok: false,
        reason: 'sketch needs a single face — pick exactly one face',
        pick: refs[0],
      };
    }
  }
  if (feature === 'plane') {
    // Each synthesis call names ONE plane base: a single face or edge.
    if (chains.length > 0 || refs.length !== 1) {
      return {
        ok: false,
        reason: 'a plane base is a single face or edge — pick exactly one',
        pick: refs[0],
      };
    }
  }
  if (feature === 'extrude') {
    // The pick is extrude's up-to-face target: a single face.
    if (chains.length > 0 || refs.length !== 1 || refs[0].sub.type !== 'face') {
      return {
        ok: false,
        reason: 'extrude extends up to a single face — pick exactly one face',
        pick: refs[0],
      };
    }
  }
  if (feature === 'sweep') {
    // The picks describe the sweep path: a wire built from edges.
    const face = [...refs, ...chains.flatMap(c => c.members)].find(r => r.sub.type !== 'edge');
    if (face) {
      return { ok: false, reason: 'a sweep path takes edges — pick edges only', pick: face };
    }
  }
  if (feature === 'revolve') {
    // The pick is the revolve axis: axis() extracts it from a single edge.
    if (chains.length > 0 || refs.length !== 1 || refs[0].sub.type !== 'edge') {
      return {
        ok: false,
        reason: 'a revolve axis is a single edge — pick exactly one edge',
        pick: refs[0],
      };
    }
  }
  if (feature === 'loft') {
    // Each pick is one loft profile: a face selection.
    const edge = [...refs, ...chains.flatMap(c => c.members)].find(r => r.sub.type !== 'face');
    if (edge) {
      return { ok: false, reason: 'a loft profile is a face — pick faces only', pick: edge };
    }
  }
  if (feature === 'wrap') {
    // The pick is wrap's target: the single face the sketch wraps onto.
    if (chains.length > 0 || refs.length !== 1 || refs[0].sub.type !== 'face') {
      return {
        ok: false,
        reason: 'wrap targets a single face — pick exactly one face',
        pick: refs[0],
      };
    }
  }
  if (feature === 'color') {
    // The picks are the faces to paint — a colour reads a selection's faces
    // and nothing else, so an edge pick would paint nothing.
    const edge = [...refs, ...chains.flatMap(c => c.members)].find(r => r.sub.type !== 'face');
    if (edge) {
      return { ok: false, reason: 'a colour paints faces — pick faces only', pick: edge };
    }
  }
  if (feature === 'intersection-curve') {
    // The picks are the faces one side of the intersection reads: each a
    // face of a solid or a surface.
    const edge = pickOutsideRow([...refs, ...chains.flatMap(c => c.members)], ['face']);
    if (edge) {
      return { ok: false, reason: 'intersect takes faces — pick faces only', pick: edge };
    }
  }
  if (feature === 'projected-curve') {
    // The picks are one row of the projection: the edges of its source
    // curves, or the faces of its target — one kind per row.
    const odd = pickOutsideRow([...refs, ...chains.flatMap(c => c.members)], ['edge', 'face']);
    if (odd) {
      return {
        ok: false,
        reason: 'project takes edges for its curves and faces for its target — pick one kind per row',
        pick: odd,
      };
    }
  }
  if (feature === 'offset-curve') {
    // The picks are one row of the offset curve: the edges of the curves
    // it runs beside, or the faces of { on } — one kind per row.
    const odd = pickOutsideRow([...refs, ...chains.flatMap(c => c.members)], ['edge', 'face']);
    if (odd) {
      return {
        ok: false,
        reason: 'offset takes edges for its curves and faces for { on } — pick one kind per row',
        pick: odd,
      };
    }
  }
  if (feature === 'curve') {
    // The picks are pieces of the composite curve: edges of a solid or a
    // surface. A sketch or a curve object is a whole-object pick, written
    // as its variable, and never comes through here.
    const face = pickOutsideRow([...refs, ...chains.flatMap(c => c.members)], ['edge']);
    if (face) {
      return { ok: false, reason: 'curve takes edges — pick edges only', pick: face };
    }
  }
  if (feature === 'thicken') {
    // The picks are the faces of a solid to thicken. A face of a surface is
    // a whole-object pick, written as the surface's variable, and never
    // comes through here.
    const edge = pickOutsideRow([...refs, ...chains.flatMap(c => c.members)], ['face']);
    if (edge) {
      return { ok: false, reason: 'thicken takes faces — pick faces only', pick: edge };
    }
  }
  if (feature === 'offset-surface') {
    // The picks are the faces of a solid to offset. A face of a surface is
    // a whole-object pick, written as the surface's variable, and never
    // comes through here.
    const edge = pickOutsideRow([...refs, ...chains.flatMap(c => c.members)], ['face']);
    if (edge) {
      return { ok: false, reason: 'offset takes faces — pick faces only', pick: edge };
    }
  }
  if (feature === 'delete-face') {
    // The picks are the faces to delete, one by one: never a whole surface
    // (deleting every face of a body is refused), so a face of a surface
    // comes through here as a face.
    const edge = pickOutsideRow([...refs, ...chains.flatMap(c => c.members)], ['face']);
    if (edge) {
      return { ok: false, reason: 'deleteFace takes faces — pick faces only', pick: edge };
    }
  }
  if (feature === 'fill') {
    // The picks are one row of the fill: the edges of its boundary or of
    // its guides, or the faces to be continuous with — one kind per row. A
    // sketch or a curve object is a whole-object pick, written as its
    // variable, and a guide vertex is written by the point synthesis
    // (`VertexPointSynthesizer`); neither comes through here.
    const odd = pickOutsideRow([...refs, ...chains.flatMap(c => c.members)], ['edge', 'face']);
    if (odd) {
      return {
        ok: false,
        reason: 'fill takes edges for its boundary and guides and faces for its adjacent faces — pick one kind per row',
        pick: odd,
      };
    }
  }
  if (feature === 'flange') {
    // The picks are the edges a flange grows from — or narrow faces standing
    // for them — on the solid of a sheet metal part, synthesized together so
    // a whole outline is named by its bucket.
    const odd = [...refs, ...chains.flatMap(c => c.members)].find(r => r.sub.type !== 'edge' && r.sub.type !== 'face');
    if (odd) {
      return { ok: false, reason: 'a flange grows from edges of a wall — pick edges or narrow faces only', pick: odd };
    }
  }
  if (feature === 'bridge') {
    // The pick is one end of the bridge: the start or the end of a single
    // edge, its accessor the anchor the dialog took. A vertex is written by
    // the point synthesis (`VertexPointSynthesizer`), not here.
    if (chains.length > 0 || refs.length !== 1 || refs[0].sub.type !== 'edge') {
      return {
        ok: false,
        reason: 'a bridge end is the start or the end of one edge — pick exactly one edge',
        pick: refs[0],
      };
    }
    const anchor = options.connector?.anchor;
    if (anchor && anchor.kind !== 'start' && anchor.kind !== 'end') {
      return {
        ok: false,
        reason: 'a bridge end is the start or the end of an edge, not a point along it',
        pick: refs[0],
      };
    }
  }
  if (feature === 'helix') {
    // The helix source is a single edge — its axis, via axis() — or a single
    // cylindrical/conical face, which supplies the frame directly.
    if (chains.length > 0 || refs.length !== 1
      || (refs[0].sub.type !== 'edge' && refs[0].sub.type !== 'face')) {
      return {
        ok: false,
        reason: 'a helix source is a single edge (axis) or face — pick exactly one',
        pick: refs[0],
      };
    }
  }
  if (feature === 'connector') {
    // The pick is the connector's source geometry: a single face or edge
    // (the frame derives from exactly one shape). The connector's name rides
    // the `value` channel.
    if (chains.length > 0 || refs.length !== 1) {
      return {
        ok: false,
        reason: 'a connector attaches to a single face or edge — pick exactly one',
        pick: refs[0],
      };
    }
    if (typeof value !== 'string' || !CONNECTOR_NAME_PATTERN.test(value)) {
      return {
        ok: false,
        reason: "a connector needs a name — a plain identifier like 'topLeft'",
      };
    }
    const anchor = options.connector?.anchor;
    if (anchor && anchor.kind !== 'center' && refs[0].sub.type !== 'edge') {
      return {
        ok: false,
        reason: `${anchor.kind === 'offset' ? 'an offset anchor' : `${anchor.kind}()`} needs an edge — a face only supports its center`,
        pick: refs[0],
      };
    }
  }
  if (feature === 'hole') {
    // The pick is one hole placement: a single face or edge whose anchor
    // point (`.center()` etc.) the hole starts from.
    if (chains.length > 0 || refs.length !== 1) {
      return {
        ok: false,
        reason: 'a hole placement is a single face or a round edge — pick exactly one',
        pick: refs[0],
      };
    }
    const anchor = options.connector?.anchor;
    if (anchor && anchor.kind !== 'center' && refs[0].sub.type !== 'edge') {
      return {
        ok: false,
        reason: `${anchor.kind === 'offset' ? 'an offset anchor' : `${anchor.kind}()`} needs an edge — a face only supports its center`,
        pick: refs[0],
      };
    }
  }
  if (feature === 'expose') {
    // The pick is the exposure's source geometry: a single face or edge.
    // The exposure's name rides the `value` channel.
    if (chains.length > 0 || refs.length !== 1) {
      return {
        ok: false,
        reason: 'an exposure publishes a single face or edge — pick exactly one',
        pick: refs[0],
      };
    }
    if (typeof value !== 'string' || !MEMBER_NAME_PATTERN.test(value)) {
      return {
        ok: false,
        reason: "an exposure needs a name — a plain identifier like 'profile'",
      };
    }
  }

  const index = new SelectionIndex(scene);
  try {
    // Chain members are routed through their chain, never as free picks.
    const chained = new Set(chains.flatMap(c => c.members.map(refKey)));
    const freeRefs = refs.filter(r => !chained.has(refKey(r)));
    const attributions = freeRefs.map(ref => attributePick(scene, index, ref));
    // sketch() and plane() only extract the plane from their face argument,
    // so a face reshaped by later features may still be named by its
    // classified ancestor's accessor — re-home the pick before synthesis
    // routes it to a geometric select(). Every other feature uses the face
    // itself, where the ancestor accessor would resolve to geometry the final
    // solid lost. (Edge picks pass through: the re-home is face-only.)
    const stmtBindable = makeStatementBindable(options.bindable);
    if (feature === 'sketch' || feature === 'plane') {
      for (let i = 0; i < attributions.length; i++) {
        attributions[i] = rehomePlaneFacePick(scene, index, attributions[i], stmtBindable);
      }
    }
    // Extrude's up-to-face target only reads the picked face's underlying
    // surface — plane/cylinder/cone targets are resized to the infinite
    // surface before splitting — so the same re-home applies with surface
    // identity in place of coplanarity.
    if (feature === 'extrude') {
      for (let i = 0; i < attributions.length; i++) {
        attributions[i] = rehomeSurfaceFacePick(scene, index, attributions[i], stmtBindable);
      }
    }
    const chainInputs: SelectorChain[] = chains.map(c => ({
      seed: attributePick(scene, index, c.seed),
      members: c.members.map(m => attributePick(scene, index, m)),
      kind: c.kind ?? 'tangent',
    }));
    // A tool that reshapes solids takes a solid's edges and faces only: its
    // build refuses a surface's and finds no solid to reshape at a curve's
    // edge. Either pick is refused here, in the build's words for a
    // selection off a solid, before a statement is written.
    if (isSolidReshaper(feature)) {
      for (const attr of [...attributions, ...chainInputs.flatMap(c => c.members)]) {
        const part = attr.ref.sub.type;
        const given = attr.solidShape && part !== 'vertex' ? offSolidPart(attr.solidShape, part) : null;
        if (given) {
          return { ok: false, reason: offSolidRefusal(feature, given).diagnostic, pick: attr.ref };
        }
      }
    }
    // A flange grows from a wall of a solid: a surface's or a curve's edge is no wall's.
    if (feature === 'flange') {
      for (const attr of [...attributions, ...chainInputs.flatMap(c => c.members)]) {
        const part = attr.ref.sub.type;
        const given = attr.solidShape && part !== 'vertex' ? offSolidPart(attr.solidShape, part) : null;
        if (given) {
          return { ok: false, reason: `a flange grows from a wall of a sheet metal part, not from a ${given}`, pick: attr.ref };
        }
      }
    }

    // Sketch and plane name a plane/reference, not geometry — prefer the
    // compact index form over induced filters with baked-in constants.
    // A flange's edges are named by index too: the edge of a wall, not a geometric rule that finds it.
    const synthesis = synthesizeSelectors(
      scene, index, attributions, chainInputs, options.params ?? [],
      feature === 'sketch' || feature === 'plane' || feature === 'flange', stmtBindable,
    );
    if (synthesis.ok === false) {
      return { ok: false, reason: synthesis.reason, pick: synthesis.pick };
    }

    // Anchor-only entries ride the producers list with bind: false — they
    // locate the insertion scope when no producer variable is bound.
    const located = synthesis.producers.map(p => ({ feature: p, bind: true }));
    if (synthesis.anchor) {
      located.push({ feature: synthesis.anchor, bind: false });
    }

    const filePaths = new Set(
      located.map(l => l.feature.getSourceLocation()!.filePath),
    );
    if (filePaths.size > 1) {
      return { ok: false, reason: 'the picked edges come from features in different files' };
    }

    const winners = synthesis.groups.map(g => g.winner);
    const flatSurface = feature === 'split' ? flatSurfaceCutRefusal(scene, attributions, winners) : null;
    if (flatSurface) {
      return flatSurface;
    }
    const featureTypeOf = (producer: SceneObject) => producerFeatureType(producer, winners);
    const names = allocateNames(synthesis.producers, options.namer, featureTypeOf);
    const renderParts = (parts: SelectorPart[]) =>
      parts.map(part => renderPartArgs(part, names)).join(', ');

    // A connector statement lands inside the enclosing part() callback body,
    // so the spec carries that call site; the name (validated above) rides
    // the payload rather than `value`. Duplicate names are refused here so
    // the UI hears about it before any code is written.
    let connectorPayload: ApplyFeatureEditSpec['connector'];
    if (feature === 'connector') {
      const owner = attributions[0]?.solidOwner ?? null;
      const enclosing = owner ? scene.findEnclosingPart(owner) : null;
      if (!enclosing) {
        return {
          ok: false,
          reason: 'connectors attach to geometry inside a part() block — wrap the feature statements in part(...)',
          pick: refs[0],
        };
      }
      const name = value as string;
      const connectorOpts = options.connector;
      const rotate = connectorOpts?.rotate;
      const adjustments = {
        ...(connectorOpts?.anchor ? { anchor: connectorOpts.anchor } : {}),
        ...(connectorRotateActive(rotate) ? { rotate: { axis: rotate.axis, angle: rotate.angle } } : {}),
        ...(connectorOpts?.offset && connectorOpts.offset.some(v => v !== 0)
          ? { offset: connectorOpts.offset } : {}),
      };

      const partLoc = enclosing.getSourceLocation();
      if (!partLoc) {
        return { ok: false, reason: 'the enclosing part() has no source location — re-render and try again' };
      }
      if (partLoc.filePath !== filePaths.values().next().value) {
        // e.g. geometry from a part factory imported into this file — the
        // statement would land in a body the current buffer doesn't hold.
        return { ok: false, reason: 'the enclosing part() lives in a different file than the picked geometry' };
      }
      // An edit re-picking its source keeps its own registration — only a
      // sibling (before or after the edited statement) is a clash. Declared
      // connectors only: the edited seed's copies carry its name.
      const clash = enclosing instanceof Part
        && enclosing.getDeclaredConnectors().some(c => c.connectorName === name && c !== scene.editedStatement);
      if (clash) {
        return {
          ok: false,
          reason: `the part already has a connector named "${name}" — pick a different name`,
        };
      }
      connectorPayload = {
        name,
        part: { line: partLoc.line, column: partLoc.column },
        ...adjustments,
      };
    }

    // An exposure lands inside the enclosing part() body exactly like a
    // connector — same call-site payload, same refusals — minus the frame
    // adjustments (an exposure has no anchor/rotate/offset).
    let exposePayload: ApplyFeatureEditSpec['expose'];
    if (feature === 'expose') {
      const owner = attributions[0]?.solidOwner ?? null;
      const enclosing = owner ? scene.findEnclosingPart(owner) : null;
      if (!enclosing) {
        return {
          ok: false,
          reason: 'exposures publish geometry inside a part() block — wrap the feature statements in part(...)',
          pick: refs[0],
        };
      }
      const name = value as string;
      const partLoc = enclosing.getSourceLocation();
      if (!partLoc) {
        return { ok: false, reason: 'the enclosing part() has no source location — re-render and try again' };
      }
      if (partLoc.filePath !== filePaths.values().next().value) {
        return { ok: false, reason: 'the enclosing part() lives in a different file than the picked geometry' };
      }
      if (enclosing instanceof Part && enclosing.getNamedExposures()[name]) {
        return {
          ok: false,
          reason: `the part already exposes "${name}" — pick a different name`,
        };
      }
      exposePayload = {
        name,
        part: { line: partLoc.line, column: partLoc.column },
      };
    }

    // A hole anchor reports the enclosing part() (when there is one) so the
    // route can turn the pick into a named connector inside it; outside a
    // part the bare anchor expression is the placement.
    let holePayload: ApplyFeatureEditSpec['hole'];
    if (feature === 'hole') {
      const owner = attributions[0]?.solidOwner ?? null;
      const enclosing = owner ? scene.findEnclosingPart(owner) : null;
      const partLoc = enclosing?.getSourceLocation() ?? null;
      const samePartFile = partLoc !== null && partLoc.filePath === filePaths.values().next().value;
      holePayload = {
        ...(options.connector?.anchor ? { anchor: options.connector.anchor } : {}),
        ...(partLoc && samePartFile ? { part: { line: partLoc.line, column: partLoc.column } } : {}),
      };
    }

    const spec: ApplyFeatureEditSpec = {
      feature,
      ...(feature === 'sketch' || feature === 'extrude' || feature === 'sweep' || feature === 'loft'
        || feature === 'plane' || feature === 'revolve' || feature === 'wrap' || feature === 'helix'
        || feature === 'project' || feature === 'connector' || feature === 'expose' || feature === 'hole'
        || feature === 'color' || feature === 'intersection-curve' || feature === 'projected-curve'
        || feature === 'offset-curve' || feature === 'bridge' || feature === 'curve' || feature === 'thicken'
        || feature === 'offset-surface' || feature === 'fill' || feature === 'delete-face' || feature === 'flange'
        ? {} : { value }),
      ...(connectorPayload ? { connector: connectorPayload } : {}),
      ...(exposePayload ? { expose: exposePayload } : {}),
      ...(holePayload ? { hole: holePayload } : {}),
      filePath: filePaths.values().next().value!,
      producers: located.map(l => {
        const loc = l.feature.getSourceLocation()!;
        return {
          line: loc.line,
          column: loc.column,
          featureType: featureTypeOf(l.feature),
          nameHint: nameHintFor(l.feature.getType()),
          bind: l.bind,
        };
      }),
      parts: winners.map(part => ({
        producer: part.producer ? synthesis.producers.indexOf(part.producer) : null,
        accessor: part.accessor,
        indices: part.indices,
        filterArgs: part.filterArgs,
        refs: part.refs && part.refs.length > 0
          ? part.refs.map(ref => synthesis.producers.indexOf(ref))
          : null,
      })),
      imports: collectImports(winners),
    };

    // The anchor suffix rides the args so the expression row shows (and can
    // edit) the full source expression, e.g. `e.endFaces().center()`.
    const anchorSuffix = feature === 'connector' || feature === 'hole' || feature === 'bridge'
      ? renderConnectorAnchorSuffix(options.connector?.anchor)
      : '';

    // Statement-level alternatives: vary one group at a time, in group order,
    // walking each group's verified runner-ups. A runner-up referencing a
    // producer no winner bound has no variable name to render with (and
    // binding one just in case would cost the applied edit an unused const)
    // — skip it.
    const args = renderParts(winners) + anchorSuffix;
    const alternatives: string[] = [];
    for (let i = 0; i < synthesis.groups.length && alternatives.length < 3; i++) {
      for (const alt of synthesis.groups[i].alternatives) {
        if (alternatives.length >= 3) {
          break;
        }
        if ((alt.refs ?? []).some(ref => !names.has(ref))) {
          continue;
        }
        const variant = [...winners];
        variant[i] = alt;
        alternatives.push(renderParts(variant) + anchorSuffix);
      }
    }

    return {
      ok: true,
      spec,
      preview: renderPreview(feature, value, args, options),
      args,
      alternatives,
    };
  } finally {
    index.dispose();
  }
}

/**
 * The first pick of one operand row that does not belong in it: not of a
 * kind the row's tool takes, or not of the kind the row's first pick is. A
 * curve or surface operand's row is synthesized on its own, edges for a
 * curve row and faces for a surface row, never both.
 */
function pickOutsideRow(members: PickRef[], takes: readonly PickSubRef['type'][]): PickRef | undefined {
  const kind = members[0]?.sub.type;
  return members.find(member => !takes.includes(member.sub.type) || member.sub.type !== kind);
}

function refKey(ref: PickRef): string {
  return `${ref.shapeId}:${ref.sub.type}:${ref.sub.index}`;
}

/** Angular half of the coplanar test — unit: dimensionless; the linear half is mmTol(1e-6). */
const REHOME_PLANE_TOLERANCE = 1e-6;

/**
 * Re-home a face pick to a classified stand-in for plane-only consumers.
 * A face reshaped by later features belongs to no bucket, so synthesis falls
 * back to a geometric select(); but sketch() never touches the face's
 * geometry — only the plane it lies on — and any stand-in face on that same
 * plane names the plane just as well. The lineage ancestor is preferred
 * when history recorded one; otherwise the classified face buckets are
 * scanned for a coplanar member (latest feature first, mirroring the
 * attribution preference order). Both routes require a stand-in candidate
 * ({@link isStandInBucket}) and coplanarity with a same-side normal;
 * anything else keeps the original attribution (and its select()
 * fallback).
 *
 * A stand-in is judged by the faces it stands for now ({@link
 * standsMatching}), since that is what its accessor resolves to: the
 * pieces a cut left of a face share its plane, so the face stands in for
 * any of them; the walls a fold left of one do not, so that face stands in
 * for none, and the pick is named through the fold's own wall
 * (`jg.fixedWall()`), a bucket of the fold that holds it or its ancestor.
 * A pick that is itself a member of a fold's wall is marked as naming that
 * wall whole (`planeOnly`), the wall being one plane.
 *
 * Both planes are read as a build reads them (`FaceOps.tryGetPlane`), not
 * as a filter names them: the consumer builds on the plane. A pick that is
 * flat for a filter only has no plane to build on, so it keeps its select()
 * and the build says why, rather than landing on a neighbour's plane it
 * only nearly shares.
 */
export function rehomePlaneFacePick(
  scene: SelectionScene,
  index: SelectionIndex,
  attr: PickAttribution,
  stmtBindable?: (feature: SceneObject) => boolean,
): PickAttribution {
  if (!(attr.picked instanceof Face)) {
    return attr;
  }
  const pickedPlane = FaceOps.tryGetPlane(attr.picked);
  if (!pickedPlane) {
    return attr;
  }
  const matches = (member: Face) => {
    const memberPlane = FaceOps.tryGetPlane(member);
    return memberPlane !== null
      && pickedPlane.isCoplanarWith(memberPlane, mmTol(1e-6), REHOME_PLANE_TOLERANCE)
      && pickedPlane.normal.dot(memberPlane.normal) > 0;
  };
  if (attr.producer) {
    // The pick is a bucket's own member. A bucket named whole or not at all (a fold's wall) names the
    // pick's plane whole when every face it resolves to lies on it.
    const bucket = attr.producer.bucket;
    const onePlane = bucket.def.args !== undefined
      && bucket.members.every(member => member instanceof Face && standsMatching(bucket.feature, member, matches));
    return onePlane ? { ...attr, planeOnly: true } : attr;
  }
  const rehomed = rehomeFacePick(scene, index, attr, stmtBindable, matches);
  if (rehomed === attr || rehomed.producer!.bucket.def.args === undefined) {
    return rehomed;
  }
  // A fold's wall stands in whole: every face of it must lie on the pick's plane, not only the pick's ancestor.
  const bucket = rehomed.producer!.bucket;
  return bucket.members.every(member => member instanceof Face && standsMatching(bucket.feature, member, matches))
    ? { ...rehomed, planeOnly: true }
    : attr;
}

/**
 * Whether the faces `member` — a face `feature` built — stands for now all
 * satisfy `matches`: what an accessor naming it resolves to, since a bucket
 * is read as the features since left it. A member a fold has since reshaped
 * into faces on several planes satisfies no one plane.
 */
function standsMatching(feature: SceneObject, member: Face, matches: (face: Face) => boolean): boolean {
  const standing = SubShapeLineage.asTheyStand([member], feature);
  return standing.length > 0 && standing.every(face => face instanceof Face && matches(face));
}

/** Surface types extrude-to-face resolves as the infinite surface, so a
 * same-surface stand-in names the target exactly; every other type is
 * consumed as-trimmed and must keep its select() fallback. */
const RESIZED_TARGET_SURFACES = new Set(['plane', 'cylinder', 'cone']);

/**
 * Re-home extrude's up-to-face pick to a classified stand-in. A face
 * reshaped by later features belongs to no bucket, so synthesis falls back
 * to a geometric select(); but the build only reads the target's underlying
 * surface, and any stand-in face on that same surface — the as-built bore
 * wall a later cross-hole pierced, say — names it just as well. Mirrors
 * `rehomePlaneFacePick` with `FaceQuery.isSameSurface` in place of
 * coplanarity (orientation-free: the resized surface is identical either
 * way).
 */
function rehomeSurfaceFacePick(
  scene: SelectionScene,
  index: SelectionIndex,
  attr: PickAttribution,
  stmtBindable?: (feature: SceneObject) => boolean,
): PickAttribution {
  if (attr.producer || !(attr.picked instanceof Face)) {
    return attr;
  }
  const picked = attr.picked;
  if (!RESIZED_TARGET_SURFACES.has(FaceQuery.getSurfaceType(picked))) {
    return attr;
  }
  return rehomeFacePick(scene, index, attr, stmtBindable, member => FaceQuery.isSameSurface(picked, member));
}

/**
 * The shared re-home: the lineage ancestor when it is a stand-in candidate
 * whose face `matches` the pick, else the first matching member of a
 * candidate bucket in index scan order — latest feature first, specific
 * categories (end/start/side/…) before the rest, so the name mirrors what
 * attribution would have preferred. No match keeps the attribution as is.
 */
function rehomeFacePick(
  scene: SelectionScene,
  index: SelectionIndex,
  attr: PickAttribution,
  stmtBindable: ((feature: SceneObject) => boolean) | undefined,
  matches: (member: Face) => boolean,
): PickAttribution {
  const scope = pickPartScope(scene, attr.solidOwner);
  const ancestor = attr.lineage ? attr.lineage.classified : null;
  const hit = ancestor && isStandInAncestor(scene, index, ancestor, scope, stmtBindable, matches)
    ? ancestor
    : findStandInHit(scene, index, scope, stmtBindable, matches);
  if (!hit) {
    return attr;
  }
  return {
    ...attr,
    picked: hit.bucket.members[hit.index],
    pickedKey: hit.bucket.memberKeys[hit.index],
    producer: hit,
    lineage: null,
  };
}

/**
 * Whether `bucket`'s faces may stand in for a pick in `scope`: a face
 * bucket of a feature declared in that part() scope — the only features
 * whose variables the emitted statement can reach, and whose scope the
 * statement inserts into — that the code transform can bind.
 */
function isStandInBucket(
  scene: SelectionScene,
  index: SelectionIndex,
  bucket: BucketRecord,
  scope: SceneObject | null,
  stmtBindable?: (feature: SceneObject) => boolean,
): boolean {
  return bucket.def.kind === 'face'
    && inPartScope(scene, bucket.feature, scope)
    && canBindProducer(index, bucket.feature, stmtBindable);
}

/**
 * Whether the pick's classified ancestor may stand in for it: the faces it
 * stands for now — the pick among them — all match. The ancestor as built
 * need not: a face a later fold moved is named by the accessor that reads
 * it where it now is.
 */
function isStandInAncestor(
  scene: SelectionScene,
  index: SelectionIndex,
  hit: BucketHit,
  scope: SceneObject | null,
  stmtBindable: ((feature: SceneObject) => boolean) | undefined,
  matches: (member: Face) => boolean,
): boolean {
  if (!isStandInBucket(scene, index, hit.bucket, scope, stmtBindable)) {
    return false;
  }
  const member = hit.bucket.members[hit.index];
  return member instanceof Face && standsMatching(hit.bucket.feature, member, matches);
}

/** First matching face of a stand-in bucket, in index scan order. */
function findStandInHit(
  scene: SelectionScene,
  index: SelectionIndex,
  scope: SceneObject | null,
  stmtBindable: ((feature: SceneObject) => boolean) | undefined,
  matches: (member: Face) => boolean,
): BucketHit | null {
  for (const bucket of index.buckets) {
    if (!isStandInBucket(scene, index, bucket, scope, stmtBindable)) {
      continue;
    }
    for (let i = 0; i < bucket.members.length; i++) {
      const member = bucket.members[i];
      // As built it lies there, and so does every face it stands for now: the accessor resolves to those.
      if (member instanceof Face && matches(member) && standsMatching(bucket.feature, member, matches)) {
        return { bucket, index: i };
      }
    }
  }
  return null;
}

/**
 * One-line statement preview per feature. The transform writes sketch's
 * callback as a real multi-line empty body; the preview stands in for it.
 */
function renderPreview(
  feature: ApplyFeatureKind,
  value: number | string | undefined,
  args: string,
  options: SynthesizeOptions = {},
): string {
  if (feature === 'sketch') {
    return `sketch(${args}, () => { ... })`;
  }
  if (feature === 'extrude') {
    // The args are the target-face selector; the route composes the statement.
    return `extrude(${args})`;
  }
  if (feature === 'sweep') {
    // The args are the path selector; the route composes the full statement.
    return `sweep(${args})`;
  }
  if (feature === 'loft') {
    // The args are one profile's selector; the route composes the statement.
    return `loft(${args})`;
  }
  if (feature === 'plane') {
    // The args are one base's selector; the route composes the statement.
    return `plane(${args})`;
  }
  if (feature === 'revolve') {
    // The args are the axis-edge selector; the route composes the statement.
    return `revolve(axis(${args}))`;
  }
  if (feature === 'wrap') {
    // The args are the target-face selector; the route composes the statement.
    return `wrap(${args})`;
  }
  if (feature === 'helix') {
    // The args are the source (face or axis-edge) selector; the route composes
    // the full statement, wrapping an edge selector in axis().
    return `helix(${args})`;
  }
  if (feature === 'project') {
    // The args ARE the statement — every picked source projects onto the
    // sketch plane the emitted call lands in.
    return `project(${args})`;
  }
  if (feature === 'connector') {
    // The value channel carries the connector's name; the args already carry
    // the anchor suffix, and the dialog's rotate/offset chain follows.
    return `connector('${value}', ${args})${renderConnectorAdjustments(options.connector)}`;
  }
  if (feature === 'expose') {
    // The value channel carries the exposure's name.
    return `expose('${value}', ${args})`;
  }
  if (feature === 'hole') {
    // The args are one placement's anchor expression; the route composes the statement.
    return `hole(${args})`;
  }
  if (feature === 'color') {
    // The args are the face selectors; the route composes the statement
    // around the colour it quotes.
    return `color(${args})`;
  }
  if (feature === 'intersection-curve') {
    // The args are one side's face selectors; the route composes the
    // statement from both sides.
    return `intersect(${args})`;
  }
  if (feature === 'projected-curve') {
    // The args are one row's selectors (the source's edges or the target's
    // faces); the route composes the statement from both rows.
    return `project(${args})`;
  }
  if (feature === 'offset-curve') {
    // The args are one row's selectors (the edges or the faces of { on });
    // the route composes the statement from both rows and the distance.
    return `offset(${args})`;
  }
  if (feature === 'offset-surface') {
    // The args are the face selectors, one per pick; the route composes the
    // statement from them, as separate arguments, and the distance.
    return `offset(${args})`;
  }
  if (feature === 'delete-face') {
    // The args are the faces' selectors; the route composes the statement
    // from them, as separate arguments, and the mode.
    return `deleteFace(${args})`;
  }
  if (feature === 'fill') {
    // The args are one row's selectors (the boundary's edges, the adjacent
    // faces or the guides' edges); the route composes the statement from
    // the rows and the continuity.
    return `fill(${args})`;
  }
  if (feature === 'bridge') {
    // The args are one end: the edge's selector, with its .start() or
    // .end() when the anchor is given; the route composes the statement
    // from both ends and the options.
    return `bridge(${args})`;
  }
  if (feature === 'curve') {
    // The args are the selectors of the picks synthesized together; the
    // route composes the statement from every piece, in pick order.
    return `curve(${args})`;
  }
  if (feature === 'flange') {
    // The args are the edges' selectors; the route composes the statement.
    return `flange(${args})`;
  }
  if (feature === 'thicken') {
    // The args are the face selectors; the route composes the statement
    // from them and the thickness.
    return `thicken(${args})`;
  }
  return `${feature}(${value}, ${args})`;
}

/**
 * Wrap the source-level bindability probe into SceneObject terms for the
 * selector search. A probe failure must never block synthesis — treat it as
 * "assume bindable", the same contract as a namer failure; a feature without
 * a source location is already unbindable structurally (`checkBindable`).
 */
/**
 * A split's cut picked as whole flat surfaces — every face of each, a
 * piece of a split clicked in the Cut row — that the synthesis could only
 * write as a selection of their faces, not through an accessor naming
 * whole bodies (`sp.front()`): a split reads such a selection as the
 * infinite plane the faces lie on, where the pick meant the surfaces as
 * they are (`SplitCutSource.namesSurfaces`). Refused rather than written to
 * cut something else; null for any other pick.
 */
function flatSurfaceCutRefusal(
  scene: SelectionScene,
  attributions: PickAttribution[],
  winners: SelectorPart[],
): { ok: false; reason: string; pick: PickRef } | null {
  const faces = attributions.map(attr => attr.picked);
  if (faces.length === 0 || !faces.every((face): face is Face => face instanceof Face)
    || winners.every(winner => winner.bodies)
    || !SplitCutSource.namesSurfaces([], faces, scene.getAllSceneObjects())
    || !SplitCutSource.commonPlane(faces)) {
    return null;
  }
  return {
    ok: false,
    reason: 'split: that flat surface can only be written here as a selection of its faces, which a split reads as the whole plane '
      + 'they lie on — cut with the surface by its own statement, or with its split\'s front() or back()',
    pick: attributions[0].ref,
  };
}

export function makeStatementBindable(
  bindable?: ProducerBindable,
): StatementBindable | undefined {
  if (!bindable) {
    return undefined;
  }
  return (feature, whole = false) => {
    const loc = feature.getSourceLocation();
    if (!loc) {
      return true;
    }
    try {
      // A whole-feature reference validates as the transform's `'feature'`
      // producer type — the one the spec will carry (`producerFeatureType`).
      const featureType = whole ? 'feature' : feature.getType();
      return bindable({ line: loc.line, column: loc.column, featureType });
    } catch {
      return true;
    }
  };
}

/**
 * Preview names per bound producer. When a `namer` is provided (the server
 * builds one over the live buffer with the transform's own binding logic),
 * its names win — so the preview shows the reused `const` name or the
 * collision-free allocation the transform will actually write. Without one,
 * fall back to the plain hint-suffix scheme. `featureTypeOf` names the type
 * the transform validates each producer as (see `producerFeatureType`).
 */
export function allocateNames(
  producers: SceneObject[],
  namer?: ProducerNamer,
  featureTypeOf: (producer: SceneObject) => string = producer => producer.getType(),
): Map<SceneObject, string> {
  let external: (string | null)[] | null = null;
  if (namer) {
    try {
      const described = producers.map(producer => {
        const loc = producer.getSourceLocation()!;
        return {
          line: loc.line,
          column: loc.column,
          featureType: featureTypeOf(producer),
          nameHint: nameHintFor(producer.getType()),
        };
      });
      const result = namer(described);
      if (Array.isArray(result) && result.length === producers.length) {
        external = result;
      }
    } catch {
      // A namer failure must never block synthesis — fall back to hints.
    }
  }

  const names = new Map<SceneObject, string>();
  const used = new Set<string>();
  producers.forEach((producer, producerIndex) => {
    const externalName = external ? external[producerIndex] : null;
    if (typeof externalName === 'string' && externalName.length > 0) {
      names.set(producer, externalName);
      used.add(externalName);
      return;
    }
    const hint = nameHintFor(producer.getType());
    let name = hint;
    let suffix = 1;
    while (used.has(name)) {
      suffix++;
      name = `${hint}${suffix}`;
    }
    used.add(name);
    names.set(producer, name);
  });
  return names;
}

export function renderPartArgs(part: SelectorPart, names: Map<SceneObject, string>): string {
  let selectorArgs = part.indices ? part.indices.join(', ') : (part.filterArgs ?? '');
  (part.refs ?? []).forEach((ref, i) => {
    selectorArgs = selectorArgs.split(`{{r${i}}}`).join(names.get(ref)!);
  });
  if (part.producer === null) {
    // 'filter' parts are bare edge-filter arguments (2D ops accept them
    // directly); everything else producer-less is a global select().
    if (part.accessor === 'filter') {
      return selectorArgs;
    }
    return `select(${selectorArgs})`;
  }
  // An empty accessor names the whole feature (`fillet(4, l)`).
  if (part.accessor === '') {
    return names.get(part.producer)!;
  }
  return `${names.get(part.producer)}.${part.accessor}(${selectorArgs})`;
}

/** Symbols the emitted statement references beyond the feature itself. */
export function collectImports(
  parts: { producer: unknown; accessor: string; filterArgs: string | null }[],
): string[] {
  const imports = new Set<string>();
  for (const part of parts) {
    if (part.producer === null && part.accessor !== 'filter') {
      imports.add('select');
    }
    if (part.filterArgs) {
      if (/\bedge\(/.test(part.filterArgs)) {
        imports.add('edge');
      }
      if (/\bface\(/.test(part.filterArgs)) {
        imports.add('face');
      }
      if (/\bplane\(/.test(part.filterArgs)) {
        imports.add('plane');
      }
    }
  }
  return [...imports];
}

function explainPick(scene: SelectionScene, index: SelectionIndex, ref: PickRef): PickExplanation {
  const attr = attributePick(scene, index, ref);
  const explanation: PickExplanation = {
    ref,
    attributed: !!attr.producer,
  };
  if (attr.error) {
    explanation.error = attr.error;
    return explanation;
  }

  explanation.descriptors = describe(attr);

  if (attr.solidOwner) {
    explanation.solidOwnerId = attr.solidOwner.id;
  }

  if (attr.producer) {
    const feature = attr.producer.bucket.feature;
    const def = attr.producer.bucket.def;
    const loc = feature.getSourceLocation();
    // A clone binds through its repeat's variable (`r.instance(k)`), so the
    // statement the expression names is the repeat's, not the clone's own.
    const binding = producerBinding(feature);
    explanation.producer = {
      featureType: feature.getType(),
      featureName: feature.getName(),
      featureId: feature.id,
      accessor: def.accessor,
      bucketKey: def.key,
      index: attr.producer.index,
      bucketSize: attr.producer.bucket.members.length,
      sourceLocation: loc,
      // Asked of that statement: every clone of a repeat carries the repeat's
      // call site, so with three slots or more the clones share one, while
      // the repeat itself runs once.
      sharedCallSite: index.isSharedCallSite(binding.producer),
      isClone: !!feature.getCloneSource(),
    };
    const at = loc ? ` @ line ${loc.line}` : '';
    // The rule synthesis binds by (checkBindable), so the tooltip shows the
    // form the dialog will write.
    const bindable = checkBindable(index, feature) === null;
    // What the bucket is, in the menus' words: "end edges of Extrude", or a
    // custom feature's own bucket, "tip edges of Gear".
    const what = `${def.label.toLowerCase()} of ${feature.getDisplayType()}`;
    if (bindable) {
      const hint = nameHintFor(binding.producer.getType());
      const repeatLoc = binding.producer !== feature ? binding.producer.getSourceLocation() : null;
      const where = repeatLoc ? ` (instance of repeat @ line ${repeatLoc.line})` : at;
      explanation.expression =
        `${hint}.${binding.accessorPrefix}${def.accessor}(${def.args ?? BucketArguments.indexFor(index, attr)}) — ${what}${where}`;
    } else {
      // No variable can name the producer, so the accessor form would be a
      // lie — say what will actually be synthesized.
      const why = explanation.producer.isClone ? 'repeat instance'
        : explanation.producer.sharedCallSite ? 'shared call site' : 'no source location';
      explanation.expression = `${what}${at} (${why}) — a geometric select() will be synthesized`;
    }
  } else {
    const creator = attr.lineage?.classified?.bucket.feature ?? attr.lineage?.creator ?? attr.creator;
    if (creator) {
      explanation.creatorId = creator.id;
    }
    if (attr.lineage) {
      explanation.lineage = {
        classifiedAccessor: attr.lineage.classified?.bucket.def.accessor ?? null,
        classifiedFeatureType: attr.lineage.classified?.bucket.feature.getType() ?? null,
        modifiedBy: [...new Set(attr.lineage.modifiedBy.map(m => m.getType()))],
      };
    }
  }
  return explanation;
}

function describe(attr: PickAttribution): PickDescriptors | undefined {
  if (!attr.picked) {
    return undefined;
  }
  try {
    if (attr.picked instanceof Edge) {
      const props = EdgeProps.of(attr.picked);
      return { geomType: props.curveType, length: props.length, radius: props.radius };
    }
    if (attr.picked instanceof Face) {
      const props = FaceProps.of(attr.picked);
      return { geomType: props.surfaceType, area: props.areaMm2, radius: props.radius };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

