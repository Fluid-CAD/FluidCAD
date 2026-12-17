import { BuildError } from "../../common/build-error.js";
import type { Edge } from "../../common/edge.js";
import type { Matrix4 } from "../../math/matrix4.js";
import type { Plane } from "../../math/plane.js";
import { Point } from "../../math/point.js";
import type { Vector3d } from "../../math/vector3d.js";
import { BendMath } from "../../oc/sheet-metal/bend-math.js";
import {
  EdgeSpan, EdgeWallOps, type EdgeFrame, type EdgePlacement, type EdgeRange, type EdgeWallSpec, type SectionRun,
} from "../../oc/sheet-metal/edge-wall-ops.js";
import { ReliefOps, type BendReliefShape, type BendReliefSite, type BendReliefSize } from "../../oc/sheet-metal/relief-ops.js";
import { mmTol } from "../../units/tolerance.js";
import type { ResolvedRules } from "./rules.js";
import type { WallAtEdge } from "./sheet-model.js";
import type { SheetSide } from "./sheet-record.js";

/** Where a flange sits relative to the edge it grows from. */
export type FlangePosition = 'material-inside' | 'material-outside' | 'bend-outside';

/** What a flange's length is measured from. */
export type FlangeMeasure = 'outer' | 'inner' | 'bend';

/** The edge a flange grows from: its frame on the side the flange folds towards, and which side of the sheet that is. */
export type FlangeSite = { frame: EdgeFrame; side: SheetSide };

/** What a flange statement asks for, every option resolved to a value. */
export type FlangeOptions = {
  /** The length as written, measured from `measure`; null for a flange that ends on a target. */
  length: number | null;
  angle: number;
  position: FlangePosition;
  measure: FlangeMeasure;
  radius: number;
  kFactor: number;
  placement: EdgePlacement;
  relief: BendReliefShape;
  reliefSize: BendReliefSize;
  /** The gap kept between walls that meet at a corner, and the width of a tear's cut. */
  gap: number;
};

/** A bend relief the flange cuts: where, and of what size. */
export type FlangeRelief = { site: BendReliefSite; type: BendReliefShape; size: BendReliefSize };

/** How a bend relief's refusals name the tool (`flange`) and the position that trims nothing (`position bend-outside`). */
export type ReliefWords = { tool: string; outside: string };

/** A flange worked out from its edge and its options: what to sweep, what to cut from the wall first. */
export type FlangeLayout = {
  site: FlangeSite;
  spec: EdgeWallSpec;
  range: EdgeRange;
  /** Where the bend starts, along the frame's `outward` from the edge: 0 or less. */
  bendLine: number;
  /** The wall's length past the end of the bend. */
  wallLength: number;
  reliefs: FlangeRelief[];
  /** How far into the wall, from the edge, a corner relief at one of its ends reaches; none without one. */
  cornerReach?: number;
};

/**
 * The arithmetic of a flange: the frame of its edge, where its bend starts
 * for each position, how long its wall is for each way of measuring, and
 * the reliefs a partial one needs. Nothing here reads a solid; the build
 * and the preview both lay a flange out through it.
 */
export class FlangeGeometry {
  static readonly POSITIONS: readonly FlangePosition[] = ['material-inside', 'material-outside', 'bend-outside'];
  static readonly MEASURES: readonly FlangeMeasure[] = ['outer', 'inner', 'bend'];

  /**
   * The frame of `edge` for a flange folding towards the face `found`
   * names — or, flipped, towards the wall's other face. The edge's start is
   * its end that keeps the wall on the left, seen from the side the flange
   * folds to.
   */
  static siteAt(found: WallAtEdge, edge: Edge, thickness: number, flip: boolean): FlangeSite {
    const along = flip ? found.edgeDir.multiply(-1) : found.edgeDir;
    const up = flip ? found.up.multiply(-1) : found.up;
    const first = edge.getFirstPoint();
    const last = edge.getLastPoint();
    const runsForward = first.vectorTo(last).dot(along) > 0;
    const start = runsForward ? first : last;
    // The picked edge lies on the face `found` names; flipped, the flange
    // folds towards the other face, one thickness through the sheet.
    const origin = flip ? start.add(up.multiply(thickness)) : start;
    return {
      frame: { origin, along, outward: found.outward, up, length: first.distanceTo(last) },
      side: flip ? FlangeGeometry.otherSide(found.side) : found.side,
    };
  }

  static otherSide(side: SheetSide): SheetSide {
    return side === 'a' ? 'b' : 'a';
  }

  /**
   * `site` and `range` as a copy moved by `matrix` has them. A mirror
   * turns the frame's hand, so the mirrored edge is read from its other
   * end, and the range with it.
   */
  static moved(site: FlangeSite, range: EdgeRange, matrix: Matrix4): { site: FlangeSite; range: EdgeRange } {
    const moved = FlangeGeometry.movedFrame(site.frame, matrix);
    return {
      site: { frame: moved.frame, side: site.side },
      range: moved.reversed ? FlangeGeometry.reversedRange(range, site.frame.length) : range,
    };
  }

  /**
   * `frame` moved by `matrix`. A mirror turns the frame's hand, so the
   * moved frame is read from the other end of its edge (`reversed`): a
   * position `s` along it is then `frame.length - s` along the moved one.
   */
  static movedFrame(frame: EdgeFrame, matrix: Matrix4): { frame: EdgeFrame; reversed: boolean } {
    const origin = frame.origin.transform(matrix);
    const direction = (vector: Vector3d): Vector3d => {
      const tip = new Point(frame.origin.x + vector.x, frame.origin.y + vector.y, frame.origin.z + vector.z).transform(matrix);
      return origin.vectorTo(tip).normalize();
    };
    const along = direction(frame.along);
    const outward = direction(frame.outward);
    const up = direction(frame.up);
    if (along.cross(up).dot(outward) > 0) {
      return { frame: { origin, along, outward, up, length: frame.length }, reversed: false };
    }
    return {
      frame: { origin: origin.add(along.multiply(frame.length)), along: along.multiply(-1), outward, up, length: frame.length },
      reversed: true,
    };
  }

  /** `range` along an edge of `length`, read from the edge's other end. */
  static reversedRange(range: EdgeRange, length: number): EdgeRange {
    return { start: length - range.start - range.length, length: range.length };
  }

  /** `layout` as a copy moved by `matrix` builds it: its frame, its ranges and its reliefs moved with it. */
  static movedLayout(layout: FlangeLayout, matrix: Matrix4): FlangeLayout {
    const length = layout.site.frame.length;
    const moved = FlangeGeometry.movedFrame(layout.site.frame, matrix);
    const range = (r: EdgeRange) => moved.reversed ? FlangeGeometry.reversedRange(r, length) : r;
    return {
      ...layout,
      site: { frame: moved.frame, side: layout.site.side },
      range: range(layout.range),
      spec: { ...layout.spec, frame: moved.frame, range: range(layout.spec.range) },
      reliefs: layout.reliefs.map(relief => ({
        ...relief,
        site: moved.reversed
          ? { ...relief.site, frame: moved.frame, at: length - relief.site.at, away: relief.site.away === 1 ? -1 : 1 }
          : { ...relief.site, frame: moved.frame },
      })),
    };
  }

  /**
   * How far past the end of the bend, back along the wall, the corner a
   * length is measured from lies: the outside or the inside setback. Up to 90° that
   * corner is where the two outside (inside) faces would meet were the bend
   * sharp. Past 90° that corner runs away — at 180° the faces never meet —
   * so the setback is taken at the supplementary angle, which is the same
   * at 90° and falls to nothing at 180°.
   */
  static setback(measure: FlangeMeasure, angle: number, radius: number, thickness: number): number {
    const sharp = Math.min(angle, 180 - angle);
    switch (measure) {
      case 'outer':
        return BendMath.setback(sharp, radius, thickness);
      case 'inner':
        return BendMath.insideSetback(sharp, radius);
      case 'bend':
        return 0;
    }
  }

  /**
   * Where the bend starts for `position`, along `outward` from the edge.
   * Material inside puts the flange's outside on the edge's plane: up to
   * 90° the corner its outside face makes with the wall's, past 90° the
   * outermost line of the bend — either way the part reaches no further
   * than it did. Material outside does the same with the inside face.
   * Bend outside starts the bend on the edge.
   */
  static bendLine(position: FlangePosition, angle: number, radius: number, thickness: number): number {
    switch (position) {
      case 'material-inside':
        return -(angle > 90 ? radius + thickness : BendMath.setback(angle, radius, thickness));
      case 'material-outside':
        return -(angle > 90 ? radius : BendMath.insideSetback(angle, radius));
      case 'bend-outside':
        return 0;
    }
  }

  /**
   * How far past the end of its bend a wall heading as `bendEnd` says runs
   * to meet `plane`; not a number for a wall that runs along the plane.
   */
  static reachToPlane(bendEnd: { point: Point; heading: Vector3d }, plane: Plane): number {
    const towards = plane.normal.dot(bendEnd.heading);
    if (Math.abs(towards) < 1e-9) { // unit: dimensionless
      return NaN;
    }
    return bendEnd.point.vectorTo(plane.origin).dot(plane.normal) / towards;
  }

  /** The section of a flange: its bend, then its wall. */
  static runs(angle: number, radius: number, wallLength: number): SectionRun[] {
    return [{ bend: angle, radius }, { wall: wallLength }];
  }

  /**
   * The flange `options` ask for on `site`. `reach`, for a flange that ends
   * on a target, answers the wall's length from where its bend ends.
   */
  static layout(
    site: FlangeSite,
    thickness: number,
    options: FlangeOptions,
    unit: string,
    reach?: (bendEnd: { point: Point; heading: Vector3d }) => number,
    range?: EdgeRange,
  ): FlangeLayout {
    const { frame } = site;
    const { angle, radius } = options;
    const show = (value: number) => `${EdgeSpan.rounded(value)} ${unit}`;
    if (!(angle > 0 && angle < 180)) {
      throw new BuildError(
        `flange: the angle must be more than 0° and less than 180°; got ${angle}.`,
        "90 folds the wall square to its base; for a wall folded flat back use hem().",
      );
    }
    if (!(radius > 0)) {
      throw new BuildError(
        `flange: the bend radius must be greater than 0; got ${radius}.`,
        "Give the inside radius, e.g. `.radius(1)`.",
      );
    }
    if (!(options.kFactor >= 0 && options.kFactor <= 1)) {
      throw new BuildError(
        `flange: the K-factor must be between 0 and 1; got ${options.kFactor}.`,
        "0 puts the layer that keeps its length on the inside face of the bend, 1 on the outside face.",
      );
    }
    const span = range ?? EdgeSpan.resolve(frame.length, options.placement, { noun: 'flange', unit });
    const bendLine = FlangeGeometry.bendLine(options.position, angle, radius, thickness);
    const bend: SectionRun = { bend: angle, radius };

    let wallLength: number;
    if (options.length === null) {
      const bendEnd = EdgeWallOps.sectionEnd({ frame, thickness, start: bendLine, runs: [bend], range: span });
      wallLength = reach ? reach(bendEnd) : NaN;
      if (!(wallLength > mmTol(1e-6))) {
        throw new BuildError(
          "The flange never reaches the target.",
          "Pick a target the wall runs into: change the angle, flip the flange, or give it a length instead.",
        );
      }
    } else {
      if (!(options.length > 0)) {
        throw new BuildError(
          `flange: the length must be greater than 0; got ${options.length}.`,
          "Give the wall's length, e.g. flange(40, edge).",
        );
      }
      const setback = FlangeGeometry.setback(options.measure, angle, radius, thickness);
      wallLength = options.length - setback;
      if (!(wallLength > mmTol(1e-6))) {
        throw new BuildError(
          `${show(options.length)} is shorter than the bend (${show(setback)}).`,
          `Measured from the ${options.measure} corner the flange must be longer than ${show(setback)}; `
          + "give a longer one, a smaller radius, or measure from the bend with `.from(\"bend\")`.",
        );
      }
    }

    return {
      site,
      range: span,
      bendLine,
      wallLength,
      spec: { frame, thickness, start: bendLine, runs: [bend, { wall: wallLength }], range: span },
      reliefs: FlangeGeometry.reliefs(frame, span, bendLine, options, unit),
    };
  }

  /** How the flange's relief refusals name it. */
  static readonly RELIEF_WORDS: ReliefWords = { tool: 'flange', outside: 'position bend-outside' };

  /**
   * The reliefs of a bend over `range` that starts `bendLine` in from the
   * edge: one at each end of the bend that stops inside the wall. A bend
   * that starts on the edge trims nothing and needs none; an end on the
   * edge's own end has none either. Shared by the flange and the hem;
   * `words` name the tool in the refusals.
   */
  static reliefs(
    frame: EdgeFrame,
    range: EdgeRange,
    bendLine: number,
    options: Pick<FlangeOptions, 'relief' | 'reliefSize' | 'gap'>,
    unit: string,
    words: ReliefWords = FlangeGeometry.RELIEF_WORDS,
  ): FlangeRelief[] {
    const tolerance = mmTol(1e-6);
    if (bendLine >= -tolerance) {
      return [];
    }
    const type = options.relief;
    const size: BendReliefSize = type === 'tear' ? { depth: 0, width: options.gap } : options.reliefSize;
    if (!(size.width > 0) || !(size.depth >= 0)) {
      throw new BuildError(
        `${words.tool}: a bend relief has a width greater than 0 and a depth of 0 or more; got ${size.width} and ${size.depth}.`,
        "Give both, e.g. `.relief(\"obround\", { depth: 1, width: 2 })`.",
      );
    }
    const show = (value: number) => `${EdgeSpan.rounded(value)} ${unit}`;
    const ends: { at: number; away: 1 | -1; room: number }[] = [
      { at: range.start, away: -1, room: range.start },
      { at: range.start + range.length, away: 1, room: frame.length - range.start - range.length },
    ];
    const reliefs: FlangeRelief[] = [];
    for (const end of ends) {
      if (end.room <= tolerance) {
        continue;
      }
      if (size.width >= end.room - tolerance) {
        throw new BuildError(
          `The ${type} bend relief is ${show(size.width)} wide; only ${show(end.room)} of the edge is left beside the flange.`,
          `Use a smaller relief or ${words.outside}.`,
        );
      }
      reliefs.push({ site: { frame, at: end.at, away: end.away, bendLine }, type, size });
    }
    return reliefs;
  }

  /** How far into the wall, from the edge, the flange's trim and reliefs cut. */
  static cutDepth(layout: FlangeLayout): number {
    const deepest = Math.max(0, ...layout.reliefs.map(relief => ReliefOps.reach(relief.type, relief.size)));
    return Math.max(-layout.bendLine + deepest, layout.cornerReach ?? 0);
  }

  /** The rules' values with the statement's overrides over them. */
  static options(
    rules: ResolvedRules,
    stated: {
      length: number | null; angle: number; position: FlangePosition; measure: FlangeMeasure;
      radius?: number; kFactor?: number; placement: EdgePlacement;
      relief?: BendReliefShape; reliefSize?: { depth?: number; width?: number };
      gap?: number;
    },
  ): FlangeOptions {
    return {
      length: stated.length,
      angle: stated.angle,
      position: stated.position,
      measure: stated.measure,
      radius: stated.radius ?? rules.radius,
      kFactor: stated.kFactor ?? rules.kFactor,
      placement: stated.placement,
      relief: stated.relief ?? rules.relief,
      reliefSize: {
        depth: stated.reliefSize?.depth ?? rules.reliefDepth,
        width: stated.reliefSize?.width ?? rules.reliefWidth,
      },
      gap: stated.gap ?? rules.gap,
    };
  }
}
