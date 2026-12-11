import type { Edge } from "../../common/edge.js";
import type { Face } from "../../common/face.js";
import type { SceneObject } from "../../common/scene-object.js";
import type { BuiltRun } from "../../oc/sheet-metal/edge-wall-ops.js";
import { ClassifiedBuckets, type NamedBucketCarrier } from "../classified-buckets.js";
import type { ClassifiedFaces } from "../extrude-base.js";
import { FlangeGeometry } from "./flange-geometry.js";
import type { SheetRecord, SheetSide } from "./sheet-record.js";

/**
 * What the tools that grow sheet from an edge — flange, contour flange,
 * hem — share once their sections are swept: the record written from the
 * runs that swept each face, and the far end of the sections kept through
 * the fuse so the end edges can be named after it.
 */
export class EdgeSheet {
  /**
   * Writes `runs` — one sweep's walls and bends — into `record`: the
   * section's upper faces on `upperSide`, each wall's two faces, each
   * bend's with its numbers. Each wall's face on `profileFace` — the face
   * the profile is, or the side a flange or a hem folds towards — is a
   * start face, the other an end face.
   */
  static recordRuns(
    runs: BuiltRun[],
    upperSide: SheetSide,
    profileFace: 'upper' | 'lower',
    kFactor: number,
    record: SheetRecord,
    classified: ClassifiedFaces,
  ): void {
    const onSide = (upper: Face, lower: Face) => upperSide === 'a' ? { a: upper, b: lower } : { a: lower, b: upper };
    for (const built of runs) {
      if ('wall' in built.run) {
        record.walls.push(onSide(built.upper, built.lower));
        classified.startFaces.push(profileFace === 'upper' ? built.upper : built.lower);
        classified.endFaces.push(profileFace === 'upper' ? built.lower : built.upper);
        continue;
      }
      record.bends.push({
        ...onSide(built.upper, built.lower),
        radius: built.run.radius,
        angle: Math.abs(built.run.bend),
        kFactor,
        // A bend turning towards up has its upper face inside.
        insideOn: built.run.bend > 0 ? upperSide : FlangeGeometry.otherSide(upperSide),
      });
    }
  }
}

/** The state keys a tool keeps its sections' far end under. */
export type SheetTipKeys = { tip: string; start: string; end: string };

/**
 * The far end of a tool's sections — the faces the sweeps end on, and the
 * sheet's faces beside them on each side — kept as the tool's state so its
 * end edges can be named once the fuse has run: the two long edges of the
 * far end, where a flange or a hem goes next.
 */
export class SheetTips {
  constructor(private readonly keys: SheetTipKeys) {}

  /**
   * Keeps the faces of the far ends, and the faces of the last run beside
   * them — on `firstFace` (the side whose end edges come first), then on
   * the other.
   */
  keep(feature: SceneObject, farEnds: Face[], lastRuns: BuiltRun[], firstFace: 'upper' | 'lower'): void {
    const upperFirst = firstFace === 'upper';
    feature.setState(this.keys.tip, farEnds);
    feature.setState(this.keys.start, lastRuns.map(run => upperFirst ? run.upper : run.lower));
    feature.setState(this.keys.end, lastRuns.map(run => upperFirst ? run.lower : run.upper));
  }

  /** The kept faces carried through the tool's fuse. */
  follow(feature: SceneObject, carrier: NamedBucketCarrier): void {
    for (const key of [this.keys.tip, this.keys.start, this.keys.end]) {
      feature.setState(key, carrier.followFaces((feature.getState(key) as Face[] | undefined) ?? []));
    }
  }

  /**
   * The end edges are the long edges of the far ends — those beside the
   * first side, in the order of the sections, then the others; the start
   * and side edges are the rest.
   */
  nameEndEdges(feature: SceneObject): void {
    const faces = (key: string) => (feature.getState(key) as Face[] | undefined) ?? [];
    const tipEdges = ClassifiedBuckets.edgesOfFaces(faces(this.keys.tip));
    const bordering = (key: string): Edge[] => {
      const edges = ClassifiedBuckets.edgesOfFaces(faces(key));
      return tipEdges.filter(tip => edges.some(edge => edge.isSame(tip)));
    };
    const ends = [...bordering(this.keys.start), ...bordering(this.keys.end)];
    const starts = ((feature.getState('start-edges') as Edge[] | undefined) ?? [])
      .filter(edge => !ends.some(end => end.isSame(edge)));
    const sides = ((feature.getState('side-edges') as Edge[] | undefined) ?? [])
      .filter(edge => !ends.some(end => end.isSame(edge)));
    feature.setState('end-edges', ends);
    feature.setState('start-edges', starts);
    feature.setState('side-edges', sides);
  }
}
