import type { Geom_BSplineCurve, TopoDS_Wire } from "ocjs-fluidcad";
import { getOC } from "../init.js";
import { Vector3d } from "../../math/vector3d.js";
import { NCollections } from "../ncollection.js";
import { SectionCurve, WireSection } from "./section-curve.js";
import { SectionPin, SectionPins } from "./section-pins.js";
import { SectionCorrespondence } from "./section-correspondence.js";
import { CurveData } from "./curve-data.js";
import { ConicArcs, ConicFrame } from "./conic-arc.js";
import { closestCurveParameter } from "./curve-eval.js";

/** One profile as a compatible section: poles only — knots/degree/weights are shared. */
export interface CompatibleSection {
  poles: number[][];
  /** Centroid of the section (uniform parameter sampling). */
  centroid: Vector3d;
  /** Unit section normal, consistently oriented from first section towards last. */
  normal: Vector3d;
}

/**
 * Sections reduced to a common B-spline basis: every section shares the same
 * degree, knot vector, and weight vector, differing only in poles — exactly
 * the form a skinned `Geom_BSplineSurface` needs (its u-basis is this shared
 * basis; its v-poles come from interpolating matching pole columns).
 */
export interface CompatibleSections {
  degree: number;
  knots: number[];
  multiplicities: number[];
  /** Shared weight vector, or null when all sections are polynomial. */
  weights: number[] | null;
  /**
   * Interior knots where at least one section has a real tangent kink
   * (profile corners). The skinned surface must be split into separate
   * faces there — a corner buried inside one face renders with smeared
   * normals and offers no edge to select or fillet.
   */
  creases: number[];
  /**
   * Interior parameters already aligned across every section — user
   * connections and automatically matched corners (the seam pin is implicit
   * at 0). Any later re-proportioning must keep them where they are.
   */
  pins: SectionPin[];
  sections: CompatibleSection[];
}

/** One parameter every section is re-proportioned around. */
interface AlignmentSplit {
  /** The parameter on each section. */
  values: number[];
  /** Guide rail index, or null for a pin that stays put. */
  rail: number | null;
  pin: SectionPin | null;
}

/**
 * Brings profile wires onto a common B-spline basis for skinning:
 *
 * 1. each wire becomes a single clamped curve over [0, 1] (`SectionCurve`),
 * 2. winding directions are made consistent along the loft (an open
 *    section is turned to run the way its neighbour does, end to end),
 * 3. seams follow the first connection, matching corner cycles, or (for
 *    smooth/unequal-corner profiles) the nearest previous seam; an open
 *    section's seam is its start,
 * 4. connection pins are ordered, validated and re-proportioned together,
 * 5. degrees are raised and knot vectors merged to a common union,
 * 6. weight vectors must then agree across sections — when they don't (e.g.
 *    a circle lofted to a rectangle), all rational pieces are re-approximated
 *    as polynomials and the pipeline reruns once, making everything weightless.
 */
export class SectionCompatibility {
  private static readonly SAMPLES = 128;
  /** Knots closer than this (curves live on [0, 1]) are treated as one. */
  private static readonly KNOT_TOLERANCE = 1e-9;
  /**
   * A seam this close to a C0 knot (or to the existing seam) moves onto it.
   * Closest-point searches lose precision near a corner's distance minimum,
   * and a split that near a knot leaves a sliver span in every section.
   */
  private static readonly SEAM_KNOT_TOLERANCE = 1e-6;
  /**
   * A rail contact this close (in section parameter) to an aligned pin on
   * every profile rides that pin. Contacts come from a closest-point search
   * bounded by the rail tolerance, so they can sit a little off the knot.
   */
  private static readonly PIN_CONTACT_TOLERANCE = 1e-4;
  private static readonly WEIGHT_TOLERANCE = 1e-9;
  /** Tangent turns above this (radians) across a knot count as a profile corner. */
  private static readonly CREASE_ANGLE = 0.01;
  /**
   * Relative curvature jumps above this across a knot count as a feature
   * boundary (e.g. the tangent line→arc junctions of an offset wire's
   * rounded corner). Well below any real feature transition, well above the
   * ~1% wobble of polynomial-approximated conics.
   */
  private static readonly CREASE_CURVATURE_JUMP = 0.3;

  static build(wires: TopoDS_Wire[], pins?: SectionPins): CompatibleSections {
    // Mixed rational/polynomial sections can never share a weight vector —
    // skip the doomed rational pass and go straight to the polynomial one.
    const sections = SectionCompatibility.readSections(wires);
    const rationalCount = sections.filter(section => section.curve.IsRational()).length;
    const mixed = rationalCount > 0 && rationalCount < sections.length;
    if (!mixed) {
      const firstTry = SectionCompatibility.buildFromCurves(sections, pins);
      if (firstTry) {
        return firstTry;
      }
    } else {
      for (const section of sections) {
        section.curve.delete();
      }
    }

    const secondTry = SectionCompatibility.buildFromCurves(
      SectionCompatibility.readSections(wires, true), pins,
    );
    if (!secondTry) {
      throw new Error("Loft sections could not be reduced to a common rational basis.");
    }
    return secondTry;
  }

  private static readSections(wires: TopoDS_Wire[], forcePolynomial = false): WireSection[] {
    const sections: WireSection[] = [];
    try {
      for (const wire of wires) {
        sections.push(SectionCurve.fromWireWithVertices(wire, forcePolynomial));
      }
      return sections;
    } catch (error) {
      for (const section of sections) {
        section.curve.delete();
      }
      throw error;
    }
  }

  /**
   * Re-proportions every section's parameterization so that the given
   * per-section parameters land on shared targets (their cross-section
   * averages), then re-unifies the basis. Rail-guided lofts use this to make
   * each rail's contact sit at one parameter on every profile — otherwise
   * the surface's flow lines (and any profile corner riding a rail) drift
   * away from the rail between and at the profiles.
   *
   * `sectionParams[k]` lists the contact parameters of section k, one per
   * rail, in matching order across sections. Parameters at the seam are
   * aligned already and are ignored. The sections' existing pins join the
   * rails as one ordered split list, so connections and matched corners keep
   * their parameters: a rail riding a pinned vertex takes the pin's
   * parameter, a rail crossing a user connection is an error, and a rail
   * crossing an automatically matched corner releases that corner. Returns
   * the input unchanged when there is nothing to align, when two rails swap
   * order between profiles, or when the re-unified sections would lose their
   * shared weight vector (exotic rational cases degrade gracefully).
   */
  static alignParameters(
    compatible: CompatibleSections,
    sectionParams: number[][],
  ): { compatible: CompatibleSections; targets: (number | null)[] } {
    const sectionCount = compatible.sections.length;
    const railCount = sectionParams[0].length;
    const railTargets = new Array<number | null>(railCount).fill(null);
    const interior = (u: number) => u > 1e-4 && u < 1 - 1e-4;

    // Split exactly at the unified knot a pin became, not an ulp beside it.
    const knotOf = (u: number) =>
      compatible.knots.find(knot => Math.abs(knot - u) <= SectionCompatibility.KNOT_TOLERANCE) ?? u;
    let splits: AlignmentSplit[] = compatible.pins
      .filter(pin => interior(pin.parameter))
      .map(pin => ({ values: new Array<number>(sectionCount).fill(knotOf(pin.parameter)), rail: null, pin }));
    let railSplits = 0;
    for (let g = 0; g < railCount; g++) {
      // Rails aligned by the seam itself (or wrapping across it on some
      // profile) are left alone; only rails interior on every profile move.
      if (!sectionParams.every(params => interior(params[g]))) {
        continue;
      }
      const pinned = compatible.pins.find(pin => sectionParams.every(params =>
        Math.abs(params[g] - pin.parameter) <= SectionCompatibility.PIN_CONTACT_TOLERANCE));
      if (pinned) {
        railTargets[g] = pinned.parameter;
        continue;
      }
      splits.push({ values: sectionParams.map(params => params[g]), rail: g, pin: null });
      railSplits++;
    }
    if (railSplits === 0) {
      return { compatible, targets: railTargets };
    }

    const ordered = SectionCompatibility.orderSplits(splits);
    if (!ordered) {
      return { compatible, targets: railTargets };
    }
    splits = ordered;

    const targets = splits.map(split => split.pin
      ? split.values[0]
      : split.values.reduce((sum, u) => sum + u, 0) / sectionCount);
    for (const [j, split] of splits.entries()) {
      if (split.rail !== null) {
        railTargets[split.rail] = targets[j];
      }
    }

    const aligned = splits.every((split, j) =>
      split.values.every(u => Math.abs(u - targets[j]) < SectionCompatibility.KNOT_TOLERANCE),
    );
    if (aligned) {
      return { compatible, targets: railTargets };
    }

    const curves = compatible.sections.map((section, k) => {
      const curve = CurveData.build({
        poles: section.poles,
        weights: compatible.weights,
        knots: compatible.knots,
        multiplicities: compatible.multiplicities,
        degree: compatible.degree,
      });

      try {
        return SectionPins.reproportion(curve, splits.map(split => split.values[k]), targets);
      } finally {
        curve.delete();
      }
    });

    const pins = compatible.pins.filter(pin =>
      !interior(pin.parameter) || splits.some(split => split.pin === pin));
    const rebuilt = SectionCompatibility.rebuildAligned(curves, compatible, pins);
    if (!rebuilt) {
      for (const split of splits) {
        if (split.rail !== null) {
          railTargets[split.rail] = null;
        }
      }
      return { compatible, targets: railTargets };
    }
    return { compatible: rebuilt, targets: railTargets };
  }

  /**
   * Sorts the splits by their first-section parameter and checks that every
   * section agrees on that order. Returns null when two rails disagree; a
   * rail crossing a user connection throws; an automatically matched corner
   * in a rail's way is released and the check restarts without it.
   */
  private static orderSplits(splits: AlignmentSplit[]): AlignmentSplit[] | null {
    const sorted = [...splits].sort((a, b) => a.values[0] - b.values[0]);
    const sectionCount = sorted[0]?.values.length ?? 0;
    for (let k = 1; k < sectionCount; k++) {
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          const a = sorted[i];
          const b = sorted[j];
          if ((b.values[k - 1] - a.values[k - 1]) * (b.values[k] - a.values[k]) > 0) {
            continue;
          }
          const rail = a.rail ?? b.rail;
          const pin = a.pin ?? b.pin;
          if (rail === null || pin === null) {
            return null;
          }
          if (pin.connection !== null) {
            throw new Error(
              `Loft guide ${rail + 1} crosses connection ${pin.connection + 1} between profile ${k} and profile ${k + 1}.`,
            );
          }
          return SectionCompatibility.orderSplits(splits.filter(split => split.pin !== pin));
        }
      }
    }
    return sorted;
  }

  /**
   * The same sections on a finer basis: `knots` inserted once each into
   * every section. The curves do not change.
   */
  static insertKnots(compatible: CompatibleSections, knots: number[]): CompatibleSections {
    if (knots.length === 0) {
      return compatible;
    }
    const datas = compatible.sections.map(section => {
      const curve = CurveData.build({
        poles: section.poles,
        weights: compatible.weights,
        knots: compatible.knots,
        multiplicities: compatible.multiplicities,
        degree: compatible.degree,
      });
      const [values, disposeValues] = NCollections.toArray1Double(knots);
      const [mults, disposeMults] = NCollections.toArray1Int(knots.map(() => 1));
      try {
        curve.InsertKnots(values, mults, SectionCompatibility.KNOT_TOLERANCE, false);
        return CurveData.read(curve);
      } finally {
        disposeValues();
        disposeMults();
        curve.delete();
      }
    });
    return {
      ...compatible,
      knots: datas[0].knots,
      multiplicities: datas[0].multiplicities,
      weights: datas[0].weights,
      sections: compatible.sections.map((section, i) => ({ ...section, poles: datas[i].poles })),
    };
  }

  /** Re-unifies re-proportioned section curves, keeping the original frames. */
  private static rebuildAligned(
    curves: Geom_BSplineCurve[],
    original: CompatibleSections,
    pins: SectionPin[],
  ): CompatibleSections | null {
    try {
      SectionCompatibility.unifyDegree(curves);
      SectionCompatibility.unifyKnots(curves);

      const datas = curves.map(curve => CurveData.read(curve));
      const poleCount = datas[0].poles.length;
      for (const data of datas) {
        if (data.poles.length !== poleCount) {
          return null;
        }
      }

      const weights = SectionCompatibility.sharedWeights(datas.map(data => data.weights), poleCount);
      if (weights === undefined) {
        return null;
      }

      return {
        degree: datas[0].degree,
        knots: datas[0].knots,
        multiplicities: datas[0].multiplicities,
        weights,
        creases: SectionCompatibility.mergeCreases(curves, pins.map(pin => pin.parameter)),
        pins,
        sections: datas.map((data, i) => ({
          poles: data.poles,
          centroid: original.sections[i].centroid,
          normal: original.sections[i].normal,
        })),
      };
    } finally {
      for (const curve of curves) {
        curve.delete();
      }
    }
  }

  /**
   * Returns null when the sections end up with mismatched weight vectors.
   * Closed sections have their seams set first ({@link seamClosed}); an
   * open section's seam is given — its ends correspond by definition —
   * once the sections run the same way ({@link orientOpen}). From there
   * both are one problem ({@link unify}).
   */
  private static buildFromCurves(sections: WireSection[], pins?: SectionPins): CompatibleSections | null {
    const curves = sections.map(section => section.curve);
    try {
      if (sections.some(section => section.closed !== sections[0].closed)) {
        throw new Error("Loft profiles must be all closed or all open.");
      }
      const { frames, pins: aligned } = sections[0].closed
        ? SectionCompatibility.seamClosed(curves, sections, pins)
        : { frames: SectionCompatibility.orientOpen(curves), pins: [] };
      return SectionCompatibility.unify(curves, frames, aligned);
    } finally {
      for (const curve of curves) {
        curve.delete();
      }
    }
  }

  /**
   * The seams of closed sections: windings made to agree, then each seam
   * moved to the first pinned vertex — a connection, or a corner of the
   * matched cycles — with the other pins aligned around it, or chained to
   * its neighbour's seam when nothing is pinned. `curves` (the sections'
   * curves) are replaced as they move. Answers the sections' frames and
   * the aligned pins.
   */
  private static seamClosed(
    curves: Geom_BSplineCurve[],
    sections: WireSection[],
    pins?: SectionPins,
  ): { frames: { centroid: Vector3d; normal: Vector3d }[]; pins: SectionPin[] } {
    let parameters: number[][] | undefined = pins?.parameters(sections)
      ?? sections.map(section => section.vertices.map(vertex => vertex.parameter));
    const frames = SectionCompatibility.orientConsistently(
      curves, parameters, sections.map(section => section.conic),
    );
    if (!pins) {
      parameters = SectionCorrespondence.parameters(sections, curves, parameters);
    }
    let aligned: SectionPin[] = [];
    if (parameters && parameters[0].length > 0) {
      for (let k = 0; k < curves.length; k++) {
        const seam = parameters[k][0];
        curves[k] = SectionCompatibility.moveSeam(curves[k], seam);
        parameters[k] = SectionPins.snapToJunctions(
          curves[k],
          parameters[k].map(u => u >= seam ? u - seam : 1 + u - seam),
        );
      }
      aligned = SectionPins.align(curves, parameters, pins !== undefined);
    } else {
      SectionCompatibility.alignSeams(curves, sections, frames);
    }
    return { frames, pins: aligned };
  }

  /**
   * Sections whose seams are set, on one basis: degrees raised, knot
   * vectors merged — so each section's vertices split every other where
   * they land, by arc length from the seam — and weights shared. Null when
   * the weights cannot be.
   */
  private static unify(
    curves: Geom_BSplineCurve[],
    frames: { centroid: Vector3d; normal: Vector3d }[],
    pins: SectionPin[],
  ): CompatibleSections | null {
    SectionCompatibility.unifyDegree(curves);
    SectionCompatibility.unifyKnots(curves);

    const datas = curves.map(curve => CurveData.read(curve));

    const poleCount = datas[0].poles.length;
    for (const data of datas) {
      if (data.poles.length !== poleCount) {
        throw new Error("Loft internal error: unified sections have differing pole counts.");
      }
    }

    const weights = SectionCompatibility.sharedWeights(datas.map(data => data.weights), poleCount);
    if (weights === undefined) {
      return null;
    }

    return {
      degree: datas[0].degree,
      knots: datas[0].knots,
      multiplicities: datas[0].multiplicities,
      weights,
      // Even tangent junctions can become surface creases when the spans
      // to either side traverse the profiles at different relative speeds.
      creases: SectionCompatibility.mergeCreases(curves, pins.map(pin => pin.parameter)),
      pins,
      sections: datas.map((data, i) => ({
        poles: data.poles,
        centroid: frames[i].centroid,
        normal: frames[i].normal,
      })),
    };
  }

  /**
   * Makes open sections run the same way along the loft, so the result
   * does not depend on how each was drawn: from the second on, a section
   * is reversed when its ends lie nearer the previous section's ends
   * crossed (start to end) than straight (start to start). Answers each
   * section's frame: the centre of its outline, and the normal of the
   * plane it lies in, turned along the loft as a closed section's is. A
   * section in no one plane (a straight line) takes the loft's advance
   * there for its normal.
   */
  private static orientOpen(curves: Geom_BSplineCurve[]): { centroid: Vector3d; normal: Vector3d }[] {
    const oc = getOC();
    const point = new oc.gp_Pnt();
    const ends = (curve: Geom_BSplineCurve) => [0, 1].map(t => {
      curve.D0(t, point);
      return new Vector3d(point.X(), point.Y(), point.Z());
    });
    try {
      for (let k = 1; k < curves.length; k++) {
        const [start, end] = ends(curves[k]);
        const [previousStart, previousEnd] = ends(curves[k - 1]);
        const straight = start.subtract(previousStart).length() + end.subtract(previousEnd).length();
        const crossed = start.subtract(previousEnd).length() + end.subtract(previousStart).length();
        if (crossed < straight) {
          curves[k].Reverse();
        }
      }
    } finally {
      point.delete();
    }

    const sections = curves.map(curve => SectionCompatibility.openFrame(curve));
    const last = sections.length - 1;
    const frames: { centroid: Vector3d; normal: Vector3d }[] = [];
    for (const [k, section] of sections.entries()) {
      const advance = sections[Math.min(k + 1, last)].centroid.subtract(sections[Math.max(k - 1, 0)].centroid);
      let normal = section.normal
        ?? (advance.length() > 1e-12 ? advance.normalize() : frames[k - 1]?.normal ?? new Vector3d(0, 0, 1));
      if (normal.dot(k === 0 ? advance : frames[k - 1].normal) < 0) {
        normal = normal.multiply(-1);
      }
      frames.push({ centroid: section.centroid, normal });
    }
    return frames;
  }

  /**
   * Centre and plane normal of an open section: the centre of its samples'
   * chords weighted by length, and the normal of the widest triangle its
   * samples span — none for a straight section.
   */
  private static openFrame(curve: Geom_BSplineCurve): { centroid: Vector3d; normal: Vector3d | null } {
    const points = SectionCompatibility.samplePoints(curve, SectionCompatibility.SAMPLES, false)
      .map(([x, y, z]) => new Vector3d(x, y, z));
    let centre = new Vector3d(0, 0, 0);
    let total = 0;
    for (let i = 0; i + 1 < points.length; i++) {
      const chord = points[i + 1].subtract(points[i]).length();
      centre = centre.add(points[i].add(points[i + 1]).multiply(chord / 2));
      total += chord;
    }
    if (total < 1e-12) {
      throw new Error("Loft profile is degenerate (zero total length).");
    }

    const first = points[0];
    const far = points.reduce((best, p) => (p.subtract(first).length() > best.subtract(first).length() ? p : best));
    const span = far.subtract(first);
    const normal = points
      .map(p => span.cross(p.subtract(first)))
      .reduce((best, n) => (n.length() > best.length() ? n : best));
    const flat = normal.length() > 1e-9 * span.length() * span.length();
    return { centroid: centre.multiply(1 / total), normal: flat ? normal.normalize() : null };
  }

  /**
   * The shared weight vector: null if every section is polynomial, the common
   * vector if all rational sections agree (after normalizing to weight 1 on
   * the first pole), and undefined — "no shared basis" — otherwise.
   */
  private static sharedWeights(
    weightVectors: (number[] | null)[],
    poleCount: number,
  ): number[] | null | undefined {
    if (weightVectors.every(w => w === null)) {
      return null;
    }

    const normalized = weightVectors.map(w => {
      if (w === null) {
        return new Array<number>(poleCount).fill(1);
      }
      const scale = 1 / w[0];
      return w.map(value => value * scale);
    });

    const reference = normalized[0];
    for (const candidate of normalized) {
      for (let i = 0; i < poleCount; i++) {
        if (Math.abs(candidate[i] - reference[i]) > SectionCompatibility.WEIGHT_TOLERANCE) {
          return undefined;
        }
      }
    }
    if (reference.every(w => Math.abs(w - 1) < SectionCompatibility.WEIGHT_TOLERANCE)) {
      return null;
    }
    return reference;
  }

  /**
   * Makes all sections wind the same way along the loft: the first section's
   * normal (from its winding, via Newell's method) is oriented towards the
   * next centroid, then each further section is flipped whenever its winding
   * normal opposes its predecessor's. Reversing the curve flips its normal.
   */
  private static orientConsistently(
    curves: Geom_BSplineCurve[],
    parameters?: number[][],
    conics?: (ConicFrame | undefined)[],
  ): { centroid: Vector3d; normal: Vector3d }[] {
    const frames = curves.map((curve, i) => SectionCompatibility.sectionFrame(curve, conics?.[i]));
    const reverse = (i: number) => {
      curves[i].Reverse();
      frames[i] = { ...frames[i], normal: frames[i].normal.multiply(-1) };
      if (parameters) {
        parameters[i] = parameters[i].map(u => u === 0 ? 0 : 1 - u);
      }
    };

    if (curves.length > 1) {
      const advance = frames[1].centroid.subtract(frames[0].centroid);
      if (advance.length() > 1e-9 && frames[0].normal.dot(advance) < 0) {
        reverse(0);
      }
    }

    for (let i = 1; i < curves.length; i++) {
      if (frames[i].normal.dot(frames[i - 1].normal) < 0) {
        reverse(i);
      }
    }

    return frames;
  }

  /**
   * Centre and winding normal (Newell's method) of a section. The centre is
   * that of the outline itself — a conic's own, otherwise the samples'
   * chords weighted by length — so it does not lean towards wherever the
   * curve's parameter runs slowest.
   */
  private static sectionFrame(curve: Geom_BSplineCurve, conic?: ConicFrame): { centroid: Vector3d; normal: Vector3d } {
    const points = SectionCompatibility.samplePoints(curve, SectionCompatibility.SAMPLES);

    let cx = 0;
    let cy = 0;
    let cz = 0;
    let total = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      const chord = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      cx += (a[0] + b[0]) / 2 * chord;
      cy += (a[1] + b[1]) / 2 * chord;
      cz += (a[2] + b[2]) / 2 * chord;
      total += chord;
    }
    if (total < 1e-12) {
      throw new Error("Loft profile is degenerate (no measurable winding).");
    }
    const centroid = conic
      ? new Vector3d(conic.center[0], conic.center[1], conic.center[2])
      : new Vector3d(cx / total, cy / total, cz / total);

    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      const ax = a[0] - centroid.x;
      const ay = a[1] - centroid.y;
      const az = a[2] - centroid.z;
      const bx = b[0] - centroid.x;
      const by = b[1] - centroid.y;
      const bz = b[2] - centroid.z;
      nx += ay * bz - az * by;
      ny += az * bx - ax * bz;
      nz += ax * by - ay * bx;
    }
    const normal = new Vector3d(nx, ny, nz);
    if (normal.length() < 1e-12) {
      throw new Error("Loft profile is degenerate (no measurable winding).");
    }

    return { centroid, normal: normal.normalize() };
  }

  /**
   * Chains the seams (curve origins) of neighbouring sections, so the
   * skinned surface doesn't twist. Each seam goes where the neighbour's
   * points to, the offset between the two sections taken out first:
   *
   * - a section with vertices takes the nearest one. A seam is a wall edge;
   *   put anywhere else it cuts an edge of the profile in two.
   * - a whole circle or ellipse has no vertex and is turned along itself;
   * - any other closed curve is split at the nearest point and
   *   re-concatenated (closed clamped curves can't shift their origin in
   *   place).
   *
   * The chain starts from the first section that has vertices and keeps that
   * section's own seam — the vertex its wire starts at — so the sections
   * free to turn follow the ones that are not.
   */
  private static alignSeams(
    curves: Geom_BSplineCurve[],
    sections: WireSection[],
    frames: { centroid: Vector3d }[],
  ) {
    const oc = getOC();
    const point = new oc.gp_Pnt();
    const pointAt = (curve: Geom_BSplineCurve, t: number) => {
      curve.D0(t, point);
      return [point.X(), point.Y(), point.Z()];
    };
    const vertices = (curve: Geom_BSplineCurve) => {
      const parameters: number[] = [];
      for (let i = 2; i < curve.NbKnots(); i++) {
        if (curve.Multiplicity(i) >= curve.Degree()) {
          parameters.push(curve.Knot(i));
        }
      }
      return parameters;
    };

    const align = (i: number, neighbour: number) => {
      const shift = frames[i].centroid.subtract(frames[neighbour].centroid);
      const seam = pointAt(curves[neighbour], 0);
      const target = [seam[0] + shift.x, seam[1] + shift.y, seam[2] + shift.z];

      const conic = sections[i].conic;
      if (conic) {
        const t = SectionCompatibility.closestParameter(curves[i], target);
        const data = CurveData.read(curves[i]);
        data.poles = ConicArcs.turn(data.poles, conic, pointAt(curves[i], 0), pointAt(curves[i], t));
        curves[i].delete();
        curves[i] = CurveData.build(data);
        return;
      }

      const candidates = vertices(curves[i]);
      if (candidates.length === 0) {
        curves[i] = SectionCompatibility.moveSeam(curves[i], SectionCompatibility.closestParameter(curves[i], target));
        return;
      }
      let nearest = 0;
      let gap = Infinity;
      for (const t of [0, ...candidates]) {
        const candidate = pointAt(curves[i], t);
        const distance = Math.hypot(candidate[0] - target[0], candidate[1] - target[1], candidate[2] - target[2]);
        // The current seam wins a tie: symmetric profiles keep their start.
        if (distance < gap - 1e-9 * Math.max(1, gap)) {
          gap = distance;
          nearest = t;
        }
      }
      curves[i] = SectionCompatibility.moveSeam(curves[i], nearest);
    };

    try {
      const origin = Math.max(0, curves.findIndex((curve, i) => !sections[i].conic && vertices(curve).length > 0));
      for (let i = origin + 1; i < curves.length; i++) {
        align(i, i - 1);
      }
      for (let i = origin - 1; i >= 0; i--) {
        align(i, i + 1);
      }
    } finally {
      point.delete();
    }
  }

  /** Parameter of the point on the curve closest to `target` (sampling + golden-section refine). */
  private static closestParameter(curve: Geom_BSplineCurve, target: number[]): number {
    const oc = getOC();
    const point = new oc.gp_Pnt();
    const result = closestCurveParameter(t => {
      curve.D0(t, point);
      return [point.X(), point.Y(), point.Z()];
    }, target);
    point.delete();
    return result;
  }

  /**
   * Returns the curve re-parameterized so its origin sits at parameter `t`
   * (splitting and re-concatenating), consuming the input. The two halves
   * keep their parameter widths, so the move is a pure shift — every other
   * parameter u becomes `u - t` (mod 1), which is what lets connection pins
   * follow the seam by arithmetic. `t` snaps to a C0 knot within
   * `SEAM_KNOT_TOLERANCE`; no-op when that knot is the existing seam.
   */
  private static moveSeam(curve: Geom_BSplineCurve, t: number): Geom_BSplineCurve {
    const oc = getOC();
    // Closest-point refinement can land a few ulps off a corner. Splitting
    // there introduces a tiny extra span (and can corrupt concatenation).
    let snapped = t;
    let distance = SectionCompatibility.SEAM_KNOT_TOLERANCE;
    for (let i = 1; i <= curve.NbKnots(); i++) {
      const gap = Math.abs(t - curve.Knot(i));
      if (curve.Multiplicity(i) >= curve.Degree() && gap <= distance) {
        snapped = curve.Knot(i);
        distance = gap;
      }
    }
    t = snapped;
    if (t === 0 || t === 1) {
      return curve;
    }

    const pieces: Geom_BSplineCurve[] = [];
    try {
      pieces.push(oc.GeomConvert.SplitBSplineCurve(curve, t, 1, 1e-9, true));
      pieces.push(oc.GeomConvert.SplitBSplineCurve(curve, 0, t, 1e-9, true));
      const moved = SectionCurve.concatenate(pieces, true, [1 - t, t]);
      curve.delete();
      return moved;
    } finally {
      for (const piece of pieces) {
        piece.delete();
      }
    }
  }

  private static unifyDegree(curves: Geom_BSplineCurve[]) {
    const degree = Math.max(...curves.map(curve => curve.Degree()));
    for (const curve of curves) {
      if (curve.Degree() < degree) {
        curve.IncreaseDegree(degree);
      }
    }
  }

  /**
   * Merges every section's interior knots into one union (values clustered
   * within `KNOT_TOLERANCE` are snapped to a single representative first)
   * and inserts the union into each curve, so all sections share one knot
   * vector — and therefore one pole count.
   */
  private static unifyKnots(curves: Geom_BSplineCurve[]) {
    const degree = curves[0].Degree();

    // Cluster interior knot values across sections.
    const allKnots: number[] = [];
    for (const curve of curves) {
      for (let i = 2; i < curve.NbKnots(); i++) {
        allKnots.push(curve.Knot(i));
      }
    }
    allKnots.sort((a, b) => a - b);
    const representatives: number[] = [];
    for (const knot of allKnots) {
      if (
        representatives.length === 0
        || knot - representatives[representatives.length - 1] > SectionCompatibility.KNOT_TOLERANCE
      ) {
        representatives.push(knot);
      }
    }

    // Snap each curve's interior knots to their cluster representative.
    for (const curve of curves) {
      for (let i = 2; i < curve.NbKnots(); i++) {
        const knot = curve.Knot(i);
        const representative = SectionCompatibility.nearestRepresentative(representatives, knot);
        if (
          representative !== knot
          && representative > curve.Knot(i - 1)
          && representative < curve.Knot(i + 1)
        ) {
          curve.SetKnot(i, representative);
        }
      }
    }

    // Union multiplicities per representative, then insert into every curve.
    const targetMults = representatives.map(representative => {
      let mult = 1;
      for (const curve of curves) {
        for (let i = 2; i < curve.NbKnots(); i++) {
          if (Math.abs(curve.Knot(i) - representative) <= SectionCompatibility.KNOT_TOLERANCE) {
            mult = Math.max(mult, curve.Multiplicity(i));
          }
        }
      }
      return Math.min(mult, degree);
    });

    if (representatives.length === 0) {
      return;
    }

    for (const curve of curves) {
      const [knots, disposeKnots] = NCollections.toArray1Double(representatives);
      const [mults, disposeMults] = NCollections.toArray1Int(targetMults);
      curve.InsertKnots(knots, mults, SectionCompatibility.KNOT_TOLERANCE, false);
      disposeKnots();
      disposeMults();
    }
  }

  /**
   * Interior knots where any section changes character: only knots of full
   * multiplicity (structurally C0) can. Two kinds of feature boundary count:
   * a tangent kink (a profile corner — turns by degrees, while smooth
   * junctions from concatenation or seam moves turn by ~0), and a curvature
   * jump (the tangent line→arc junctions of rounded/offset corners — OCC's
   * ThruSections split faces there too, and without the split the near-crease
   * band renders smeared and offers no edge).
   */
  private static detectCreases(curves: Geom_BSplineCurve[]): number[] {
    const oc = getOC();
    const degree = curves[0].Degree();
    const point = new oc.gp_Pnt();
    const first = new oc.gp_Vec();
    const second = new oc.gp_Vec();

    const stateAt = (curve: Geom_BSplineCurve, t: number): { direction: Vector3d; curvature: number } => {
      curve.D2(t, point, first, second);
      const tangent = new Vector3d(first.X(), first.Y(), first.Z());
      const speed = tangent.length();
      const curvature = tangent
        .cross(new Vector3d(second.X(), second.Y(), second.Z()))
        .length() / (speed * speed * speed);
      return { direction: tangent.normalize(), curvature };
    };

    const creases: number[] = [];
    for (let i = 2; i < curves[0].NbKnots(); i++) {
      if (curves[0].Multiplicity(i) < degree) {
        continue;
      }
      const knot = curves[0].Knot(i);
      const step = Math.min(knot - curves[0].Knot(i - 1), curves[0].Knot(i + 1) - knot) * 1e-3;

      for (const curve of curves) {
        const before = stateAt(curve, knot - step);
        const after = stateAt(curve, knot + step);

        const angle = Math.acos(Math.min(1, Math.max(-1, before.direction.dot(after.direction))));
        const maxCurvature = Math.max(before.curvature, after.curvature);
        const curvatureJump = maxCurvature > 1e-4
          ? Math.abs(before.curvature - after.curvature) / maxCurvature
          : 0;

        if (angle > SectionCompatibility.CREASE_ANGLE
          || curvatureJump > SectionCompatibility.CREASE_CURVATURE_JUMP) {
          creases.push(knot);
          break;
        }
      }
    }

    point.delete();
    first.delete();
    second.delete();
    return creases;
  }

  private static mergeCreases(curves: Geom_BSplineCurve[], pins: number[]): number[] {
    const creases = SectionCompatibility.detectCreases(curves);
    for (const pin of pins) {
      // Use the unified knot's representative, avoiding a microscopic face
      // when two sections contributed numerically adjacent knot values.
      let knot = pin;
      for (let i = 2; i < curves[0].NbKnots(); i++) {
        if (Math.abs(curves[0].Knot(i) - pin) <= SectionCompatibility.KNOT_TOLERANCE) {
          knot = curves[0].Knot(i);
          break;
        }
      }
      if (!creases.some(crease => Math.abs(crease - knot) <= SectionCompatibility.KNOT_TOLERANCE)) {
        creases.push(knot);
      }
    }
    return creases.sort((a, b) => a - b);
  }

  private static nearestRepresentative(representatives: number[], value: number): number {
    let best = value;
    let bestDistance = Infinity;
    for (const representative of representatives) {
      const distance = Math.abs(representative - value);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = representative;
      }
    }
    return bestDistance <= SectionCompatibility.KNOT_TOLERANCE ? best : value;
  }

  /** `count` points evenly along the curve's parameter; a curve that is not closed also gives its end. */
  private static samplePoints(curve: Geom_BSplineCurve, count: number, closed = true): number[][] {
    const oc = getOC();
    const point = new oc.gp_Pnt();
    const points: number[][] = [];
    for (let i = 0; i < (closed ? count : count + 1); i++) {
      curve.D0(i / count, point);
      points.push([point.X(), point.Y(), point.Z()]);
    }
    point.delete();
    return points;
  }
}
