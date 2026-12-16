import type { Edge } from "../../common/edge.js";
import type { Face } from "../../common/face.js";
import type { Shape } from "../../common/shape.js";
import type { Solid } from "../../common/solid.js";
import type { SceneObject } from "../../common/scene-object.js";
import { Axis } from "../../math/axis.js";
import type { Plane } from "../../math/plane.js";
import type { Point } from "../../math/point.js";
import type { Vector3d } from "../../math/vector3d.js";
import { successorsOf } from "../../helpers/live-solids.js";
import { FUSED_INTO_STOCK_KEY } from "../../helpers/scene-helpers.js";
import { SubShapeLineage } from "../../helpers/sub-shape-lineage.js";
import { EdgeConvexityOps } from "../../oc/edge-convexity.js";
import { FaceIndex } from "../../oc/face-index.js";
import { FaceOps } from "../../oc/face-ops.js";
import { FaceQuery } from "../../oc/face-query.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { SheetMetalRules, type ResolvedRules } from "./rules.js";
import { SheetMetalPart } from "./sheet-metal-part.js";
import { SheetRecords, type KeptSheetRecord, type RecordEntry, type SheetOrder, type SheetSide } from "./sheet-record.js";

/** One flat region of the sheet as it stands in the solid. */
export type Wall = {
  /** Its place among the part's walls, in the order the tools recorded them. */
  id: number;
  /** Its faces on side A: one, or several where a cut split it. */
  facesA: Face[];
  facesB: Face[];
  /** The plane of its side A face (of its side B face, for a wall side A lost); null for a wall whose face is no plane. */
  plane: Plane | null;
  /** The tool that made it: the one that recorded it, or the maker its record names (a wall a rebend folded back names the tool that first made it). */
  feature: SceneObject;
  /** The record entry it is: the tool that recorded it and its place among that record's walls. */
  entry: RecordEntry;
  /**
   * The record entry it first was: `entry`, or for a wall recorded again
   * (a rebend's) the entry of the tool that made it, followed back through
   * the entries each record restores. What names the wall whatever was laid
   * flat and folded back since.
   */
  origin: RecordEntry;
};

/** One bend as it stands in the solid, with the numbers its tool recorded. */
export type Bend = {
  /** Its place among the part's bends, in the order the tools recorded them. */
  id: number;
  facesA: Face[];
  facesB: Face[];
  /** The axis of its cylinder, or of its cone; null for a bend whose faces are neither. */
  axis: Axis | null;
  /**
   * For a conical bend, the cone of its inside face: its apex and its
   * half-angle in radians (0 to π/2), `axis` running from the apex into the
   * cone. Null for a bend on a cylinder.
   */
  cone: BendCone | null;
  /** The inside radius. */
  radius: number;
  /** How far the sheet turns, in degrees. */
  angle: number;
  /** Whether it folds towards side A — the side side A's faces look out of. */
  up: boolean;
  kFactor: number;
  /** The walls it joins, by id: two, or fewer for a bend at the end of the sheet. */
  walls: number[];
  /** How far it runs along its axis; 0 without an axis. */
  length: number;
  /** The tool that made it, as for a wall. */
  feature: SceneObject;
  /** The record entry it is, as for a wall (its place among the record's bends). */
  entry: RecordEntry;
};

/** The cone a conical bend's inside face lies on. */
export type BendCone = { apex: Point; halfAngle: number };

/** An ordinary feature that added material to a sheet metal part: material no sheet metal tool recorded. */
export type ForeignMaterial = { feature: SceneObject };

/** A wall seen from one edge of its outline: what a tool that grows the sheet from that edge needs. */
export type WallAtEdge = {
  wall: Wall;
  /** The wall's face the edge bounds. */
  wallFace: Face;
  /** The narrow face on the edge's other side. */
  rimFace: Face;
  /** The side `wallFace` is on. */
  side: SheetSide;
  /** Along the edge, the way `wallFace`'s outline runs it. */
  edgeDir: Vector3d;
  /** In the wall's plane, away from the wall. */
  outward: Vector3d;
  /** Out of `wallFace`: the way a wall bent up from this edge turns. */
  up: Vector3d;
};

export type SheetModelFailureReason = 'no-rules' | 'not-sheet-metal' | 'edge-not-on-wall' | 'face-not-on-wall';

/** Why a solid, an edge or a face gave no answer, in words for the user. */
export type SheetModelFailure = {
  reason: SheetModelFailureReason;
  /** The faces the question was about, for the viewer to show. */
  faces: Face[];
  message: string;
  hint?: string;
};

/** Where the model finds the part's statements: a scene, or the objects built so far. */
export type SheetScene = { getAllSceneObjects(): SceneObject[] } | readonly SceneObject[];

/** A wall or a bend while the records are being put together: its faces as positions among the solid's. */
type Claim = {
  kind: 'wall' | 'bend';
  /** The tool it is told by: the one its record names as its maker, else the one that recorded it. */
  feature: SceneObject;
  /** The tool whose record holds it. */
  recorder: SceneObject;
  /** Its place among the walls (or the bends) of that record. */
  at: number;
  /** The entry it stands for again, when its record says so (a rebend's). */
  restores?: RecordEntry;
  a: Set<number>;
  b: Set<number>;
  numbers?: KeptSheetRecord['bends'][number];
};

/**
 * A sheet metal part as it stands: its two sides, its walls, its bends and
 * how they connect.
 *
 * Everything here is read from what the sheet metal tools recorded
 * (`SheetRecords`) and from the lineage the features after them left
 * (`SubShapeLineage`). Nothing looks at the solid to decide what a wall or a
 * bend is, and the thickness is the rules': a solid no sheet metal tool
 * built has no model, whatever its shape. The only geometry read is that of
 * faces the records already name — a wall's plane, a bend's axis.
 *
 * The one model made otherwise is a plain slab's ({@link slab}): a flat
 * plate no sheet metal tool built, which a request for flat patterns may
 * ask to have unfolded too. `SheetModel.of` never answers with one.
 */
export class SheetModel {
  /** The solid the model describes. */
  readonly solid: Solid;
  /** The rules the part's first tool built by. */
  readonly rules: ResolvedRules;
  /** The sheet thickness: the rules'. */
  readonly thickness: number;
  /** Every face on side A — walls and bends — in the solid's face order. */
  readonly sideA: Face[];
  readonly sideB: Face[];
  /** Every other face of the solid: the outline, and whatever cuts, holes and fillets left. */
  readonly rim: Face[];
  readonly walls: Wall[];
  readonly bends: Bend[];
  /** The ordinary features that added material, in file order; empty for a part made of sheet only. */
  readonly foreign: ForeignMaterial[];

  private constructor(init: Pick<SheetModel, 'solid' | 'rules' | 'thickness' | 'sideA' | 'sideB' | 'rim' | 'walls' | 'bends' | 'foreign'>) {
    this.solid = init.solid;
    this.rules = init.rules;
    this.thickness = init.thickness;
    this.sideA = init.sideA;
    this.sideB = init.sideB;
    this.rim = init.rim;
    this.walls = init.walls;
    this.bends = init.bends;
    this.foreign = init.foreign;
  }

  /** Per scene, the answer already given for each solid: a solid's content, and the features before it, never change within one. */
  private static readonly answers = new WeakMap<object, WeakMap<Solid, SheetModel | SheetModelFailure>>();

  static isFailure(answer: SheetModel | WallAtEdge | Wall | SheetModelFailure): answer is SheetModelFailure {
    return 'reason' in answer;
  }

  /**
   * The sheet model of `solid`, or why it has none: the part states no
   * rules, or no sheet metal tool built any of the solid.
   */
  static of(solid: Solid, scene: SheetScene): SheetModel | SheetModelFailure {
    if (SheetModel.isObjectList(scene)) {
      return SheetModel.assemble(solid, scene);
    }
    let answers = SheetModel.answers.get(scene);
    if (!answers) {
      answers = new WeakMap();
      SheetModel.answers.set(scene, answers);
    }
    let answer = answers.get(solid);
    if (!answer) {
      answer = SheetModel.assemble(solid, scene.getAllSceneObjects());
      answers.set(solid, answer);
    }
    return answer;
  }

  /**
   * The model of a plain slab: a flat plate of one thickness that no sheet
   * metal tool built, as `SlabSheets` read it off the solid. One wall, its
   * two flat sides, and no bend, so its flat pattern is its outline with
   * its holes. `maker` — the feature that made the body — stands for the
   * tool that made the wall, in the labels and in the wall's entry; it has
   * no record, so no statement names the wall after a rebuild. The rules
   * are the thickness found with the bend values left at their defaults:
   * a slab has no bend to read them.
   */
  static slab(init: { solid: Solid; maker: SceneObject; thickness: number; sideA: Face[]; sideB: Face[]; rim: Face[] }): SheetModel {
    const { solid, maker, thickness, sideA, sideB, rim } = init;
    const entry: RecordEntry = { recorder: maker, at: 0 };
    return new SheetModel({
      solid,
      rules: {
        thickness,
        radius: thickness,
        kFactor: SheetMetalRules.DEFAULT_K_FACTOR,
        relief: 'rectangle',
        reliefDepth: thickness / 2,
        reliefWidth: thickness,
        cornerRelief: 'square',
        gap: 0,
      },
      thickness,
      sideA,
      sideB,
      rim,
      walls: [{ id: 0, facesA: sideA, facesB: sideB, plane: FaceOps.tryGetPlane(sideA[0]), feature: maker, entry, origin: entry }],
      bends: [],
      foreign: [],
    });
  }

  private static isObjectList(scene: SheetScene): scene is readonly SceneObject[] {
    return Array.isArray(scene);
  }

  /**
   * The wall whose outline `edge` is on: the edge must lie between a wall's
   * face and a narrow face of the sheet. Any other edge is refused, naming
   * what it lies on instead.
   */
  static wallAtEdge(model: SheetModel, edge: Edge): WallAtEdge | SheetModelFailure {
    const faces = model.solid.getFacesOfEdge(edge);
    const refuse = (message: string, hint?: string): SheetModelFailure => ({ reason: 'edge-not-on-wall', faces, message, hint });
    if (faces.length !== 2) {
      return refuse("This edge is not an edge of the sheet metal part.");
    }
    const kinds = faces.map(face => model.kindOf(face));
    const wallAt = kinds.indexOf('wall');
    if (kinds[0] === 'wall' && kinds[1] === 'wall') {
      return refuse("This edge lies between two walls.", "Pick an edge on the outline of one wall.");
    }
    if (kinds.includes('bend')) {
      return refuse(
        wallAt >= 0 ? "This edge is where a wall meets a bend." : "This edge is on a bend.",
        "Pick an edge on the outline of a wall.",
      );
    }
    if (wallAt < 0) {
      return refuse(
        "This edge runs through the thickness of the sheet.",
        "Pick the edge of a wall's top or bottom face.",
      );
    }
    const wallFace = faces[wallAt];
    const rimFace = faces[1 - wallAt];
    const edgeDir = EdgeConvexityOps.tangentIn(edge, wallFace);
    if (!edgeDir) {
      return refuse("This edge is not an edge of the sheet metal part.");
    }
    const up = wallFace.calculateNormal();
    const { wall, side } = model.wallOf(wallFace)!;
    // The outline runs with the wall's material on its left, seen from outside.
    return { wall, wallFace, rimFace, side, edgeDir, outward: edgeDir.cross(up).normalize(), up };
  }

  /** The wall `face` is a face of; a bend, a narrow face or a face of another body is refused. */
  static wallAtFace(model: SheetModel, face: Face): Wall | SheetModelFailure {
    const own = model.solid.getFace(face.getShape());
    const refuse = (message: string, hint?: string): SheetModelFailure => ({ reason: 'face-not-on-wall', faces: [own ?? face], message, hint });
    if (!own) {
      return refuse("This face is not a face of the sheet metal part.");
    }
    switch (model.kindOf(own)) {
      case 'wall':
        return model.wallOf(own)!.wall;
      case 'bend':
        return refuse("This face is a bend, not a flat wall.", "Pick a flat face of the part.");
      default:
        return refuse("This face is on the thickness of the sheet, not on a wall.", "Pick the top or bottom face of a wall.");
    }
  }

  /**
   * The model's record as a feature keeps it for a body it made from this
   * one, face for face: `imageOf` answers the face the feature itself gave
   * for a face of this solid (null for one it dropped). Sides stay sides —
   * the image of a side A face is on side A — so a bend folds towards the
   * same side in the image as here.
   */
  imageRecord(imageOf: (face: Face) => Face | null): KeptSheetRecord {
    const images = (faces: Face[]) => faces.map(imageOf).filter((face): face is Face => face !== null);
    return {
      rules: this.rules,
      walls: this.walls.map(wall => ({ a: images(wall.facesA), b: images(wall.facesB) })),
      bends: this.bends.map(bend => ({
        a: images(bend.facesA),
        b: images(bend.facesB),
        radius: bend.radius,
        angle: bend.angle,
        kFactor: bend.kFactor,
        insideOn: bend.up ? 'a' : 'b',
        ...(bend.cone ? { conical: true } : {}),
      })),
      rim: images(this.rim),
    };
  }

  private kindOf(face: Face): 'wall' | 'bend' | 'rim' {
    if (this.wallOf(face)) {
      return 'wall';
    }
    return this.bends.some(bend => bend.facesA.includes(face) || bend.facesB.includes(face)) ? 'bend' : 'rim';
  }

  /** The wall holding `face` — one of the solid's own face wrappers — and the side it is on. */
  private wallOf(face: Face): { wall: Wall; side: SheetSide } | null {
    for (const wall of this.walls) {
      if (wall.facesA.includes(face)) {
        return { wall, side: 'a' };
      }
      if (wall.facesB.includes(face)) {
        return { wall, side: 'b' };
      }
    }
    return null;
  }

  private static assemble(solid: Solid, objects: readonly SceneObject[]): SheetModel | SheetModelFailure {
    const notSheetMetal: SheetModelFailure = {
      reason: 'not-sheet-metal',
      faces: [],
      message: "This body was not made with sheet metal tools.",
      hint: "Start it with tab() or contourFlange().",
    };
    const holder = objects.find(object => !object.isContainer() && object.getAddedShapes().includes(solid));
    if (!holder) {
      return notSheetMetal;
    }
    const part = SheetMetalPart.partOf(holder);
    const statesRules = objects.some(object =>
      object instanceof SheetMetalRules && object.getResolved() !== null && SheetMetalPart.partOf(object) === part);
    if (!statesRules) {
      return {
        reason: 'no-rules',
        faces: [],
        message: "This part has no sheet metal rules.",
        hint: "Add `sheetMetal(2)` (the sheet thickness) at the top of the part.",
      };
    }

    // A tool whose bodies never went to the solid's holder recorded nothing of it.
    const recorders = objects.filter(object =>
      SheetRecords.has(object) && SubShapeLineage.holdersFrom(object).includes(holder));
    const faces = solid.getFaces();
    const index = new FaceIndex(faces);
    try {
      const claims = SheetModel.claim(recorders, index);
      const walls = claims.filter(claim => claim.kind === 'wall');
      const bends = claims.filter(claim => claim.kind === 'bend');
      if (claims.length === 0) {
        return notSheetMetal;
      }
      const wallIdOf = new Map<number, number>();
      walls.forEach((wall, id) => [...wall.a, ...wall.b].forEach(position => wallIdOf.set(position, id)));
      const facesAt = (positions: Set<number>) => [...positions].sort((x, y) => x - y).map(position => faces[position]);
      const onSide = (side: SheetSide) => {
        const positions = new Set(claims.flatMap(claim => [...claim[side]]));
        return facesAt(positions);
      };
      const sideA = onSide('a');
      const sideB = onSide('b');
      const skin = new Set<Face>([...sideA, ...sideB]);
      const rules = SheetRecords.read(claims[0].recorder)!.rules;
      return new SheetModel({
        solid,
        rules,
        thickness: rules.thickness,
        sideA,
        sideB,
        rim: faces.filter(face => !skin.has(face)),
        walls: walls.map((wall, id): Wall => {
          const facesA = facesAt(wall.a);
          const facesB = facesAt(wall.b);
          const entry = { recorder: wall.recorder, at: wall.at };
          return {
            id, facesA, facesB, plane: FaceOps.tryGetPlane(facesA[0] ?? facesB[0]),
            feature: wall.feature, entry, origin: SheetModel.originOf(entry, wall.restores),
          };
        }),
        bends: bends.map((bend, id): Bend => {
          const facesA = facesAt(bend.a);
          const facesB = facesAt(bend.b);
          const numbers = bend.numbers!;
          return {
            id,
            facesA,
            facesB,
            ...(numbers.conical
              ? SheetModel.coneOf(numbers.insideOn === 'a' ? [...facesA, ...facesB] : [...facesB, ...facesA])
              : { ...SheetModel.cylinderOf([...facesA, ...facesB]), cone: null }),
            radius: numbers.radius,
            angle: numbers.angle,
            up: numbers.insideOn === 'a',
            kFactor: numbers.kFactor,
            walls: SheetModel.wallsBeside([...facesA, ...facesB], solid, index, wallIdOf),
            feature: bend.feature,
            entry: { recorder: bend.recorder, at: bend.at },
          };
        }),
        foreign: SheetModel.foreignMaterial(solid, holder, objects),
      });
    } finally {
      index.delete();
    }
  }

  /** The wall entry `entry` first was: itself, or the one it restores, followed back to a record that restores nothing. */
  private static originOf(entry: RecordEntry, restores: RecordEntry | undefined): RecordEntry {
    let origin = entry;
    const seen = new Set<SceneObject>([entry.recorder]);
    for (let next = restores; next && !seen.has(next.recorder); next = SheetRecords.read(next.recorder)?.walls[next.at]?.restores) {
      seen.add(next.recorder);
      origin = next;
    }
    return origin;
  }

  /**
   * The walls and bends the records give the solid, in the order they were
   * recorded. Each recorded face is followed to the faces standing for it
   * in the solid now. Where two records name the same faces, the later one
   * wins: a tool that reshapes a wall records the walls and bends it leaves,
   * and the wall it took them from keeps only what the tool did not name.
   * The exception is a wall recorded again exactly as an earlier wall
   * stands — material added in a wall's own plane merges into its faces —
   * which is that wall, and stays the earlier tool's. The narrow faces a
   * tool recorded claim nothing: whatever is on neither side is rim.
   *
   * A wall or bend that a tool's records take whole — every face of it
   * gone to the tool's walls and bends — hands them its place in the order:
   * the tool's walls and bends that took from it stand where it stood. So
   * an unbend that joins two walls and the bend between into one keeps that
   * wall where the first of them was, and the part's first wall stays the
   * first. A record with an `order` (a rebend's) then puts the walls and
   * bends it names back in that order (see {@link inOrder}): the ids come
   * back as they were.
   */
  private static claim(recorders: SceneObject[], index: FaceIndex): Claim[] {
    let claims: Claim[] = [];
    const owner = new Map<number, Claim>();
    const inSolid = (shape: Shape) => index.positionOf(shape) >= 0;
    for (const feature of recorders) {
      const held = new Set(claims.filter(claim => claim.a.size + claim.b.size > 0));
      const own: { claim: Claim; from: Set<Claim> }[] = [];
      const take = (claim: Claim) => {
        const from = new Set<Claim>();
        for (const position of [...claim.a, ...claim.b]) {
          const earlier = owner.get(position);
          if (earlier) {
            earlier.a.delete(position);
            earlier.b.delete(position);
            from.add(earlier);
          }
          owner.set(position, claim);
        }
        own.push({ claim, from });
      };
      const standing = (recorded: Face[]) => new Set(
        SubShapeLineage.asTheyStand(recorded, feature, { settled: inSolid })
          .map(face => index.positionOf(face))
          .filter(position => position >= 0),
      );
      const record = SheetRecords.read(feature)!;
      record.walls.forEach((wall, at) => {
        const a = standing(wall.a);
        const b = standing(wall.b);
        if (a.size + b.size === 0 || SheetModel.isStandingWall(a, b, owner)) {
          return;
        }
        take({ kind: 'wall', feature: wall.maker ?? feature, recorder: feature, at, restores: wall.restores, a, b });
      });
      record.bends.forEach((bend, at) => {
        const a = standing(bend.a);
        const b = standing(bend.b);
        if (a.size + b.size === 0) {
          return;
        }
        take({ kind: 'bend', feature: bend.maker ?? feature, recorder: feature, at, restores: bend.restores, a, b, numbers: bend });
      });
      // Each earlier claim this tool emptied gives its place to the tool's claims that took from it.
      const emptied = (claim: Claim) => held.has(claim) && claim.a.size + claim.b.size === 0;
      const heirs = new Map<Claim, Claim[]>();
      const after: Claim[] = [];
      for (const { claim, from } of own) {
        const place = claims.find(earlier => from.has(earlier) && emptied(earlier));
        if (place) {
          heirs.set(place, [...(heirs.get(place) ?? []), claim]);
        } else {
          after.push(claim);
        }
      }
      claims = [...claims.flatMap(earlier => [...(heirs.get(earlier) ?? []), earlier]), ...after];
      if (record.order) {
        claims = SheetModel.inOrder(claims, record.order);
      }
    }
    return claims.filter(claim => claim.a.size + claim.b.size > 0);
  }

  /**
   * `claims` with those `order` names put back in its order, in the places
   * they hold between them; the rest where they are. A claim is named by
   * its own entry, or by the entry it restores: a wall a rebend parted
   * again stands for the wall the unbend read, a wall neither touched for
   * itself. So the ids come back as the unbend found them, whatever the
   * claims of the tools before made of the faces in between.
   */
  private static inOrder(claims: Claim[], order: SheetOrder): Claim[] {
    const same = (x: RecordEntry, y: RecordEntry | undefined) => !!y && x.recorder === y.recorder && x.at === y.at;
    const rankOf = (claim: Claim): number => {
      const entries = claim.kind === 'wall' ? order.walls : order.bends;
      const own = entries.findIndex(entry => same(entry, { recorder: claim.recorder, at: claim.at }));
      return own >= 0 ? own : entries.findIndex(entry => same(entry, claim.restores));
    };
    const out = [...claims];
    for (const kind of ['wall', 'bend'] as const) {
      const slots = claims.flatMap((claim, slot) => (claim.kind === kind && rankOf(claim) >= 0 ? [slot] : []));
      const ranked = slots.map(slot => claims[slot]).sort((x, y) => rankOf(x) - rankOf(y));
      slots.forEach((slot, at) => { out[slot] = ranked[at]; });
    }
    return out;
  }

  /** Whether sides `a` and `b` are, face for face, one wall already claimed. */
  private static isStandingWall(a: Set<number>, b: Set<number>, owner: Map<number, Claim>): boolean {
    const first = owner.get([...a, ...b][0]);
    if (!first || first.kind !== 'wall') {
      return false;
    }
    const same = (mine: Set<number>, theirs: Set<number>) =>
      mine.size === theirs.size && [...mine].every(position => theirs.has(position));
    return same(a, first.a) && same(b, first.b);
  }

  /**
   * The axis of the cylinder a bend's faces lie on and how far the bend
   * runs along it, read from the faces the record names.
   */
  private static cylinderOf(faces: Face[]): { axis: Axis | null; length: number } {
    const round = faces.filter(face => FaceQuery.forBuilding.surfaceType(face) === 'cylinder');
    if (round.length === 0) {
      return { axis: null, length: 0 };
    }
    const axis = FaceOps.axialSurfaceAxis(round[0]);
    if (!axis) {
      return { axis: null, length: 0 };
    }
    // Every face of one bend is cut from a cylinder about the same axis, so
    // each measures its reach along it from the same origin.
    const along = (face: Face) => {
      const own = FaceOps.axialSurfaceAxis(face)!;
      const shift = (own.origin.x - axis.origin.x) * axis.direction.x
        + (own.origin.y - axis.origin.y) * axis.direction.y
        + (own.origin.z - axis.origin.z) * axis.direction.z;
      const sign = own.direction.dot(axis.direction) < 0 ? -1 : 1;
      const { vMin, vMax } = FaceQuery.getSurfaceVBounds(face);
      return [shift + sign * vMin, shift + sign * vMax];
    };
    const reach = round.flatMap(along);
    return { axis, length: Math.max(...reach) - Math.min(...reach) };
  }

  /**
   * The cone a conical bend's faces lie on, read from the first of `faces`
   * that is one — the inside face's, given first: its axis from the apex
   * into the cone, and how far the bend runs along it.
   */
  private static coneOf(faces: Face[]): { axis: Axis | null; length: number; cone: BendCone | null } {
    const round = faces.filter(face => FaceQuery.forBuilding.surfaceType(face) === 'cone');
    const surface = round.length > 0 ? FaceQuery.buildingClassOf(round[0]) : null;
    if (!surface?.axis || !surface.apex || surface.semiAngle === undefined) {
      return { axis: null, length: 0, cone: null };
    }
    const apex = surface.apex;
    // From the apex into the cone: the way the face lies from it.
    const raw = round[0].getShape() as never;
    const middle = FaceOps.pointAtRaw(raw, FaceOps.uvCentreRaw(raw));
    const towards = apex.vectorTo(middle).dot(surface.axis.direction) >= 0 ? 1 : -1;
    const direction = surface.axis.direction.normalize().multiply(towards);
    const reach = round.flatMap(face => {
      const box = ShapeOps.getExactBoundingBox(face.getShape());
      return [box.minX, box.maxX].flatMap(x => [box.minY, box.maxY].flatMap(y => [box.minZ, box.maxZ].map(z =>
        (x - apex.x) * direction.x + (y - apex.y) * direction.y + (z - apex.z) * direction.z)));
    });
    return {
      axis: new Axis(apex, direction),
      length: Math.max(...reach) - Math.min(...reach),
      cone: { apex, halfAngle: Math.abs(surface.semiAngle) },
    };
  }

  /** The walls whose faces share an edge with one of a bend's `faces`, by id, in order. */
  private static wallsBeside(faces: Face[], solid: Solid, index: FaceIndex, wallIdOf: Map<number, number>): number[] {
    const beside = new Set<number>();
    for (const face of faces) {
      for (const edge of face.getEdges()) {
        for (const neighbour of solid.getFacesOfEdge(edge)) {
          const wall = wallIdOf.get(index.positionOf(neighbour));
          if (wall !== undefined) {
            beside.add(wall);
          }
        }
      }
    }
    return [...beside].sort((x, y) => x - y);
  }

  /**
   * The ordinary features whose material is in `solid`, in file order: the
   * solid is followed back through every feature that took a body to make
   * it. A feature that is no sheet metal tool brought material of its own
   * when it made a body from nothing, or fused one into the bodies it took;
   * one that only cut, rounded or moved what it took brought none. A
   * feature that made the body as the image of another (a mirror kept as a
   * new body) is named when the body it mirrored held such material.
   */
  private static foreignMaterial(solid: Solid, holder: SceneObject, objects: readonly SceneObject[]): ForeignMaterial[] {
    const found = new Set<SceneObject>();
    const seen = new Set<Shape>();
    const visit = (body: Shape, heldBy: SceneObject) => {
      if (seen.has(body)) {
        return;
      }
      seen.add(body);
      const taken: { body: Shape; heldBy: SceneObject }[] = [];
      for (const object of objects) {
        for (const removal of object.getRemovedShapes()) {
          if (!removal.soft && removal.removedBy === heldBy && removal.shape.isBody() && successorsOf(removal).includes(body)) {
            taken.push({ body: removal.shape, heldBy: object });
          }
        }
      }
      const broughtMaterial = SheetRecords.has(heldBy)
        ? SheetRecords.holdsUnrecordedMaterial(heldBy, body)
        : taken.length === 0 || heldBy.getState(FUSED_INTO_STOCK_KEY) === true;
      if (broughtMaterial) {
        found.add(heldBy);
      }
      taken.forEach(source => visit(source.body, source.heldBy));
    };
    visit(solid, holder);
    return objects.filter(object => found.has(object)).map(feature => ({ feature }));
  }
}
