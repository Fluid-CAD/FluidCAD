import type { SceneObject } from "../common/scene-object.js";
import type { Shape } from "../common/shape.js";
import { Edge } from "../common/edge.js";
import { Wire } from "../common/wire.js";
import { BuildError } from "../common/build-error.js";
import { Explorer } from "../oc/explorer.js";
import { WireOps, type WalkStep } from "../oc/wire-ops.js";
import { EdgeQuery } from "../oc/edge-query.js";
import { mmTol } from "../units/tolerance.js";
import { EdgeOps } from "../oc/edge-ops.js";
import { CurveWalk, type CurveRun } from "./curve-walk.js";
import { Plane } from "../math/plane.js";
import { Point } from "../math/point.js";
import { getActiveUnit } from "../units/registry.js";
import { UNIT_DISPLAY_DECIMALS } from "../units/units.js";

/** What a curve-like argument can be: one object, or several read as one. */
export type CurveSource = SceneObject | readonly SceneObject[];

/**
 * One closed loop of source edges: its walk — each edge as the caller gave
 * it, and whether the walk runs it the way its curve does — and the
 * tolerance its ends were joined within.
 */
export type CurveLoop = { steps: WalkStep[]; tolerance: number };

/**
 * The reader of every curve-like argument — a sweep path, a loft guide, the
 * curves a curve or surface tool acts on. One place decides what an object
 * stands for as a curve, in what order its edges come, and how they chain:
 *
 * - a sketch: its edges, construction geometry left out;
 * - a sketch statement, a curve object (a helix), an edge selection: its edges;
 * - a face selection, a solid or a surface: refused — the edges meant are
 *   never all of them, so the user is asked to pick them.
 *
 * Edges come in statement order — the owning objects' order, then each
 * edge's place among its owner's edges — so indices and chain directions
 * follow what was drawn first, not the kernel's walk. That is right for an
 * argument that stands for one thing (a sketch's own edges). A list the
 * user wrote on purpose — the pieces of a composite curve — is read in the
 * order given instead, by {@link wiresAsGiven}.
 *
 * Read either way, a curve does not fork: edges that branch at a point are
 * refused, naming it, never chained with a branch left out ({@link chain}).
 */
export class CurveOperand {
  /** The model edges the argument stands for, in statement order. An argument that holds none is refused. */
  static edges(source: CurveSource, label: string): Edge[] {
    const edges = CurveOperand.held(source, label);
    if (edges.length === 0) {
      throw new BuildError(
        `${label} has no edges to build a curve from.`,
        `Pass a sketch, a curve or a selection of edges.`,
      );
    }
    return edges;
  }

  /**
   * {@link edges} for a reader with its own words for an argument that holds
   * no curve: the edges in statement order, none when there are none. A
   * face selection, a solid or a surface is refused as `edges` refuses it.
   */
  static held(source: CurveSource, label: string): Edge[] {
    const owners = new Map<Edge, SceneObject>();
    for (const obj of CurveOperand.objectsOf(source)) {
      CurveOperand.collect(obj, label, owners);
    }
    return CurveOperand.statementOrder(owners);
  }

  /**
   * The argument's edges chained into wires: one wire per connected chain,
   * chains in statement order. Every edge is in exactly one of the wires, or
   * the argument is refused: see {@link chain}.
   */
  static wires(source: CurveSource, label: string): Wire[] {
    return CurveOperand.chain(CurveOperand.edges(source, label), label);
  }

  /**
   * Pieces listed on purpose, joined into wires in the order given: one
   * wire per connected run, the runs in the order of the first piece of
   * each. Unlike {@link wires}, which reads its argument in statement
   * order and hands back the sources' own edges:
   *
   * - **The edges are copies.** Nothing of a wire is a shape of its
   *   sources, so a source removed or changed later leaves the wire as it
   *   is, and its edges are no body's edges.
   * - **The order given leads.** Each run is walked from its first piece
   *   (see `CurveWalk` for the rule), its edges turned to run that way, and
   *   the wire lists them in that order — a closed one from where its first
   *   piece starts.
   * - **A fork is refused,** naming the point: three or more ends at one
   *   point, as {@link chain} refuses it, and an end on another edge as
   *   well — on its middle, or on a closed edge's seam — which `chain`
   *   leaves as two wires.
   *
   * An edge named twice counts once, at its first mention. Ends that only
   * nearly meet are joined within `WireOps.connectTolerance`. Each piece is
   * read as {@link edges} reads an argument, so a face, a solid or a surface
   * is refused in the same words, as `tool: piece 2`.
   */
  static wiresAsGiven(pieces: readonly SceneObject[], tool: string): Wire[] {
    return CurveOperand.chainAsGiven(pieces.map((piece, i) => CurveOperand.edges(piece, CurveOperand.pieceLabel(tool, i))), tool);
  }

  /**
   * {@link wiresAsGiven} for pieces already read as edges — a preview built
   * from picks: `pieces[i]` holds piece `i`'s edges in its own order.
   */
  static chainAsGiven(pieces: readonly (readonly Edge[])[], tool: string): Wire[] {
    const joined = CurveWalk.join(pieces);
    if ('fork' in joined) {
      throw new BuildError(
        `${tool}: the pieces branch at ${CurveOperand.formatPoint(joined.fork)}; a curve cannot fork.`,
        `Leave out one of the pieces that meet there, or give each branch a curve of its own.`,
      );
    }
    return joined.runs.map(run => WireOps.wireAlong(run.steps, joined.tolerance, run.closed));
  }

  /**
   * The source edges of one closed loop, in walk order, each as the caller
   * gave it: the boundary of a surface a tool fills in. Where
   * {@link closedLoop} hands back a wire of rebuilt edges, a tool that asks
   * a face for continuity along an edge needs the edge the face has.
   *
   * The pieces join as {@link wiresAsGiven} joins them (`CurveWalk`): the
   * order given leads the walk, an edge named twice counts once, ends that
   * nearly meet are joined. Refused, in `tool`'s name:
   *
   * - two different edges lying on one another — an edge of a body and a
   *   curve drawn on it — since which of the two was meant decides what
   *   the boundary is continuous with;
   * - a fork, as every curve reader refuses it;
   * - a boundary with open ends, naming them;
   * - several loops.
   */
  static loopEdges(source: CurveSource, tool: string): CurveLoop {
    const pieces = CurveOperand.objectsOf(source);
    return CurveOperand.loopEdgesAsGiven(pieces.map((piece, i) => CurveOperand.edges(piece, CurveOperand.pieceLabel(tool, i))), tool);
  }

  /**
   * {@link loopEdges} for pieces already read as edges — a preview built
   * from picks: `pieces[i]` holds piece `i`'s edges in its own order.
   */
  static loopEdgesAsGiven(pieces: readonly (readonly Edge[])[], tool: string): CurveLoop {
    const read = CurveOperand.boundaryRuns(pieces, tool);
    if (read.open) {
      throw read.open;
    }
    return CurveOperand.oneLoop(read, tool);
  }

  /**
   * For a preview alone, never a build: the loop the pieces close into,
   * or — while they leave it open — the loop they would close into with a
   * straight segment across each gap, with the refusal the build gives
   * (`open`), so that picking a boundary side by side shows where the
   * surface is going. One open run has its two free ends joined; several
   * are strung together, each free end to the nearest free end of a run
   * not yet reached, and the last back to the first. The segments are free
   * curves of the loop, which {@link loopEdgesAsGiven} then walks as it
   * walks any pieces: the joining is its own.
   *
   * Pieces that close into a loop no straight segment can stand in for —
   * one straight edge, whose stand-in lies on it; a closed loop beside an
   * open run; a segment that would fork — are refused as the build refuses
   * them. The segments are kept in `scratch`, the caller's to free.
   */
  static loopOrStandIn(
    pieces: readonly (readonly Edge[])[],
    tool: string,
    scratch: Shape[],
  ): { loop: CurveLoop; open: BuildError | null } {
    const read = CurveOperand.boundaryRuns(pieces, tool);
    if (!read.open) {
      return { loop: CurveOperand.oneLoop(read, tool), open: null };
    }
    const gaps = CurveOperand.gapsOf(read);
    if (!gaps) {
      throw read.open;
    }
    try {
      const segments = gaps.map(([from, to]) => {
        const segment = EdgeOps.makeLineEdge(from, to);
        scratch.push(segment);
        return segment;
      });
      return { loop: CurveOperand.loopEdgesAsGiven([...pieces, ...segments.map(segment => [segment])], tool), open: read.open };
    } catch {
      // The stand-in is no loop either: what the user has to hear is that the boundary is open.
      throw read.open;
    }
  }

  /**
   * The pieces of a boundary joined into runs (`CurveWalk`), with the
   * refusal of the ones that leave it open, null when every run closes.
   * Two pieces lying on one another and a fork are refused here.
   */
  private static boundaryRuns(pieces: readonly (readonly Edge[])[], tool: string): { runs: CurveRun[]; tolerance: number; open: BuildError | null } {
    const boundary = `${tool}: the boundary`;
    const overlap = CurveWalk.overlap(pieces);
    if (overlap) {
      throw new BuildError(
        `${tool}: two boundary pieces overlap at ${CurveOperand.formatPoint(overlap)}.`,
        `Leave one of them out: an edge and a curve lying on it are one side of the boundary.`,
      );
    }
    const joined = CurveWalk.join(pieces);
    if ('fork' in joined) {
      throw CurveOperand.forkRefusal(boundary, joined.fork);
    }
    const ends = joined.runs.filter(run => !run.closed)
      .flatMap(run => CurveOperand.freeEnds(run.steps.map(step => step.edge), joined.tolerance));
    return {
      ...joined,
      open: ends.length > 0
        ? new BuildError(
          `${boundary} is not closed: it has open ends at ${CurveOperand.listed(ends.map(CurveOperand.formatPoint))}.`,
          `Add the missing side, or bridge the gap.`,
        )
        : null,
    };
  }

  /** The one loop of runs that all close, or the refusal of several. */
  private static oneLoop(read: { runs: CurveRun[]; tolerance: number }, tool: string): CurveLoop {
    if (read.runs.length !== 1) {
      throw new BuildError(
        `${tool}: the boundary is ${read.runs.length} separate loops; a ${tool} takes one.`,
        `Give the edges of one loop.`,
      );
    }
    return { steps: read.runs[0].steps, tolerance: read.tolerance };
  }

  /**
   * The gaps straight segments would close open runs across, each from one
   * free end to another: the runs strung in the order given, each leaving
   * by its other free end for the nearest free end of a run not yet
   * reached, the last back to where the first started. Null when a run
   * already closes or has no two free ends: nothing there to string.
   */
  private static gapsOf(read: { runs: CurveRun[]; tolerance: number }): [Point, Point][] | null {
    const ends = read.runs.map(run => run.closed ? [] : CurveOperand.freeEnds(run.steps.map(step => step.edge), read.tolerance));
    if (ends.some(pair => pair.length !== 2)) {
      return null;
    }
    const [[start, first], ...waiting] = ends;
    const gaps: [Point, Point][] = [];
    let from = first;
    while (waiting.length > 0) {
      // The free end nearest to where the walk stands, among the runs it has not reached.
      const next = waiting
        .flatMap((pair, run) => pair.map((point, side) => ({ run, side, distance: from.distanceTo(point) })))
        .reduce((nearest, candidate) => candidate.distance < nearest.distance ? candidate : nearest);
      const [pair] = waiting.splice(next.run, 1);
      gaps.push([from, pair[next.side]]);
      from = pair[1 - next.side];
    }
    gaps.push([from, start]);
    return gaps;
  }

  /** How a refusal names piece `index` of the pieces a tool was given: `curve: piece 2`. */
  static pieceLabel(tool: string, index: number): string {
    return `${tool}: piece ${index + 1}`;
  }

  /** Exactly one chain, or a BuildError that says how many there were and where they part. */
  static wire(source: CurveSource, label: string): Wire {
    return CurveOperand.single(CurveOperand.wires(source, label), label);
  }

  /**
   * {@link wire} for a reader that chained the edges itself: the one wire,
   * or the same refusal. The wires are taken over: freed on a refusal.
   */
  static single(wires: Wire[], label: string): Wire {
    if (wires.length === 1) {
      return wires[0];
    }
    const gap = CurveOperand.nearestGap(wires);
    wires.forEach(wire => wire.dispose());
    const where = gap
      ? `; the nearest ends, ${CurveOperand.formatPoint(gap.a)} and ${CurveOperand.formatPoint(gap.b)}, are ${CurveOperand.formatLength(gap.distance)} apart`
      : '';
    throw new BuildError(
      `${label} is ${wires.length} separate curves, not one connected curve${where}.`,
      `Make each piece start where the previous one ends, or pass a single connected curve.`,
    );
  }

  /** One closed loop, or a BuildError that names the open ends (their coordinates). */
  static closedLoop(source: CurveSource, label: string): Wire {
    const wire = CurveOperand.wire(source, label);
    const ends = CurveOperand.openEnds([wire]);
    if (ends.length === 0) {
      return wire;
    }
    wire.dispose();
    throw new BuildError(
      `${label} is open: it ends at ${ends.map(point => CurveOperand.formatPoint(point)).join(' and ')}.`,
      `Close the curve so it ends where it starts.`,
    );
  }

  /** The plane every edge lies in, or null (the edges leave every plane, or are collinear: see {@link isStraight}). */
  static planeOf(edges: readonly Edge[]): Plane | null {
    return WireOps.planeOfEdges([...edges]);
  }

  /**
   * Whether the edges all lie on one straight line: a line, or lines end to
   * end or apart along it. Such edges lie in every plane through the line,
   * so {@link planeOf} answers none for them, as it does for edges that
   * leave every plane.
   */
  static isStraight(edges: readonly Edge[]): boolean {
    if (edges.length === 0 || !edges.every(edge => EdgeQuery.isLineEdge(edge))) {
      return false;
    }
    const origin = edges[0].getFirstPoint();
    const along = origin.vectorTo(edges[0].getLastPoint()).normalize();
    const tolerance = mmTol(1e-6);
    return edges.every(edge => [edge.getFirstPoint(), edge.getLastPoint()]
      .every(point => origin.vectorTo(point).cross(along).length() <= tolerance));
  }

  /**
   * The open ends of a set of wires: each wire's vertices that only one of
   * its edges reaches, matched within the chaining tolerance, so a loop that
   * closes within that tolerance has none.
   */
  static openEnds(wires: readonly Wire[]): Point[] {
    return wires.flatMap(wire => {
      const edges = wire.getEdges();
      return CurveOperand.freeEnds(edges, WireOps.connectTolerance(edges));
    });
  }

  /** The ends of the edges that no other end of them meets within `tolerance`. */
  private static freeEnds(edges: readonly Edge[], tolerance: number): Point[] {
    const counted: { point: Point; count: number }[] = [];
    for (const edge of edges) {
      for (const point of [edge.getFirstPoint(), edge.getLastPoint()]) {
        const known = counted.find(entry => entry.point.distanceTo(point) <= tolerance);
        if (known) {
          known.count++;
        } else {
          counted.push({ point, count: 1 });
        }
      }
    }
    return counted.filter(entry => entry.count === 1).map(entry => entry.point);
  }

  /**
   * Edges chained into wires, one per connected chain, chains in the order
   * of their earliest edge, for readers that hold edges already (a preview
   * built from picks). Chained as {@link WireOps.chainEdges} chains loose
   * edges — exact first, then within `WireOps.connectTolerance` — with one
   * rule of its own. `label` names the argument in a refusal, as it does
   * for {@link edges}.
   *
   * **A closed edge is a wire of its own.** A circle, an ellipse or a
   * closed spline has no end for another curve to join: its two ends are
   * one point, its seam, which nobody sees. So a line that ends on a circle
   * is a second wire wherever it touches, on the seam as anywhere else,
   * and two lines that meet each other there chain with each other.
   *
   * **A fork is refused,** naming the point: a chain in which three or more
   * ends meet at one point — a T, a loop of several edges with a tail on
   * one of its corners. The kernel makes one wire of such a chain, and the
   * wire's walk takes one way through the point: the wire handed on would
   * be short of a curve, and which curve depends on what was drawn first.
   * So what is returned holds every edge given, each in exactly one wire.
   *
   * Curves that meet without sharing an end are no fork and stay separate
   * wires: a line that ends on the middle of another, two curves that
   * cross. So do three ends that only nearly meet: the chaining joins two
   * of them and leaves the third a wire of its own.
   */
  static chain(edges: readonly Edge[], label: string): Wire[] {
    const tolerance = WireOps.connectTolerance([...edges]);
    const place = new Map(edges.map((edge, i) => [edge, i]));
    const loops = new Set(edges.filter(edge => edge.isClosed()));
    const open = edges.filter(edge => !loops.has(edge));
    // Each group leads with its earliest edge, so the groups sort by it.
    const groups = [...[...loops].map(edge => [edge]), ...WireOps.groupConnectedEdges(open, tolerance)]
      .sort((a, b) => place.get(a[0])! - place.get(b[0])!);
    const wires = groups.flatMap(group => WireOps.makeChainWires(group, tolerance));
    const fork = CurveOperand.branchOf(wires);
    if (fork) {
      wires.forEach(wire => wire.dispose());
      throw CurveOperand.forkRefusal(label, fork);
    }
    return wires;
  }

  /**
   * Refuses edges that fork — three or more ends at one point — for a
   * reader that makes its own single wire of them (a rib's spine), in the
   * words {@link chain} refuses a fork in. Every edge counts as it is: a
   * closed one has both its ends at its seam.
   */
  static refuseFork(edges: readonly Edge[], label: string): void {
    const fork = CurveWalk.branchPoint(edges);
    if (fork) {
      throw CurveOperand.forkRefusal(label, fork);
    }
  }

  /** The refusal of curves that fork at `point`, naming the argument by `label`. */
  static forkRefusal(label: string, point: Point): BuildError {
    return new BuildError(
      `${label} branches at ${CurveOperand.formatPoint(point)}; a curve cannot fork.`,
      `Remove one of the curves that meet there, or use each branch on its own.`,
    );
  }

  /**
   * Where one of the wires branches, or null. Read from all the edges a
   * wire holds, not from its walk (`Wire.getEdges`), which is what stops at
   * a branch.
   */
  private static branchOf(wires: readonly Wire[]): Point | null {
    for (const wire of wires) {
      const held = Explorer.findEdgesWrapped(wire);
      try {
        const fork = CurveWalk.branchPoint(held);
        if (fork) {
          return fork;
        }
      } finally {
        held.forEach(edge => edge.dispose());
      }
    }
    return null;
  }

  /**
   * Edges in statement order: the owner's order, then the edge's place
   * among the owner's edges (a wire's edges in its walk). Shared by every
   * reader that indexes or orients curves by what was drawn first.
   */
  static statementOrder(owners: ReadonlyMap<Edge, SceneObject>): Edge[] {
    const ownEdges = new Map<SceneObject, Edge[]>();
    const ranks = new Map<Edge, [number, number]>();
    for (const [edge, owner] of owners) {
      let list = ownEdges.get(owner);
      if (!list) {
        list = owner.getAddedShapes().flatMap(CurveOperand.edgesIn);
        ownEdges.set(owner, list);
      }
      ranks.set(edge, [owner.getOrder(), list.indexOf(edge)]);
    }
    return [...owners.keys()].sort((a, b) => {
      const [aOrder, aIndex] = ranks.get(a)!;
      const [bOrder, bIndex] = ranks.get(b)!;
      return aOrder - bOrder || aIndex - bIndex;
    });
  }

  private static objectsOf(source: CurveSource): readonly SceneObject[] {
    return Array.isArray(source) ? source : [source as SceneObject];
  }

  /** A shape's own edges when it is a curve: the edge itself, or a wire's edges. */
  private static edgesIn(shape: Shape): Edge[] {
    if (shape instanceof Edge) {
      return [shape];
    }
    if (shape instanceof Wire) {
      return shape.getEdges();
    }
    return [];
  }

  /**
   * The object's edges with the object that holds each. A container (a
   * sketch, a repeat) stands for its children; lazy accessors and
   * selections inside it hold the same edges as the statement that drew
   * them and would take their ownership. Meta shapes are never geometry —
   * an axis datum's dashed line inside a sketch (`mirror(yAxis())`) stays
   * readable after the mirror hid it, and must not become part of the curve.
   */
  private static collect(obj: SceneObject, label: string, into: Map<Edge, SceneObject>): void {
    if (obj.isContainer()) {
      for (const child of obj.getChildren()) {
        if (!child.isLazy() && !child.isSelection()) {
          CurveOperand.collect(child, label, into);
        }
      }
      return;
    }
    for (const shape of obj.getShapes()) {
      if (shape.isBody()) {
        throw new BuildError(
          `${label} is ${shape.isSolid() ? 'a solid' : 'a surface'}; pick the edges to use.`,
          `Select the edges, for example select(edge().from(…)), or draw the curve in a sketch.`,
        );
      }
      if (shape.isFace()) {
        throw CurveOperand.faceRefusal(label);
      }
      for (const edge of CurveOperand.edgesIn(shape)) {
        if (!into.has(edge)) {
          into.set(edge, obj);
        }
      }
    }
  }

  /** The refusal of faces given where curves are read: a face selection, or a face picked in a row of curves. */
  static faceRefusal(label: string): BuildError {
    return new BuildError(
      `${label} is a face selection; pick its edges.`,
      `Select the edges of those faces, for example select(edge().belongsToFace(face()…)).`,
    );
  }

  /** The closest pair of open ends that belong to different chains, if two chains have ends. */
  private static nearestGap(wires: readonly Wire[]): { a: Point; b: Point; distance: number } | null {
    const endsByWire = wires.map(wire => CurveOperand.openEnds([wire]));
    let best: { a: Point; b: Point; distance: number } | null = null;
    for (let i = 0; i < endsByWire.length; i++) {
      for (let j = i + 1; j < endsByWire.length; j++) {
        for (const a of endsByWire[i]) {
          for (const b of endsByWire[j]) {
            const distance = a.distanceTo(b);
            if (!best || distance < best.distance) {
              best = { a, b, distance };
            }
          }
        }
      }
    }
    return best;
  }

  /** Items as a sentence lists them: `a`, `a and b`, `a, b and c`. */
  private static listed(items: readonly string[]): string {
    return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
  }

  private static formatLength(value: number): string {
    const decimals = UNIT_DISPLAY_DECIMALS[getActiveUnit()];
    // "+ 0" folds -0 into 0.
    return String(+value.toFixed(decimals) + 0);
  }

  /** A point as a refusal names it: its coordinates, rounded to the active unit's display decimals. */
  static formatPoint(point: Point): string {
    return `(${[point.x, point.y, point.z].map(CurveOperand.formatLength).join(', ')})`;
  }
}
