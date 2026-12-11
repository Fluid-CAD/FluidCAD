import type { Face } from "../../common/face.js";
import type { Shape } from "../../common/shape.js";
import type { SceneObject } from "../../common/scene-object.js";
import { BucketDefs } from "../../common/bucket-defs.js";
import type { NamedBucketCarrier } from "../classified-buckets.js";
import type { ResolvedRules } from "./rules.js";

/** One of the two large sides of the sheet. A tool that starts a part says which is A; every tool after continues it. */
export type SheetSide = 'a' | 'b';

/** One flat region of the sheet, as the tool built it: its face on each side. */
export type WallRecord = { a: Face; b: Face };

/** One bend, as the tool built it: its cylindrical face on each side, and the numbers it was built with. */
export type BendRecord = {
  a: Face;
  b: Face;
  /** The inside radius. */
  radius: number;
  /** How far the sheet turns, in degrees: 90 is an L, 180 a closed hem, more a teardrop or a roll. */
  angle: number;
  kFactor: number;
  /** The side the inside (smaller) face is on: the side the sheet folds towards. */
  insideOn: SheetSide;
};

/**
 * What one sheet metal tool wrote down about the solid it built: which
 * faces are the two sides of each wall, which are each bend, and the narrow
 * faces around them. The tool fills it from its own construction — it knows
 * which edge of its cross-section swept each face — never by looking at the
 * result.
 */
export type SheetRecord = {
  walls: WallRecord[];
  bends: BendRecord[];
  /** The narrow faces the tool made, one thickness wide. */
  rim: Face[];
};

/** A wall as the tool's state keeps it: what the tool's own fuse left of each face. */
export type KeptWall = { a: Face[]; b: Face[] };

/** A bend as the tool's state keeps it. */
export type KeptBend = Omit<BendRecord, 'a' | 'b'> & { a: Face[]; b: Face[] };

/** A record as its tool's state keeps it, with the rules the tool built by. */
export type KeptSheetRecord = {
  rules: ResolvedRules;
  walls: KeptWall[];
  bends: KeptBend[];
  rim: Face[];
};

/** Which members of a bucket one wall or bend is: positions in the bucket's list. */
type Pairing = { a: number[]; b: number[] };

/** The part of a record that is no face: the rules, and which bucket members pair up. */
type RecordIndex = {
  rules: ResolvedRules;
  /** `a` counts in the side A bucket, `b` in the side B bucket. */
  walls: Pairing[];
  /** Both count in the bend bucket. */
  bends: (Pairing & Omit<BendRecord, 'a' | 'b'>)[];
};

/**
 * A sheet metal tool's record as its state holds it.
 *
 * The faces live in four buckets beside `start-faces` and `side-faces` —
 * side A, side B, bends, rim — so whatever keeps a bucket valid keeps the
 * record valid: the feature's own fuse, a repeat's copies (each rebuilds
 * and records again), the disposal passes. Which side A face goes with
 * which side B face, and each bend's numbers, are kept beside them as
 * positions in those buckets.
 */
export class SheetRecords {
  /** State key of the pairing and the numbers. */
  private static readonly INDEX_KEY = 'sheet-record';
  /** State key of the bodies made from a body with material no tool recorded. */
  private static readonly UNRECORDED_KEY = 'sheet-unrecorded-bodies';

  /** Whether `object` is a sheet metal tool that recorded what it built. */
  static has(object: SceneObject): boolean {
    return object.getState(SheetRecords.INDEX_KEY) !== undefined;
  }

  /**
   * Keep `record` as `target`'s, with the `rules` it was built by — the
   * faces as the tool built them. A tool whose solid is then fused or cut
   * into the scene follows with {@link carry}.
   */
  static write(target: SceneObject, record: SheetRecord, rules: ResolvedRules): void {
    SheetRecords.check(record);
    SheetRecords.store(target, {
      rules,
      walls: record.walls.map(wall => ({ a: [wall.a], b: [wall.b] })),
      bends: record.bends.map(({ a, b, ...numbers }) => ({ ...numbers, a: [a], b: [b] })),
      rim: [...record.rim],
    });
  }

  /**
   * Keep `record` as `target`'s as it stands: the record of a body `target`
   * made from one a sheet metal tool built, each face the image the
   * operation itself gave of a recorded face — a mirror's image of a part.
   */
  static keep(target: SceneObject, record: KeptSheetRecord): void {
    SheetRecords.store(target, record);
  }

  /**
   * Note that `body`, which `target` made from a sheet metal body, came
   * with material no sheet metal tool recorded: the body it was made from
   * had some.
   */
  static noteUnrecordedMaterial(target: SceneObject, body: Shape): void {
    const noted = (target.getState(SheetRecords.UNRECORDED_KEY) as Shape[] | undefined) ?? [];
    target.setState(SheetRecords.UNRECORDED_KEY, [...noted, body]);
  }

  /** Whether `holder` made `body` from a body holding material no sheet metal tool recorded. */
  static holdsUnrecordedMaterial(holder: SceneObject, body: Shape): boolean {
    return ((holder.getState(SheetRecords.UNRECORDED_KEY) as Shape[] | undefined) ?? []).includes(body);
  }

  /**
   * Carry `target`'s record across the operation that placed its solid in
   * the scene: each face becomes what the result holds of it — several
   * faces where the operation split it, none where it swallowed it. Returns
   * the as-built faces the record no longer names, for the caller to free
   * with its other build temporaries.
   */
  static carry(target: SceneObject, carrier: NamedBucketCarrier): Shape[] {
    const kept = SheetRecords.read(target);
    if (!kept) {
      return [];
    }
    const before = SheetRecords.facesOf(kept);
    const carried: KeptSheetRecord = {
      rules: kept.rules,
      walls: kept.walls.map(wall => ({ a: carrier.followFaces(wall.a), b: carrier.followFaces(wall.b) })),
      bends: kept.bends.map(bend => ({ ...bend, a: carrier.followFaces(bend.a), b: carrier.followFaces(bend.b) })),
      rim: carrier.followFaces(kept.rim),
    };
    SheetRecords.store(target, carried);
    const after = new Set<Shape>(SheetRecords.facesOf(carried));
    return before.filter(face => !after.has(face));
  }

  /** `object`'s record, or null for an object that is no sheet metal tool or has not built. */
  static read(object: SceneObject): KeptSheetRecord | null {
    const index = object.getState(SheetRecords.INDEX_KEY) as RecordIndex | undefined;
    if (!index) {
      return null;
    }
    const bucket = (key: string) => (object.getState(key) as Face[] | undefined) ?? [];
    const sideA = bucket(BucketDefs.SHEET.sideA);
    const sideB = bucket(BucketDefs.SHEET.sideB);
    const bends = bucket(BucketDefs.SHEET.bends);
    const pick = (faces: Face[], positions: number[]) => positions.map(position => faces[position]);
    return {
      rules: index.rules,
      walls: index.walls.map(wall => ({ a: pick(sideA, wall.a), b: pick(sideB, wall.b) })),
      bends: index.bends.map(({ a, b, ...numbers }) => ({ ...numbers, a: pick(bends, a), b: pick(bends, b) })),
      rim: [...bucket(BucketDefs.SHEET.rim)],
    };
  }

  /** Every face a kept record names, walls first. */
  private static facesOf(record: KeptSheetRecord): Face[] {
    return [
      ...record.walls.flatMap(wall => [...wall.a, ...wall.b]),
      ...record.bends.flatMap(bend => [...bend.a, ...bend.b]),
      ...record.rim,
    ];
  }

  private static store(target: SceneObject, record: KeptSheetRecord): void {
    const sideA: Face[] = [];
    const sideB: Face[] = [];
    const bends: Face[] = [];
    const place = (bucket: Face[], faces: Face[]): number[] => faces.map(face => bucket.push(face) - 1);
    const index: RecordIndex = {
      rules: record.rules,
      walls: record.walls.map(wall => ({ a: place(sideA, wall.a), b: place(sideB, wall.b) })),
      bends: record.bends.map(({ a, b, ...numbers }) => ({ ...numbers, a: place(bends, a), b: place(bends, b) })),
    };
    target.setState(BucketDefs.SHEET.sideA, sideA);
    target.setState(BucketDefs.SHEET.sideB, sideB);
    target.setState(BucketDefs.SHEET.bends, bends);
    target.setState(BucketDefs.SHEET.rim, [...record.rim]);
    target.setState(SheetRecords.INDEX_KEY, index);
  }

  /**
   * A record a tool cannot have meant: a wall or a bend with a side it did
   * not name, or bend numbers no bend has. These are mistakes in the tool,
   * not in the model, so they are plain errors.
   */
  private static check(record: SheetRecord): void {
    record.walls.forEach((wall, at) => {
      if (!wall.a || !wall.b) {
        throw new Error(`Sheet record: wall ${at} does not name its face on both sides.`);
      }
    });
    record.bends.forEach((bend, at) => {
      if (!bend.a || !bend.b) {
        throw new Error(`Sheet record: bend ${at} does not name its face on both sides.`);
      }
      if (!(bend.radius > 0)) {
        throw new Error(`Sheet record: bend ${at} has radius ${bend.radius}; a bend has an inside radius greater than 0.`);
      }
      if (!(bend.angle > 0 && bend.angle < 360)) {
        throw new Error(`Sheet record: bend ${at} has angle ${bend.angle}; a bend turns by more than 0° and less than 360°.`);
      }
      if (!(bend.kFactor >= 0 && bend.kFactor <= 1)) {
        throw new Error(`Sheet record: bend ${at} has K-factor ${bend.kFactor}; it lies between 0 and 1.`);
      }
      if (bend.insideOn !== 'a' && bend.insideOn !== 'b') {
        throw new Error(`Sheet record: bend ${at} does not say which side its inside face is on.`);
      }
    });
  }
}
