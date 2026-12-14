import type { TopAbs_ShapeEnum, TopoDS_Edge, TopoDS_Face, TopoDS_Shape } from "ocjs-fluidcad";
import { BuildError } from "../../common/build-error.js";
import { BucketDefs } from "../../common/bucket-defs.js";
import { Edge } from "../../common/edge.js";
import { Face } from "../../common/face.js";
import type { SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import type { Solid } from "../../common/solid.js";
import { SheetModel, type Bend, type SheetScene, type Wall } from "../../features/sheet-metal/sheet-model.js";
import type { SheetSide } from "../../features/sheet-metal/sheet-record.js";
import { SubShapeLineage } from "../../helpers/sub-shape-lineage.js";
import { Matrix4 } from "../../math/matrix4.js";
import { Plane } from "../../math/plane.js";
import { Point } from "../../math/point.js";
import { Vector3d } from "../../math/vector3d.js";
import { DefaultNames } from "../../rendering/default-names.js";
import { BooleanBuilders } from "../boolean-builders.js";
import { Convert } from "../convert.js";
import { Explorer } from "../explorer.js";
import { FaceIndex } from "../face-index.js";
import { FaceOps } from "../face-ops.js";
import { getOC } from "../init.js";
import { ShapeProps } from "../props.js";
import { SameDomainMerge } from "../same-domain-merge.js";
import { ShapeOps } from "../shape-ops.js";
import { BendMath } from "./bend-math.js";
import { BendZone, type BendFrame } from "./bend-zone.js";

/** Why a part has no flat pattern. */
export type FlatPatternFailureReason =
  /** An ordinary feature added material no sheet metal tool recorded. */
  | 'foreign'
  /** The walls and bends join in a ring: the sheet closes on itself. */
  | 'closed-loop'
  /** Two regions land on each other once flat. */
  | 'overlap'
  /** A wall or a bend no bend joins to the rest of the sheet. */
  | 'unjoined'
  /** The face asked to stay fixed is not a wall's. */
  | 'fixed-not-wall'
  /** A bend's faces are no longer round. */
  | 'not-developable';

/** A part that cannot be unfolded, with the faces of the folded part the reason is about. */
export class FlatPatternError extends BuildError {
  constructor(
    readonly reason: FlatPatternFailureReason,
    diagnostic: string,
    hint: string | undefined,
    /** Faces of the folded part to show: the foreign material, the bend that closes the ring, the walls that overlap. */
    readonly faces: Face[],
    /** The walls concerned, by id: the two that overlap, the two the closing bend joins, the wall left unjoined. */
    readonly walls: number[] = [],
  ) {
    super(diagnostic, hint);
    this.name = 'FlatPatternError';
  }
}

/** The centre line of one bend in the flat, with the bend's numbers. */
export type BendLine = {
  /** The line, clipped to the flat: it stops at holes and reliefs, so a bend can have several. */
  edge: Edge;
  bendId: number;
  /** Degrees. */
  angle: number;
  /** Whether the bend folds towards the side the fixed face looks out of. */
  up: boolean;
  /** The inside radius. */
  radius: number;
  kFactor: number;
  /** The developed length of the bend: `BendMath.allowance`. Of a conical bend, where its cone is widest. */
  allowance: number;
  /** Whether the bend is rolled on a cone: its angle is then how far it turns about the cone's axis, its radius the inside one where the cone is widest. */
  conical: boolean;
};

/**
 * One wall or bend in the flat: its face on the side the flat is made from,
 * developed and placed (a bend's strip, a wall with its holes). What a view
 * highlights when the same wall or bend is pointed at in the folded part.
 */
export type FlatRegion = { kind: 'wall' | 'bend'; id: number; face: Face };

export type FlatPatternOptions = {
  /** A wall's face that stays where it is; its side is the side the flat is made from. Default: the part's first wall, side A. */
  fixed?: Face;
  /** Where the part's statements are, to name a feature the way the timeline does ("Extrude 3") in an error. */
  scene?: SheetScene;
};

/**
 * One wall or bend as the flat reaches it, read from outside: the node it
 * was reached from (an index into the list), and for a bend its frame as
 * seen from that side and the move that lays what lies beyond it flat
 * beside it, in the folded part's coordinates.
 */
export type FlatTreeNode = {
  kind: 'wall' | 'bend';
  id: number;
  parent: number | null;
  frame?: BendFrame;
  /** A bend's: `shift · turn`, the move of what lies beyond it, relative to the side it was reached from. */
  beyond?: Matrix4;
};

/** The flat's tree, fixed wall first, and the side the flat is made from. */
export type FlatTreeRead = { nodes: FlatTreeNode[]; fixedWall: number | null; side: SheetSide };

/** One wall or bend placed in the flat: how it moves there from the folded part. */
type Node = {
  kind: 'wall' | 'bend';
  id: number;
  /** Moves the folded part's geometry into the flat; for a bend, the plane its development starts on. */
  placement: Matrix4;
  /** The node it was reached from; null for the fixed one. */
  parent: Node | null;
  /** A bend's axis and start line, seen from the side it was reached from. */
  frame?: BendFrame;
};

/** A bend's strip in the flat: where its tangent lines and its centre line are. */
type Strip = {
  node: Node;
  bend: Bend;
  /** On the start line, in the flat. */
  origin: Point;
  /** Across the strip, away from the node it was reached from. */
  across: Vector3d;
  /** Along the bend's axis. */
  along: Vector3d;
  /** The developed length: the allowance. Of a conical bend, at the middle of its length. */
  width: number;
  /** The line the bend ends on, in the flat: parallel to the start line, or for a conical bend turned from it about the developed apex. */
  end: FlatLine;
  /** The bend's centre line. */
  middle: FlatLine;
};

/** A straight line of the flat. */
type FlatLine = { origin: Point; along: Vector3d };

/** One face of the flat before the merge, and the node it came from. */
type Piece = { face: Face; node: Node; strip: Strip | null };

/** An outside corner where two bends' pieces overlap: the strips, where their start lines cross, its bisector, and the nodes to cut back. */
type Corner = { first: Strip; second: Strip; corner: Point; bisector: Vector3d; side: Vector3d; nodes: Set<Node> };

/** What the general fuse of the pieces made of each of them. */
type Fused = {
  shape: TopoDS_Shape;
  /** Per piece, the faces of `shape` it became. */
  images: TopoDS_Shape[][];
  release(): void;
};

/** A cache entry: the pattern or the refusal one solid, model and fixed face gave. */
type CacheEntry = { key: string; outcome: FlatPattern | FlatPatternError };

/**
 * A sheet metal part unfolded into one plane (D5): the outline of the skin
 * the fixed face is on, its cut-outs, the bend lines and every bend's data.
 *
 * Walls and bends are the model's (D1): the tree, the placements and every
 * number — thickness, radius, angle, direction, K-factor — come from what
 * the tools recorded. Nothing here decides what a wall or a bend is.
 *
 * The fixed wall keeps its place. Crossing a bend, the far side is turned
 * back about the bend's axis by the recorded angle and shifted along the
 * flat so the strip between is exactly the allowance wide; a bend's own
 * faces are developed exactly onto that strip by {@link BendZone.flatten}.
 * The faces are fused into one face per sheet, the seams between walls and
 * strips removed.
 *
 * `plane` is the fixed face's plane, its x axis turned to the longest
 * straight edge of the outline; `size` is measured along that x axis and
 * its y axis.
 */
export class FlatPattern {
  /** The fixed face's plane, its x along the longest straight edge of the outline. */
  readonly plane: Plane;
  readonly thickness: number;
  /** Usually one planar face with holes; one per region where the flat falls apart. */
  readonly faces: Face[];
  /**
   * Lines inside `faces` where the flat touches itself with no bend joining
   * it there — a wall standing beside material that stays flat: cuts of no
   * width, which a face cannot hold. The cutting outline is the faces'
   * boundaries and these.
   */
  readonly cuts: Edge[];
  readonly bendLines: BendLine[];
  /** The two tangent lines of every bend that has a bend line, bend by bend. */
  readonly bendExtents: Edge[];
  /** Where each wall went, by id: the move from the folded part to the flat. */
  readonly placements: Map<number, Matrix4>;
  /** Every wall and bend as it lies in the flat, before the faces were merged: walls first, by id, then bends. */
  readonly regions: FlatRegion[];
  /** The bounding rectangle in `plane`. */
  readonly size: { width: number; height: number };
  /** The wall that stayed in place, by id; null for a sheet with no wall (fixed on its first bend). */
  readonly fixedWall: number | null;
  /** The side of the sheet the flat is made from. */
  readonly side: SheetSide;

  /** Whether the cache owns this pattern: its owner then frees it, not the caller. */
  private cached = false;
  private released = false;

  private constructor(init: Omit<FlatPattern, 'dispose' | 'cached' | 'released'>) {
    this.plane = init.plane;
    this.thickness = init.thickness;
    this.faces = init.faces;
    this.cuts = init.cuts;
    this.bendLines = init.bendLines;
    this.bendExtents = init.bendExtents;
    this.placements = init.placements;
    this.regions = init.regions;
    this.size = init.size;
    this.fixedWall = init.fixedWall;
    this.side = init.side;
  }

  /** Past this many cached patterns the oldest is dropped. */
  private static readonly CACHE_LIMIT = 64;
  private static readonly cache = new Map<Solid, CacheEntry[]>();

  /**
   * The flat pattern of `model`, cached per solid, model and fixed face:
   * the view, the bend table and the export all ask for the same one. The
   * pattern is the cache's — the caller must not keep it past the solid's
   * life nor dispose it. Throws a {@link FlatPatternError} for a part that
   * cannot be unfolded (refusals are cached too).
   */
  static of(model: SheetModel, options: FlatPatternOptions = {}): FlatPattern {
    FlatPattern.sweep();
    const labelOf = Labels.of(options.scene);
    const key = FlatPattern.keyOf(model, options, labelOf);
    const entries = FlatPattern.cache.get(model.solid) ?? [];
    let entry = entries.find(candidate => candidate.key === key);
    if (!entry) {
      let outcome: FlatPattern | FlatPatternError;
      try {
        outcome = FlatPattern.unfold(model, options);
        outcome.cached = true;
      } catch (error) {
        if (!(error instanceof FlatPatternError)) {
          throw error;
        }
        outcome = error;
      }
      entry = { key, outcome };
      entries.push(entry);
      FlatPattern.cache.delete(model.solid);
      FlatPattern.cache.set(model.solid, entries);
      FlatPattern.trimCache();
    }
    if (entry.outcome instanceof FlatPatternError) {
      throw entry.outcome;
    }
    return entry.outcome;
  }

  /**
   * The flat pattern of `model`, made afresh and not cached: the caller owns
   * it and disposes it. Throws a {@link FlatPatternError} for a part that
   * cannot be unfolded.
   */
  static unfold(model: SheetModel, options: FlatPatternOptions = {}): FlatPattern {
    const labelOf = Labels.of(options.scene);
    FlatPattern.refuseForeign(model, labelOf);
    const fixed = FlatTree.fixedOf(model, options.fixed);
    const nodes = FlatTree.grow(model, fixed, labelOf);
    const pieces = FlatPieces.develop(model, nodes, fixed.side);
    const owned: (Face | Edge)[] = [];
    let kept = false;
    try {
      FlatMerge.trimCorners(model, pieces, nodes, fixed.side, labelOf);
      const { faces, cuts } = FlatMerge.merge(pieces, FlatPieces.planeOf(pieces[0]).normal);
      owned.push(...faces, ...cuts);
      const plane = FlatPattern.planeOf(FlatPieces.planeOf(pieces[0]), faces);
      const bendLines: BendLine[] = [];
      const bendExtents: Edge[] = [];
      // Every bend that joins a wall has its line and its tangent lines, a roll's
      // (a bend joining one wall: a curl, a rolled end) as a fold's: its start line
      // is where the rolling begins. A part that is one bend and no wall has none.
      const bent = FlatPieces.strips(pieces)
        .filter(strip => strip.bend.walls.length > 0)
        .sort((x, y) => x.bend.id - y.bend.id);
      for (const strip of bent) {
        const stripFaces = pieces.filter(piece => piece.strip === strip).map(piece => piece.face);
        const lines = FlatLines.centreLines(strip, stripFaces);
        owned.push(...lines);
        const extents = FlatLines.extents(strip, stripFaces);
        owned.push(...extents);
        const bend = strip.bend;
        for (const edge of lines) {
          bendLines.push({
            edge,
            bendId: bend.id,
            angle: bend.angle,
            up: fixed.side === 'a' ? bend.up : !bend.up,
            radius: bend.radius,
            kFactor: bend.kFactor,
            // A cone's layer that keeps its length stands K·t off the inside face square to the cone, not to its axis.
            allowance: bend.cone
              ? bend.angle * Math.PI / 180 * (bend.radius + bend.kFactor * model.thickness * Math.cos(bend.cone.halfAngle))
              : BendMath.allowance(bend.angle, bend.radius, bend.kFactor, model.thickness),
            conical: bend.cone !== null,
          });
        }
        bendExtents.push(...extents);
      }
      const placements = new Map<number, Matrix4>();
      for (const node of nodes) {
        if (node.kind === 'wall') {
          placements.set(node.id, node.placement);
        }
      }
      const regions: FlatRegion[] = pieces
        .map(piece => ({ kind: piece.node.kind, id: piece.node.id, face: piece.face }))
        .sort((x, y) => (x.kind === y.kind ? x.id - y.id : x.kind === 'wall' ? -1 : 1));
      const pattern = new FlatPattern({
        plane,
        thickness: model.thickness,
        faces,
        cuts,
        bendLines,
        bendExtents,
        placements,
        regions,
        size: FlatPattern.sizeOf(faces, plane),
        fixedWall: fixed.wall ? fixed.wall.id : null,
        side: fixed.side,
      });
      kept = true;
      return pattern;
    } catch (error) {
      owned.forEach(shape => shape.dispose());
      throw error;
    } finally {
      // The pieces are the pattern's regions once it is made.
      if (!kept) {
        pieces.forEach(piece => piece.face.dispose());
      }
    }
  }

  /**
   * The tree the flat grows over, from the fixed wall outward, breadth
   * first: for a tool that lays bends of the part flat itself (unbend), the
   * same frames and moves the pattern uses. Refused as {@link unfold}
   * refuses a sheet that closes on itself or a wall joined by no bend.
   */
  static treeOf(model: SheetModel, options: FlatPatternOptions = {}): FlatTreeRead {
    const labelOf = Labels.of(options.scene);
    const fixed = FlatTree.fixedOf(model, options.fixed);
    const nodes = FlatTree.grow(model, fixed, labelOf);
    return {
      nodes: nodes.map(node => ({
        kind: node.kind,
        id: node.id,
        parent: node.parent ? nodes.indexOf(node.parent) : null,
        frame: node.frame,
        beyond: node.kind === 'bend' ? FlatTree.beyond(node.frame!, model.bends[node.id], model) : undefined,
      })),
      fixedWall: fixed.wall ? fixed.wall.id : null,
      side: fixed.side,
    };
  }

  /** Drops every cached pattern, freeing it. */
  static clearCache(): void {
    for (const entries of FlatPattern.cache.values()) {
      entries.forEach(FlatPattern.releaseEntry);
    }
    FlatPattern.cache.clear();
  }

  /** Frees the faces and edges of a pattern from {@link unfold}. A cached pattern is the cache's: this leaves it alone. */
  dispose(): void {
    if (this.cached) {
      return;
    }
    this.release();
  }

  private release(): void {
    if (this.released) {
      return;
    }
    this.released = true;
    this.faces.forEach(face => face.dispose());
    this.cuts.forEach(edge => edge.dispose());
    this.bendLines.forEach(line => line.edge.dispose());
    this.bendExtents.forEach(edge => edge.dispose());
    this.regions.forEach(region => region.face.dispose());
  }

  private static releaseEntry(entry: CacheEntry): void {
    if (entry.outcome instanceof FlatPattern) {
      entry.outcome.release();
    }
  }

  /** Frees the patterns of solids the scene has released. */
  private static sweep(): void {
    for (const [solid, entries] of FlatPattern.cache) {
      if (solid.isReleased()) {
        entries.forEach(FlatPattern.releaseEntry);
        FlatPattern.cache.delete(solid);
      }
    }
  }

  private static trimCache(): void {
    let count = [...FlatPattern.cache.values()].reduce((sum, entries) => sum + entries.length, 0);
    for (const [solid, entries] of FlatPattern.cache) {
      if (count <= FlatPattern.CACHE_LIMIT) {
        break;
      }
      entries.forEach(FlatPattern.releaseEntry);
      count -= entries.length;
      FlatPattern.cache.delete(solid);
    }
  }

  /**
   * What the pattern depends on besides the solid: the model's walls and
   * bends as positions among the solid's faces with the bends' numbers, the
   * thickness, the fixed face and the names an error would give.
   */
  private static keyOf(model: SheetModel, options: FlatPatternOptions, labelOf: (feature: SceneObject) => string): string {
    const faces = model.solid.getFaces();
    const positions = new Map<Face, number>(faces.map((face, position) => [face, position]));
    const at = (list: Face[]) => list.map(face => positions.get(face) ?? -1);
    const fixed = options.fixed ? (model.solid.getFace(options.fixed.getShape()) ?? null) : null;
    return JSON.stringify({
      t: model.thickness,
      w: model.walls.map(wall => [at(wall.facesA), at(wall.facesB), labelOf(wall.feature)]),
      b: model.bends.map(bend => [at(bend.facesA), at(bend.facesB), bend.radius, bend.angle, bend.kFactor, bend.up, bend.cone !== null, labelOf(bend.feature)]),
      f: model.foreign.map(foreign => labelOf(foreign.feature)),
      x: options.fixed ? (fixed ? positions.get(fixed) ?? -2 : -2) : -1,
    });
  }

  /** A model with foreign material has no flat pattern: the error names each feature and shows its faces. */
  private static refuseForeign(model: SheetModel, labelOf: (feature: SceneObject) => string): void {
    if (model.foreign.length === 0) {
      return;
    }
    const features = model.foreign.map(foreign => foreign.feature);
    const names = Labels.list(features.map(labelOf));
    throw new FlatPatternError(
      'foreign',
      `This part cannot be unfolded: ${names} added material that is not sheet metal.`,
      "Build that shape with sheet metal tools, or remove it from the part.",
      FlatPattern.facesOfFeatures(model, features),
    );
  }

  /**
   * The faces of the solid that `features` made, as the features after them
   * left them: their own, not a sheet face one of them merged into.
   */
  private static facesOfFeatures(model: SheetModel, features: SceneObject[]): Face[] {
    const solidFaces = model.solid.getFaces();
    const index = new FaceIndex(solidFaces);
    const skin = new Set<Face>([...model.sideA, ...model.sideB]);
    try {
      const inSolid = (shape: Shape) => index.positionOf(shape) >= 0;
      const found = new Set<Face>();
      for (const feature of features) {
        const members = BucketDefs.FACES.flatMap(def => (feature.getState(def.key) as Face[] | undefined) ?? []);
        for (const face of SubShapeLineage.asTheyStand(members, feature, { settled: inSolid })) {
          const position = index.positionOf(face);
          if (position >= 0 && !skin.has(solidFaces[position])) {
            found.add(solidFaces[position]);
          }
        }
      }
      return solidFaces.filter(face => found.has(face));
    } finally {
      index.delete();
    }
  }

  /** The fixed face's plane with its x axis along the longest straight edge of the flat's outline. */
  private static planeOf(fixedPlane: Plane, faces: Face[]): Plane {
    const direction = FlatLines.longestOutlineEdge(faces);
    if (!direction) {
      return fixedPlane;
    }
    const inPlane = direction.subtract(fixedPlane.normal.multiply(direction.dot(fixedPlane.normal))).normalize();
    const along = inPlane.dot(fixedPlane.xDirection);
    const sign = Math.abs(along) > 1e-9 ? Math.sign(along) : Math.sign(inPlane.dot(fixedPlane.yDirection)) || 1;
    return new Plane(fixedPlane.origin, inPlane.multiply(sign), fixedPlane.normal);
  }

  /** The bounding rectangle of `faces` along `plane`'s x and y axes, exact. */
  private static sizeOf(faces: Face[], plane: Plane): { width: number; height: number } {
    const oc = getOC();
    const toLocal = Matrix4.fromBasis(plane.xDirection, plane.yDirection, plane.normal, plane.origin).inverse();
    const [trsf, disposeTrsf] = Convert.toGpTrsf(toLocal);
    const location = new oc.TopLoc_Location(trsf);
    const compound = ShapeOps.makeCompoundRaw(faces.map(face => face.getShape()));
    try {
      const moved = compound.Moved(location, false);
      try {
        const box = ShapeOps.getExactBoundingBoxRaw(moved);
        return { width: box.maxX - box.minX, height: box.maxY - box.minY };
      } finally {
        moved.delete();
      }
    } finally {
      compound.delete();
      location.delete();
      disposeTrsf();
    }
  }
}

/** How a feature is named in an error: its custom name, else the timeline's label ("Extrude 3") when the scene is known. */
class Labels {
  static of(scene: SheetScene | undefined): (feature: SceneObject) => string {
    let labels: ReadonlyMap<SceneObject, string> | null = null;
    return (feature: SceneObject) => {
      if (!labels) {
        labels = scene ? DefaultNames.labelsFor(Labels.objectsOf(scene)) : new Map();
      }
      return DefaultNames.labelFor(feature, labels);
    };
  }

  /** "A", "A and B", "A, B and C". */
  static list(names: string[]): string {
    const unique = [...new Set(names)];
    return unique.length <= 1 ? (unique[0] ?? "") : `${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]}`;
  }

  private static objectsOf(scene: SheetScene): SceneObject[] {
    if (Array.isArray(scene)) {
      return [...scene];
    }
    const timeline = (scene as { getTimelineObjects?: () => SceneObject[] }).getTimelineObjects;
    return typeof timeline === 'function' ? timeline.call(scene) : (scene as { getAllSceneObjects(): SceneObject[] }).getAllSceneObjects();
  }
}

/** The fixed wall (or bend) and the tree of placements grown from it over the model's walls and bends. */
class FlatTree {
  /** The wall that stays in place and the side the flat is made from; for a sheet with no wall, its first bend. */
  static fixedOf(model: SheetModel, face: Face | undefined): { wall: Wall | null; bend: Bend | null; side: SheetSide } {
    if (face) {
      const wall = SheetModel.wallAtFace(model, face);
      if (SheetModel.isFailure(wall)) {
        throw new FlatPatternError('fixed-not-wall', wall.message, wall.hint, wall.faces);
      }
      const own = model.solid.getFace(face.getShape())!;
      return { wall, bend: null, side: wall.facesA.includes(own) ? 'a' : 'b' };
    }
    if (model.walls.length > 0) {
      const wall = model.walls[0];
      return { wall, bend: null, side: wall.facesA.length > 0 ? 'a' : 'b' };
    }
    const bend = model.bends[0];
    return { wall: null, bend, side: bend.facesA.length > 0 ? 'a' : 'b' };
  }

  /**
   * Every wall and bend placed, breadth first from the fixed one. A wall or
   * bend reached a second time closes a ring; one never reached is joined
   * to the rest by no bend. Both are refused.
   */
  static grow(
    model: SheetModel,
    fixed: { wall: Wall | null; bend: Bend | null; side: SheetSide },
    labelOf: (feature: SceneObject) => string,
  ): Node[] {
    const bendsOfWall = new Map<number, number[]>();
    for (const bend of model.bends) {
      for (const wall of bend.walls) {
        bendsOfWall.set(wall, [...(bendsOfWall.get(wall) ?? []), bend.id]);
      }
    }
    const bendsOfBend = FlatTree.bendsBeside(model);
    const root: Node = fixed.wall
      ? { kind: 'wall', id: fixed.wall.id, placement: Matrix4.identity(), parent: null }
      : { kind: 'bend', id: fixed.bend!.id, placement: Matrix4.identity(), parent: null, frame: FlatTree.rootFrame(model, fixed.bend!, fixed.side, labelOf) };
    const nodes: Node[] = [root];
    const placedWalls = new Map<number, Node>();
    const placedBends = new Map<number, Node>();
    (root.kind === 'wall' ? placedWalls : placedBends).set(root.id, root);

    const closesRing = (bend: Bend): never => {
      throw new FlatPatternError(
        'closed-loop',
        "This part cannot be unfolded: the sheet closes on itself; it needs a gap.",
        "Leave a gap between two walls so the sheet can open flat.",
        [...bend.facesA, ...bend.facesB],
        bend.walls,
      );
    };

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.kind === 'wall') {
        for (const bendId of bendsOfWall.get(node.id) ?? []) {
          if (node.parent?.kind === 'bend' && node.parent.id === bendId) {
            continue;
          }
          const bend = model.bends[bendId];
          if (placedBends.has(bendId)) {
            closesRing(bend);
          }
          const placed: Node = {
            kind: 'bend', id: bendId, placement: node.placement, parent: node,
            frame: FlatTree.frameFromWall(model, bend, model.walls[node.id], labelOf),
          };
          placedBends.set(bendId, placed);
          nodes.push(placed);
        }
        continue;
      }
      const bend = model.bends[node.id];
      const beyond = FlatTree.placementBeyond(node, model);
      for (const wallId of bend.walls) {
        if (node.parent?.kind === 'wall' && node.parent.id === wallId) {
          continue;
        }
        if (placedWalls.has(wallId)) {
          closesRing(bend);
        }
        const placed: Node = { kind: 'wall', id: wallId, placement: beyond, parent: node };
        placedWalls.set(wallId, placed);
        nodes.push(placed);
      }
      for (const bendId of bendsOfBend.get(node.id) ?? []) {
        if (node.parent?.kind === 'bend' && node.parent.id === bendId) {
          continue;
        }
        const next = model.bends[bendId];
        if (placedBends.has(bendId)) {
          closesRing(next);
        }
        const placed: Node = {
          kind: 'bend', id: bendId, placement: beyond, parent: node,
          frame: FlatTree.frameFromBend(model, next, node.frame!, bend, labelOf),
        };
        placedBends.set(bendId, placed);
        nodes.push(placed);
      }
    }

    const lostWall = model.walls.find(wall => !placedWalls.has(wall.id));
    const lostBend = model.bends.find(bend => !placedBends.has(bend.id));
    if (lostWall || lostBend) {
      const what = lostWall ? `a wall of ${labelOf(lostWall.feature)}` : `a bend of ${labelOf(lostBend!.feature)}`;
      throw new FlatPatternError(
        'unjoined',
        `This part cannot be unfolded: ${what} is not joined to the rest of the sheet by a bend.`,
        undefined,
        lostWall ? [...lostWall.facesA, ...lostWall.facesB] : [...lostBend!.facesA, ...lostBend!.facesB],
        lostWall ? [lostWall.id] : [],
      );
    }
    return nodes;
  }

  /**
   * The placement of what lies beyond a bend: turned back about its axis by
   * the recorded angle, then shifted across the strip by the allowance —
   * `placement · shift · turn`.
   */
  private static placementBeyond(node: Node, model: SheetModel): Matrix4 {
    return node.placement.multiply(FlatTree.beyond(node.frame!, model.bends[node.id], model));
  }

  /** `shift · turn` of a bend of `frame`: the move of what lies beyond it, relative to the side it is crossed from. */
  static beyond(frame: BendFrame, bend: Bend, model: SheetModel): Matrix4 {
    const turn = frame.angle * Math.PI / 180;
    if (frame.cone) {
      // Turned back about the cone's axis onto the plane the bend starts on, then round the developed apex by the sector's angle.
      const lines = FlatTree.coneLines(frame);
      return Matrix4.fromRotationAroundAxis(frame.origin, lines.normal, turn * Math.sin(frame.cone.halfAngle))
        .multiply(Matrix4.fromRotationAroundAxis(frame.origin, frame.axis, -turn));
    }
    const across = frame.axis.cross(frame.start).normalize();
    const width = FlatTree.developedRadius(bend, model) * turn;
    return Matrix4.fromTranslationVector(across.multiply(width))
      .multiply(Matrix4.fromRotationAroundAxis(frame.origin, frame.axis, -turn));
  }

  /**
   * A conical bend's start: the line of the cone it starts on, the normal
   * out of the cone there — the axis its development turns about — and the
   * way round the cone the bend goes.
   */
  static coneLines(frame: BendFrame): { ruling: Vector3d; outward: Vector3d; normal: Vector3d; round: Vector3d } {
    const { halfAngle, into } = frame.cone!;
    const ruling = frame.start.multiply(Math.sin(halfAngle)).add(into.multiply(Math.cos(halfAngle))).normalize();
    const outward = frame.start.multiply(Math.cos(halfAngle)).subtract(into.multiply(Math.sin(halfAngle))).normalize();
    const round = frame.axis.cross(frame.start).normalize();
    return { ruling, outward, normal: ruling.cross(round).normalize(), round };
  }

  static developedRadius(bend: Bend, model: SheetModel): number {
    return bend.radius + bend.kFactor * model.thickness;
  }

  /** The bends that continue one another: two bends whose faces share a tangent line, a line along both axes. */
  private static bendsBeside(model: SheetModel): Map<number, number[]> {
    const bendOf = new Map<Face, number>();
    for (const bend of model.bends) {
      [...bend.facesA, ...bend.facesB].forEach(face => bendOf.set(face, bend.id));
    }
    const beside = new Map<number, Set<number>>();
    for (const bend of model.bends) {
      if (!bend.axis) {
        continue;
      }
      for (const face of [...bend.facesA, ...bend.facesB]) {
        for (const edge of face.getEdges()) {
          const others = model.solid.getFacesOfEdge(edge)
            .map(neighbour => bendOf.get(neighbour))
            .filter((other): other is number => other !== undefined && other !== bend.id);
          if (others.length === 0 || !FlatTree.runsAlong(edge, bend.axis.direction)) {
            continue;
          }
          for (const other of others) {
            beside.set(bend.id, (beside.get(bend.id) ?? new Set()).add(other));
            beside.set(other, (beside.get(other) ?? new Set()).add(bend.id));
          }
        }
      }
    }
    return new Map([...beside].map(([id, others]) => [id, [...others].sort((x, y) => x - y)]));
  }

  /** Whether `edge` is a straight line along `direction` — a tangent line between two bends, not a mitre. */
  private static runsAlong(edge: Edge, direction: Vector3d): boolean {
    const first = edge.getFirstPoint();
    const last = edge.getLastPoint();
    const chord = first.vectorTo(last);
    const length = chord.length();
    if (length < 1e-9) {
      return false;
    }
    if (chord.normalize().cross(direction).length() > 1e-6) {
      return false;
    }
    const middle = EdgeMiddle.of(edge);
    const offset = first.vectorTo(middle);
    return offset.subtract(chord.multiply(offset.dot(chord) / (length * length))).length() < 1e-6;
  }

  /** The bend of `bend` crossed from `wall`: it starts on the wall's plane and turns away from it. */
  private static frameFromWall(model: SheetModel, bend: Bend, wall: Wall, labelOf: (feature: SceneObject) => string): BendFrame {
    const axis = FlatTree.axisOf(bend, labelOf);
    const plane = wall.plane ?? FaceOps.getPlane(wall.facesA[0] ?? wall.facesB[0]);
    const normal = plane.normal;
    // A cone's wall passes through its apex: its side of the axis is read from a point of the axis inside the cone.
    const onAxis = bend.cone ? axis.origin.add(axis.direction.multiply(Math.max(bend.length, 1))) : axis.origin;
    const toPlane = onAxis.vectorTo(plane.origin).dot(normal);
    const start = FlatTree.square(toPlane >= 0 ? normal : normal.negate(), axis.direction);
    return FlatTree.turning(bend, axis.origin, axis.direction, start, model);
  }

  /** The bend of `bend` crossed from the bend before it (`frame`): it starts on the line where that one ends. */
  private static frameFromBend(model: SheetModel, bend: Bend, frame: BendFrame, before: Bend, labelOf: (feature: SceneObject) => string): BendFrame {
    const axis = FlatTree.axisOf(bend, labelOf);
    if (bend.cone || frame.cone) {
      throw new FlatPatternError(
        'not-developable',
        `This part cannot be unfolded: a rolled cone of ${labelOf(bend.feature)} runs straight into another bend.`,
        "Leave a flat wall between them.",
        [...bend.facesA, ...bend.facesB],
        bend.walls,
      );
    }
    const end = Matrix4.fromAxisAngle(frame.axis, frame.angle * Math.PI / 180).transformVector(frame.start).normalize();
    const onEnd = frame.origin.add(end.multiply(before.radius));
    const fromAxis = axis.origin.vectorTo(onEnd);
    const start = FlatTree.square(fromAxis.dot(end) >= 0 ? end : end.negate(), axis.direction);
    return FlatTree.turning(bend, axis.origin, axis.direction, start, model);
  }

  /**
   * The first bend of a sheet with no wall, fixed on its own: it starts on
   * the end of its face from which it turns right-handed about its axis.
   */
  private static rootFrame(model: SheetModel, bend: Bend, side: SheetSide, labelOf: (feature: SceneObject) => string): BendFrame {
    const axis = FlatTree.axisOf(bend, labelOf);
    const face = (side === 'a' ? bend.facesA : bend.facesB)[0];
    const start = FlatTree.square(BendZone.startOf(face, axis.direction), axis.direction);
    return FlatTree.onCone({ origin: axis.origin, axis: axis.direction.normalize(), start, angle: bend.angle }, bend, model);
  }

  /** The frame of a bend that starts on `start`, its axis turned so the bend turns right-handed about it. */
  private static turning(bend: Bend, origin: Point, direction: Vector3d, start: Vector3d, model: SheetModel): BendFrame {
    const face = bend.facesA[0] ?? bend.facesB[0];
    const raw = face.getShape() as TopoDS_Face;
    const middle = FaceOps.pointAtRaw(raw, FaceOps.uvCentreRaw(raw));
    const toMiddle = origin.vectorTo(middle);
    const radial = toMiddle.subtract(direction.multiply(toMiddle.dot(direction)));
    const sense = start.cross(radial).dot(direction) >= 0 ? 1 : -1;
    return FlatTree.onCone({ origin, axis: direction.normalize().multiply(sense), start, angle: bend.angle }, bend, model);
  }

  /**
   * `frame` as it is, or for a conical bend about the cone of the layer
   * that keeps its length: the inside face's cone moved out through the
   * thickness by the K-factor, which moves its apex back along the axis.
   */
  private static onCone(frame: BendFrame, bend: Bend, model: SheetModel): BendFrame {
    if (!bend.cone || !bend.axis) {
      return frame;
    }
    const into = bend.axis.direction.normalize();
    const back = bend.kFactor * model.thickness / Math.sin(bend.cone.halfAngle);
    return { ...frame, origin: bend.cone.apex.subtract(into.multiply(back)), cone: { halfAngle: bend.cone.halfAngle, into } };
  }

  private static axisOf(bend: Bend, labelOf: (feature: SceneObject) => string): { origin: Point; direction: Vector3d } {
    if (!bend.axis) {
      throw new FlatPatternError(
        'not-developable',
        `This part cannot be unfolded: a bend of ${labelOf(bend.feature)} is no longer round.`,
        undefined,
        [...bend.facesA, ...bend.facesB],
        bend.walls,
      );
    }
    return { origin: bend.axis.origin, direction: bend.axis.direction.normalize() };
  }

  /** `vector` with its part along `axis` taken out, unit. */
  private static square(vector: Vector3d, axis: Vector3d): Vector3d {
    const unit = axis.normalize();
    return vector.subtract(unit.multiply(vector.dot(unit))).normalize();
  }
}

/** The middle of an edge's curve. */
class EdgeMiddle {
  static of(edge: Edge): Point {
    return EdgeMiddle.ofRaw(edge.getShape());
  }

  static ofRaw(edge: TopoDS_Shape): Point {
    const oc = getOC();
    const raw = oc.TopoDS.Edge(edge);
    const adaptor = new oc.BRepAdaptor_Curve(raw);
    try {
      const middle = adaptor.Value((adaptor.FirstParameter() + adaptor.LastParameter()) / 2);
      return Convert.toPoint(middle, true);
    } finally {
      adaptor.delete();
      raw.delete();
    }
  }
}

/** The faces of the flat before the merge: walls moved, bends developed, all from one skin. */
class FlatPieces {
  static develop(model: SheetModel, nodes: Node[], side: SheetSide): Piece[] {
    const pieces: Piece[] = [];
    try {
      for (const node of nodes) {
        if (node.kind === 'wall') {
          pieces.push(...FlatPieces.wallPieces(model.walls[node.id], node, side, model.thickness));
        } else {
          pieces.push(...FlatPieces.bendPieces(model, model.bends[node.id], node, side));
        }
      }
      return pieces;
    } catch (error) {
      pieces.forEach(piece => piece.face.dispose());
      throw error;
    }
  }

  /**
   * A wall's faces on `side`, moved into the flat. A wall that lost that
   * side (a pocket took it all) gives its other side's faces, carried
   * through the thickness onto the skin's plane.
   */
  private static wallPieces(wall: Wall, node: Node, side: SheetSide, thickness: number): Piece[] {
    const own = side === 'a' ? wall.facesA : wall.facesB;
    const faces = own.length > 0 ? own : (side === 'a' ? wall.facesB : wall.facesA);
    return faces.map(face => {
      let placement = node.placement;
      if (own.length === 0) {
        placement = placement.multiply(Matrix4.fromTranslationVector(face.calculateNormal().multiply(-thickness)));
      }
      const moved = ShapeOps.transformRaw(face.getShape(), placement);
      try {
        return { face: Face.fromTopoDSFace(getOC().TopoDS.Face(moved)), node, strip: null };
      } finally {
        moved.delete();
      }
    });
  }

  /**
   * A bend's faces on `side`, developed onto its strip. A bend that lost
   * that side gives its other side's faces, developed onto the skin's plane.
   */
  private static bendPieces(model: SheetModel, bend: Bend, node: Node, side: SheetSide): Piece[] {
    const frame = node.frame!;
    const own = side === 'a' ? bend.facesA : bend.facesB;
    const faces = own.length > 0 ? own : (side === 'a' ? bend.facesB : bend.facesA);
    if (frame.cone) {
      return FlatPieces.conePieces(model, bend, node, side, faces, own.length > 0);
    }
    const radius = BendZone.radiusOf(faces[0]);
    // The skin's radius: the face's own, or through the thickness from the other side.
    const skinRadius = own.length > 0
      ? radius
      : radius + (BendZone.isOutside(faces[0], frame) ? -model.thickness : model.thickness);
    const developedRadius = FlatTree.developedRadius(bend, model);
    const placement = own.length > 0
      ? node.placement
      : node.placement.multiply(Matrix4.fromTranslationVector(frame.start.multiply(skinRadius - radius)));
    const origin = node.placement.transformPoint(frame.origin.add(frame.start.multiply(skinRadius)));
    const across = node.placement.transformVector(frame.axis.cross(frame.start)).normalize();
    const along = node.placement.transformVector(frame.axis).normalize();
    const width = developedRadius * frame.angle * Math.PI / 180;
    const strip: Strip = {
      node, bend, origin, across, along, width,
      end: { origin: origin.add(across.multiply(width)), along },
      middle: { origin: origin.add(across.multiply(width / 2)), along },
    };
    const pieces: Piece[] = [];
    try {
      for (const face of faces) {
        pieces.push({ face: BendZone.flatten(face, frame, developedRadius, placement), node, strip });
      }
      return pieces;
    } catch (error) {
      pieces.forEach(piece => piece.face.dispose());
      throw error;
    }
  }

  /**
   * A conical bend's faces developed onto its sector: the start line runs
   * from the developed apex along the cone, the end line is turned from it
   * by the sector's angle, the centre line by half of it.
   */
  private static conePieces(model: SheetModel, bend: Bend, node: Node, side: SheetSide, faces: Face[], own: boolean): Piece[] {
    const frame = node.frame!;
    const lines = FlatTree.coneLines(frame);
    const sector = frame.angle * Math.PI / 180 * Math.sin(frame.cone!.halfAngle);
    // Where the skin lies from the layer that keeps its length, away from the axis.
    const inside = (side === 'a') === bend.up;
    const skin = inside ? -bend.kFactor * model.thickness : (1 - bend.kFactor) * model.thickness;
    const other = inside ? skin + model.thickness : skin - model.thickness;
    const placement = own
      ? node.placement
      : node.placement.multiply(Matrix4.fromTranslationVector(lines.outward.multiply(skin - other)));
    const apex = node.placement.transformPoint(frame.origin.add(lines.outward.multiply(skin)));
    const along = node.placement.transformVector(lines.ruling).normalize();
    const across = node.placement.transformVector(lines.round).normalize();
    const turned = (angle: number) => along.multiply(Math.cos(angle)).add(across.multiply(Math.sin(angle))).normalize();
    const reach = bend.length / Math.cos(frame.cone!.halfAngle);
    const strip: Strip = {
      node, bend, origin: apex, across, along, width: sector * reach,
      end: { origin: apex, along: turned(sector) },
      middle: { origin: apex, along: turned(sector / 2) },
    };
    const pieces: Piece[] = [];
    try {
      for (const face of faces) {
        pieces.push({ face: BendZone.flatten(face, frame, 0, placement), node, strip });
      }
      return pieces;
    } catch (error) {
      pieces.forEach(piece => piece.face.dispose());
      throw error;
    }
  }

  /** Each bend's strip once, in the order the bends were placed. */
  static strips(pieces: Piece[]): Strip[] {
    return [...new Set(pieces.map(piece => piece.strip).filter((strip): strip is Strip => strip !== null))];
  }

  /** The plane a piece lies on, facing out of it. */
  static planeOf(piece: Piece): Plane {
    return FaceOps.getPlane(piece.face);
  }
}

/** The pieces joined: overlaps found (and the skin trimmed at corners where it overreaches), seams removed, cuts kept. */
class FlatMerge {
  /** Below this, a shared area in the flat is a touch, not an overlap (mm²). */
  private static readonly OVERLAP_AREA = 1e-3;
  /** Points closer than this meet (mm). */
  private static readonly TOUCH = 1e-6;

  /**
   * Corners where the skin overreaches: two bends from one wall, mitred into
   * an outside corner, overlap a little in the flat on the skin outside the
   * bends (its radius exceeds the neutral one) when the corner is closed,
   * and the walls beyond them do when they lean out. The overlap lies along
   * the corner's bisector: each of the two is cut back to it, so they meet
   * there. Any other overlap is refused, naming the two walls.
   */
  static trimCorners(model: SheetModel, pieces: Piece[], nodes: Node[], side: SheetSide, labelOf: (feature: SceneObject) => string): void {
    const overlaps = FlatMerge.overlaps(pieces);
    if (overlaps.length === 0) {
      return;
    }
    const corners = new Map<string, Corner>();
    for (const { first, second, points } of overlaps) {
      const corner = FlatMerge.cornerBetween(pieces, pieces[first].node, pieces[second].node);
      if (!corner || !FlatMerge.alongBisector(corner, points, model.thickness)) {
        FlatMerge.refuseOverlap(model, pieces[first].node, pieces[second].node, nodes, labelOf);
      }
      const key = [corner.first.bend.id, corner.second.bend.id].sort((x, y) => x - y).join(':');
      const entry = corners.get(key) ?? corner;
      entry.nodes.add(pieces[first].node);
      entry.nodes.add(pieces[second].node);
      corners.set(key, entry);
    }
    for (const corner of corners.values()) {
      FlatMerge.trimCorner(model, pieces, corner, side);
    }
    const left = FlatMerge.overlaps(pieces);
    if (left.length > 0) {
      FlatMerge.refuseOverlap(model, pieces[left[0].first].node, pieces[left[0].second].node, nodes, labelOf);
    }
  }

  /**
   * The fused, merged flat: one face per connected region, each facing
   * `normal`, and the cuts inside them (see {@link FlatPattern.cuts}).
   */
  static merge(pieces: Piece[], normal: Vector3d): { faces: Face[]; cuts: Edge[] } {
    const oc = getOC();
    const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum;
    const fused = FlatMerge.fuse(pieces);
    const contacts = FlatMerge.contacts(pieces, fused);
    try {
      const merged = SameDomainMerge.run(fused.shape, { unifyEdges: true, unifyFaces: true });
      try {
        const faces = Explorer.withShapes(merged.shape, FACE, found => found.map(face => {
          const typed = oc.TopoDS.Face(face);
          const outward = FaceOps.outwardNormalRaw(typed);
          if (outward && outward.dot(normal) < 0) {
            const reversed = typed.Reversed();
            typed.delete();
            try {
              return Face.fromTopoDSFace(oc.TopoDS.Face(reversed));
            } finally {
              reversed.delete();
            }
          }
          return Face.fromTopoDSFace(typed);
        }));
        return { faces, cuts: FlatMerge.joinedLines(contacts) };
      } finally {
        merged.shape.delete();
        merged.dispose();
      }
    } finally {
      Explorer.deleteAll(contacts);
      fused.release();
    }
  }

  /** Straight edges, the collinear ones that meet made one. Copies: the caller owns them. */
  private static joinedLines(edges: TopoDS_Edge[]): Edge[] {
    const oc = getOC();
    const segments = edges.map(edge => {
      const first = oc.TopExp.FirstVertex(edge, false);
      const last = oc.TopExp.LastVertex(edge, false);
      try {
        return [Convert.toPoint(oc.BRep_Tool.Pnt(first), true), Convert.toPoint(oc.BRep_Tool.Pnt(last), true)] as [Point, Point];
      } finally {
        first.delete();
        last.delete();
      }
    });
    const meets = (a: Point, b: Point) => a.distanceTo(b) < FlatMerge.TOUCH;
    let joined = true;
    while (joined) {
      joined = false;
      for (let i = 0; i < segments.length && !joined; i++) {
        for (let j = i + 1; j < segments.length && !joined; j++) {
          const [a, b] = segments[i];
          const [c, d] = segments[j];
          const direction = a.vectorTo(b).normalize();
          const collinear = direction.cross(c.vectorTo(d).normalize()).length() < 1e-9;
          const ends = meets(b, c) ? [a, d] : meets(b, d) ? [a, c] : meets(a, c) ? [b, d] : meets(a, d) ? [b, c] : null;
          if (collinear && ends) {
            segments.splice(j, 1);
            segments[i] = ends as [Point, Point];
            joined = true;
          }
        }
      }
    }
    return segments.map(([from, to]) => {
      const [start, disposeStart] = Convert.toGpPnt(from);
      const [end, disposeEnd] = Convert.toGpPnt(to);
      const maker = new oc.BRepBuilderAPI_MakeEdge(start, end);
      const made = maker.Edge();
      try {
        return Edge.fromTopoDSEdge(oc.TopoDS.Edge(made));
      } finally {
        made.delete();
        maker.delete();
        disposeEnd();
        disposeStart();
      }
    });
  }

  /**
   * The edges along which two pieces touch in the flat with no bend joining
   * them there — a wall standing beside material that stays flat. A wall and
   * its bend's strip are joined along the strip's tangent line only. The
   * merge would close such a contact; it is added back as a cut.
   */
  private static contacts(pieces: Piece[], fused: Fused): TopoDS_Edge[] {
    const oc = getOC();
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    const edges = fused.images.map(faces => faces.flatMap(face => Explorer.findShapes(face, EDGE)));
    const kept: TopoDS_Edge[] = [];
    try {
      for (let i = 0; i < pieces.length; i++) {
        for (let j = i + 1; j < pieces.length; j++) {
          const [first, second] = [pieces[i], pieces[j]];
          if (first.node === second.node) {
            continue;
          }
          const neighbours = first.node.parent === second.node || second.node.parent === first.node;
          const strip = neighbours ? (first.strip ?? second.strip) : null;
          for (const edge of edges[i]) {
            if (!edges[j].some(other => other.IsSame(edge)) || kept.some(other => other.IsSame(edge))) {
              continue;
            }
            const typed = oc.TopoDS.Edge(edge);
            if (strip && FlatLines.tangentLineOf(typed, strip) !== null) {
              typed.delete();
              continue;
            }
            kept.push(typed);
          }
        }
      }
      return kept;
    } finally {
      edges.forEach(list => Explorer.deleteAll(list));
    }
  }

  /** The pairs of pieces (by index) that share more than a touch of area, with the corners of what they share. */
  private static overlaps(pieces: Piece[]): { first: number; second: number; points: Point[] }[] {
    const oc = getOC();
    const VERTEX = oc.TopAbs_ShapeEnum.TopAbs_VERTEX as TopAbs_ShapeEnum;
    const fused = FlatMerge.fuse(pieces);
    try {
      const pairs: { first: number; second: number; points: Point[] }[] = [];
      for (let i = 0; i < pieces.length; i++) {
        for (let j = i + 1; j < pieces.length; j++) {
          let shared = 0;
          const points: Point[] = [];
          for (const image of fused.images[i]) {
            if (fused.images[j].some(other => other.IsSame(image))) {
              shared += ShapeProps.surfaceArea(image);
              for (const vertex of Explorer.findShapes(image, VERTEX)) {
                const typed = oc.TopoDS.Vertex(vertex);
                points.push(Convert.toPoint(oc.BRep_Tool.Pnt(typed), true));
                typed.delete();
                vertex.delete();
              }
            }
          }
          if (shared > FlatMerge.OVERLAP_AREA) {
            pairs.push({ first: i, second: j, points });
          }
        }
      }
      return pairs;
    } finally {
      fused.release();
    }
  }

  /** The general fuse of every piece: each split where another crosses it, shared parts made one. */
  private static fuse(pieces: Piece[]): Fused {
    const oc = getOC();
    if (pieces.length === 1) {
      // The kernel's fuse wants two arguments; one face is its own fuse.
      const only = oc.TopoDS.Face(pieces[0].face.getShape());
      const image = oc.TopoDS.Face(only);
      return { shape: only, images: [[image]], release: () => { image.delete(); only.delete(); } };
    }
    const builder = new oc.BRepAlgoAPI_BuilderAlgo();
    const args = new oc.TopTools_ListOfShape();
    const progress = new oc.Message_ProgressRange();
    const images: TopoDS_Shape[][] = [];
    try {
      for (const piece of pieces) {
        args.Append(piece.face.getShape()).delete();
      }
      builder.SetArguments(args);
      builder.SetNonDestructive(true);
      builder.SetRunParallel(false);
      builder.Build(progress);
      if (!builder.IsDone() || builder.HasErrors()) {
        throw new Error("FlatPattern: the kernel could not join the unfolded faces");
      }
      for (const piece of pieces) {
        const raw = piece.face.getShape();
        const modified = ShapeOps.shapeListToArray(builder.Modified(raw));
        if (modified.length > 0) {
          images.push(modified);
        } else {
          images.push(builder.IsDeleted(raw) ? [] : [getOC().TopoDS.Face(raw)]);
        }
      }
      const shape = builder.Shape();
      return {
        shape,
        images,
        release: () => {
          images.forEach(list => Explorer.deleteAll(list));
          shape.delete();
        },
      };
    } catch (error) {
      images.forEach(list => Explorer.deleteAll(list));
      throw error;
    } finally {
      BooleanBuilders.release(builder);
      args.delete();
      progress.delete();
    }
  }

  /**
   * Whether two strips meet at an outside corner of the wall they both
   * leave: each strip's across direction points away from the other's run.
   * At an inside corner the walls themselves overlap: that is refused.
   */
  private static isOutsideCorner(first: Strip, second: Strip, pieces: Piece[]): boolean {
    if (first.node.parent !== second.node.parent || first.node.parent?.kind !== 'wall') {
      return false;
    }
    const corner = FlatMerge.cornerOf(first, second);
    if (!corner) {
      return false;
    }
    const runFirst = FlatMerge.runFrom(corner, first, pieces);
    const runSecond = FlatMerge.runFrom(corner, second, pieces);
    return first.across.dot(runSecond) < 0 && second.across.dot(runFirst) < 0;
  }

  /** Where the two strips' start lines cross; null for parallel ones. */
  private static cornerOf(first: Strip, second: Strip): Point | null {
    // first.origin + s·first.along = second.origin + t·second.along, in the flat's plane.
    const normal = first.along.cross(second.along);
    const area = normal.length();
    if (area < 1e-9) {
      return null;
    }
    const between = first.origin.vectorTo(second.origin);
    const s = between.cross(second.along).dot(normal) / (area * area);
    return first.origin.add(first.along.multiply(s));
  }

  /** Along the strip's start line, from `corner` into the strip. */
  private static runFrom(corner: Point, strip: Strip, pieces: Piece[]): Vector3d {
    const box = ShapeOps.getExactBoundingBox(pieces.find(piece => piece.strip === strip)!.face);
    const centre = new Point((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2, (box.minZ + box.maxZ) / 2);
    return corner.vectorTo(centre).dot(strip.along) >= 0 ? strip.along : strip.along.negate();
  }

  /**
   * The outside corner two overlapping pieces meet at: the bends leaving
   * their common wall towards each, when each piece is such a bend or the
   * wall right beyond it. Null for any other overlap.
   */
  private static cornerBetween(pieces: Piece[], first: Node, second: Node): Corner | null {
    const pathOf = (node: Node) => {
      const path: Node[] = [];
      for (let at: Node | null = node; at; at = at.parent) {
        path.push(at);
      }
      return path;
    };
    const [up, other] = [pathOf(first), pathOf(second)];
    const common = up.find(node => other.includes(node));
    if (!common || common.kind !== 'wall') {
      return null;
    }
    // The node just under the common wall on each path: the bend that leaves it.
    const [towardsFirst, towardsSecond] = [up[up.indexOf(common) - 1], other[other.indexOf(common) - 1]];
    if (!towardsFirst || !towardsSecond || towardsFirst === towardsSecond || up.indexOf(towardsFirst) > 1 || other.indexOf(towardsSecond) > 1) {
      return null;
    }
    const stripOf = (node: Node) => pieces.find(piece => piece.node === node)?.strip ?? null;
    const [one, two] = [stripOf(towardsFirst), stripOf(towardsSecond)];
    if (!one || !two || !FlatMerge.isOutsideCorner(one, two, pieces)) {
      return null;
    }
    const lines = FlatMerge.bisectorOf(pieces, one, two);
    return lines ? { first: one, second: two, ...lines, nodes: new Set() } : null;
  }

  /** Where the two strips' start lines cross, the bisector of the corner pointing out of it, and across it towards `first`. */
  private static bisectorOf(pieces: Piece[], first: Strip, second: Strip): { corner: Point; bisector: Vector3d; side: Vector3d } | null {
    const corner = FlatMerge.cornerOf(first, second);
    if (!corner) {
      return null;
    }
    const runFirst = FlatMerge.runFrom(corner, first, pieces);
    const runSecond = FlatMerge.runFrom(corner, second, pieces);
    const bisector = runFirst.add(runSecond).normalize().negate();
    const normal = first.across.cross(first.along).normalize();
    const side = normal.cross(bisector).normalize();
    return { corner, bisector, side: side.dot(runFirst) < 0 ? side.negate() : side };
  }

  /** Whether an overlap lies along the corner's bisector, within the skin's reach past the neutral layer. */
  private static alongBisector(corner: Corner, points: Point[], thickness: number): boolean {
    return points.every(point => Math.abs(corner.corner.vectorTo(point).dot(corner.side)) <= 2 * thickness);
  }

  /**
   * The overlapping pieces cut back to the corner's bisector, each keeping
   * its own side. Where the folded corner leaves a gap, each keeps its
   * distance from the bisector there, so the gap shows in the flat as a slit
   * along the bisector, open to the outside: a strip its distance at the
   * corner, a wall half its clearance from the other side's in the part.
   */
  private static trimCorner(model: SheetModel, pieces: Piece[], corner: Corner, side: SheetSide): void {
    const reach = FlatMerge.reachOf(pieces);
    const nodes = [...corner.nodes];
    const onFirst = (node: Node) => node === corner.first.node || node.parent === corner.first.node;
    for (const node of nodes) {
      const [strip, away] = onFirst(node) ? [corner.first, corner.side] : [corner.second, corner.side.negate()];
      let offset: number;
      if (node === strip.node) {
        const near = FlatMerge.nearestStart(pieces, strip, corner.corner);
        offset = near ? Math.max(0, corner.corner.vectorTo(near).dot(away)) : 0;
      } else {
        offset = FlatMerge.clearance(model, node, nodes.filter(other => onFirst(other) !== onFirst(node)), side) / 2;
      }
      FlatMerge.keepSide(pieces, node, corner.corner.add(away.multiply(offset)), corner.bisector, away, reach);
    }
  }

  /** The least distance in the part between a node's faces on `side` and the others'. */
  private static clearance(model: SheetModel, node: Node, others: Node[], side: SheetSide): number {
    const oc = getOC();
    const facesOf = (of: Node) => {
      const record = of.kind === 'wall' ? model.walls[of.id] : model.bends[of.id];
      const own = side === 'a' ? record.facesA : record.facesB;
      return (own.length > 0 ? own : (side === 'a' ? record.facesB : record.facesA)).map(face => face.getShape());
    };
    const mine = ShapeOps.makeCompoundRaw(facesOf(node));
    const theirs = ShapeOps.makeCompoundRaw(others.flatMap(facesOf));
    const progress = new oc.Message_ProgressRange();
    const calc = new oc.BRepExtrema_DistShapeShape(
      mine, theirs,
      oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN,
      oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad,
      progress,
    );
    try {
      return calc.IsDone() ? calc.Value() : 0;
    } finally {
      calc.delete();
      progress.delete();
      theirs.delete();
      mine.delete();
    }
  }

  /** The point of the strip's start line nearest `corner`: the end of its tangent edge there. */
  private static nearestStart(pieces: Piece[], strip: Strip, corner: Point): Point | null {
    let nearest: Point | null = null;
    for (const piece of pieces) {
      if (piece.strip !== strip) {
        continue;
      }
      for (const edge of FlatLines.extents(strip, [piece.face], 'start')) {
        for (const point of [edge.getFirstPoint(), edge.getLastPoint()]) {
          if (!nearest || corner.distanceTo(point) < corner.distanceTo(nearest)) {
            nearest = point;
          }
        }
        edge.dispose();
      }
    }
    return nearest;
  }

  /** Every piece of `node` cut to the half-plane through `corner` along `line`, on the `side` side. */
  private static keepSide(pieces: Piece[], node: Node, corner: Point, line: Vector3d, side: Vector3d, reach: number): void {
    const oc = getOC();
    const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum;
    const corners = [
      corner.add(line.multiply(-reach)),
      corner.add(line.multiply(reach)),
      corner.add(line.multiply(reach)).add(side.multiply(reach)),
      corner.add(line.multiply(-reach)).add(side.multiply(reach)),
    ].map(point => Convert.toGpPnt(point));
    const polygon = new oc.BRepBuilderAPI_MakePolygon(corners[0][0], corners[1][0], corners[2][0], corners[3][0], true);
    const wire = polygon.Wire();
    const maker = new oc.BRepBuilderAPI_MakeFace(wire, true);
    const half = maker.Face();
    try {
      for (let i = 0; i < pieces.length; i++) {
        if (pieces[i].node !== node) {
          continue;
        }
        const strip = pieces[i].strip;
        const progress = new oc.Message_ProgressRange();
        const common = new oc.BRepAlgoAPI_Common(pieces[i].face.getShape(), half, progress);
        try {
          if (!common.IsDone() || common.HasErrors()) {
            throw new Error("FlatPattern: the kernel could not trim a corner");
          }
          const result = common.Shape();
          try {
            const kept = Explorer.findShapes(result, FACE);
            const replacement = kept.map(face => {
              try {
                return { face: Face.fromTopoDSFace(oc.TopoDS.Face(face)), node: pieces[i].node, strip };
              } finally {
                face.delete();
              }
            });
            pieces[i].face.dispose();
            pieces.splice(i, 1, ...replacement);
            i += replacement.length - 1;
          } finally {
            result.delete();
          }
        } finally {
          BooleanBuilders.release(common);
          progress.delete();
        }
      }
    } finally {
      half.delete();
      maker.delete();
      wire.delete();
      polygon.delete();
      corners.forEach(([, dispose]) => dispose());
    }
  }

  /** Farther than the flat reaches: the size of a half-plane's face. */
  private static reachOf(pieces: Piece[]): number {
    let reach = 1;
    for (const piece of pieces) {
      const box = ShapeOps.getExactBoundingBox(piece.face);
      reach = Math.max(reach, Math.abs(box.minX), Math.abs(box.maxX), Math.abs(box.minY), Math.abs(box.maxY), Math.abs(box.minZ), Math.abs(box.maxZ));
    }
    return 4 * reach;
  }

  private static refuseOverlap(model: SheetModel, first: Node, second: Node, nodes: Node[], labelOf: (feature: SceneObject) => string): never {
    const walls = [...new Set([FlatMerge.wallOf(first, nodes), FlatMerge.wallOf(second, nodes)].filter((id): id is number => id !== null))]
      .sort((x, y) => x - y);
    const features = walls.map(id => model.walls[id].feature);
    const names = features.map(labelOf);
    const which = walls.length === 2 && names[0] === names[1]
      ? `two walls of ${names[0]}`
      : walls.length === 2 ? `the walls of ${names[0]} and ${names[1]}` : `a wall of ${names[0] ?? "the part"}`;
    throw new FlatPatternError(
      'overlap',
      `This part cannot be unfolded: the flat pattern overlaps itself (${which}).`,
      "Shorten or move one of them so they no longer cover each other once flat.",
      walls.flatMap(id => [...model.walls[id].facesA, ...model.walls[id].facesB]),
      walls,
    );
  }

  /** The wall a node stands for in an error: itself, or for a bend the wall it leads to (else the one it leaves). */
  private static wallOf(node: Node, nodes: Node[]): number | null {
    if (node.kind === 'wall') {
      return node.id;
    }
    const beyond = nodes.find(other => other.parent === node && other.kind === 'wall');
    if (beyond) {
      return beyond.id;
    }
    return node.parent ? FlatMerge.wallOf(node.parent, nodes) : null;
  }
}

/** The bend lines, the bends' tangent lines and the outline's longest edge. */
class FlatLines {
  /** How close a point must be to a tangent line to lie on it (mm). */
  private static readonly ON_LINE = 1e-6;

  /** The strip's centre line, clipped to its faces: one edge per stretch between holes and reliefs. */
  static centreLines(strip: Strip, faces: Face[]): Edge[] {
    const oc = getOC();
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    const middle = strip.middle.origin;
    const direction = strip.middle.along;
    let low = Infinity;
    let high = -Infinity;
    for (const face of faces) {
      const box = ShapeOps.getExactBoundingBox(face);
      for (const x of [box.minX, box.maxX]) {
        for (const y of [box.minY, box.maxY]) {
          for (const z of [box.minZ, box.maxZ]) {
            const along = middle.vectorTo(new Point(x, y, z)).dot(direction);
            low = Math.min(low, along);
            high = Math.max(high, along);
          }
        }
      }
    }
    const [from, disposeFrom] = Convert.toGpPnt(middle.add(direction.multiply(low - 1)));
    const [to, disposeTo] = Convert.toGpPnt(middle.add(direction.multiply(high + 1)));
    const maker = new oc.BRepBuilderAPI_MakeEdge(from, to);
    const line = maker.Edge();
    const lines: Edge[] = [];
    try {
      for (const face of faces) {
        const progress = new oc.Message_ProgressRange();
        const common = new oc.BRepAlgoAPI_Common(line, face.getShape(), progress);
        try {
          if (!common.IsDone() || common.HasErrors()) {
            throw new Error("FlatPattern: the kernel could not clip a bend line");
          }
          const result = common.Shape();
          try {
            for (const edge of Explorer.findShapes<TopoDS_Edge>(result, EDGE)) {
              lines.push(Edge.fromTopoDSEdge(oc.TopoDS.Edge(edge)));
              edge.delete();
            }
          } finally {
            result.delete();
          }
        } finally {
          BooleanBuilders.release(common);
          progress.delete();
        }
      }
      return FlatLines.joined(lines, strip.middle);
    } catch (error) {
      lines.forEach(edge => edge.dispose());
      throw error;
    } finally {
      line.delete();
      maker.delete();
      disposeTo();
      disposeFrom();
    }
  }

  /** The strip's own straight edges on its two tangent lines (or on one), start line first. The caller owns them. */
  static extents(strip: Strip, faces: Face[], only?: 'start' | 'end'): Edge[] {
    const oc = getOC();
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    const onStart: Edge[] = [];
    const onEnd: Edge[] = [];
    for (const face of faces) {
      for (const raw of Explorer.findShapes<TopoDS_Edge>(face.getShape(), EDGE)) {
        const typed = oc.TopoDS.Edge(raw);
        raw.delete();
        const at = FlatLines.tangentLineOf(typed, strip);
        if (at === null || (only && at !== only)) {
          typed.delete();
          continue;
        }
        (at === 'start' ? onStart : onEnd).push(Edge.fromTopoDSEdge(typed));
      }
    }
    return [...FlatLines.joined(onStart, { origin: strip.origin, along: strip.along }), ...FlatLines.joined(onEnd, strip.end)];
  }

  /** Which tangent line of the strip a straight edge lies on, if either. */
  static tangentLineOf(edge: TopoDS_Edge, strip: Strip): 'start' | 'end' | null {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Curve(edge);
    try {
      if (adaptor.GetType() !== oc.GeomAbs_CurveType.GeomAbs_Line) {
        return null;
      }
      const first = Convert.toPoint(adaptor.Value(adaptor.FirstParameter()), true);
      const last = Convert.toPoint(adaptor.Value(adaptor.LastParameter()), true);
      const off = (point: Point, line: FlatLine) => {
        const offset = line.origin.vectorTo(point);
        return offset.subtract(line.along.multiply(offset.dot(line.along))).length();
      };
      const on = (line: FlatLine) => off(first, line) < FlatLines.ON_LINE && off(last, line) < FlatLines.ON_LINE;
      if (on({ origin: strip.origin, along: strip.along })) {
        return 'start';
      }
      return on(strip.end) ? 'end' : null;
    } finally {
      adaptor.delete();
    }
  }

  /**
   * Edges on one line along the strip, in the order they run along its axis,
   * the ones that meet made one: one edge per stretch. (A bend face's edge
   * can come in pieces, split where a later feature touched it.)
   */
  private static joined(edges: Edge[], line: FlatLine): Edge[] {
    const oc = getOC();
    const at = (point: Point) => line.origin.vectorTo(point).dot(line.along);
    const spans = edges.map(edge => {
      const [first, last] = [edge.getFirstPoint(), edge.getLastPoint()];
      return at(first) <= at(last)
        ? { edge, from: at(first), to: at(last), start: first, end: last }
        : { edge, from: at(last), to: at(first), start: last, end: first };
    }).sort((x, y) => x.from - y.from);
    const runs: (typeof spans)[] = [];
    for (const span of spans) {
      const run = runs[runs.length - 1];
      if (run && span.from <= Math.max(...run.map(member => member.to)) + FlatLines.ON_LINE) {
        run.push(span);
      } else {
        runs.push([span]);
      }
    }
    return runs.map(run => {
      if (run.length === 1) {
        return run[0].edge;
      }
      const far = run.reduce((best, member) => member.to > best.to ? member : best);
      const [from, disposeFrom] = Convert.toGpPnt(run[0].start);
      const [to, disposeTo] = Convert.toGpPnt(far.end);
      const maker = new oc.BRepBuilderAPI_MakeEdge(from, to);
      const made = maker.Edge();
      try {
        run.forEach(member => member.edge.dispose());
        return Edge.fromTopoDSEdge(oc.TopoDS.Edge(made));
      } finally {
        made.delete();
        maker.delete();
        disposeTo();
        disposeFrom();
      }
    });
  }

  /** The direction of the longest straight edge of the faces' outer outlines; null when none is straight. */
  static longestOutlineEdge(faces: Face[]): Vector3d | null {
    const oc = getOC();
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    let best: { length: number; direction: Vector3d } | null = null;
    for (const face of faces) {
      const typed = oc.TopoDS.Face(face.getShape());
      const outer = oc.BRepTools.OuterWire(typed);
      try {
        for (const raw of Explorer.findShapes<TopoDS_Edge>(outer, EDGE)) {
          const edge = oc.TopoDS.Edge(raw);
          raw.delete();
          const adaptor = new oc.BRepAdaptor_Curve(edge);
          try {
            if (adaptor.GetType() !== oc.GeomAbs_CurveType.GeomAbs_Line) {
              continue;
            }
            const first = Convert.toPoint(adaptor.Value(adaptor.FirstParameter()), true);
            const last = Convert.toPoint(adaptor.Value(adaptor.LastParameter()), true);
            const chord = first.vectorTo(last);
            const length = chord.length();
            if (!best || length > best.length + 1e-9) {
              best = { length, direction: chord.normalize() };
            }
          } finally {
            adaptor.delete();
            edge.delete();
          }
        }
      } finally {
        outer.delete();
        typed.delete();
      }
    }
    return best ? best.direction : null;
  }
}
