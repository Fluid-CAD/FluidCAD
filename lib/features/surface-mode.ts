import { SceneObject } from "../common/scene-object.js";
import { BuildError } from "../common/build-error.js";
import { Edge } from "../common/edge.js";
import { Wire } from "../common/wire.js";
import { CurveOperand } from "../helpers/curve-operand.js";
import { Plane } from "../math/plane.js";
import { requireValidSheet } from "../oc/sheet-validation.js";
import { SweptSurface, type SweptSurfaceParts } from "../oc/swept-surface.js";
import { sketchGeometryOwner } from "./2d/projection.js";
import type { Sketch } from "./2d/sketch.js";
import { ClassifiedBuckets } from "./classified-buckets.js";
import type { ExtrudeBase, SolidOnlyCall } from "./extrude-base.js";
import { SurfaceObject } from "./surface-object.js";

/**
 * The profile of a surface as its statement gives it: one object, several
 * given one after the other, or none.
 */
export type SurfaceProfileSource = SceneObject | readonly SceneObject[] | null;

/**
 * The profile of a surface, read: the objects that hold its curves, in the
 * order written, and edges that come with no object — a preview's picked
 * edges, which its statement will write as a selection. The curves of them
 * all are one profile.
 */
export type SurfaceProfile = { sources: readonly SceneObject[]; picked?: readonly Edge[] };

/**
 * What the features that sweep a profile do the same way once `.surface()`
 * is set (extrude, and revolve, sweep and loft as each gains it): what the
 * statement may not also carry, how the profile is read as curves, and how
 * the surfaces enter the scene. A feature keeps its own kernel call, which
 * answers a {@link SweptSurfaceParts}, and nothing else.
 *
 * It is typed on `ExtrudeBase`, the class all four extend. A source is
 * handed in, never read off the feature: a loft has one per profile.
 * `name` is the statement's callee, which every refusal leads with.
 */
export class SurfaceMode {

  /** The chained calls that shape a solid's walls or what it is filled from: they have no meaning for a surface. */
  private static readonly SHAPING: readonly SolidOnlyCall[] = ['thin', 'draft', 'drill', 'region'];

  /** How far apart the unit normals of two sketches may be while the sketches face the same way. */
  private static readonly SAME_WAY = 1e-9;

  /** The chained calls that fuse the result with other solids or cut it from them: a surface is never merged. */
  private static readonly PLACING: readonly SolidOnlyCall[] = ['add', 'remove', 'scope'];

  /**
   * Refuses the chained calls a surface cannot carry, each by the name the
   * statement wrote, whatever their order in the chain. `alsoRefused` names
   * the calls this feature takes for a solid only, beyond those no surface
   * takes (a sweep's `.endOffset()`).
   */
  static refuseSolidOptions(feature: ExtrudeBase, name: string, alsoRefused: readonly SolidOnlyCall[] = []): void {
    SurfaceMode.refuseSolidCalls(feature.solidCalls(), name, alsoRefused);
  }

  /** {@link refuseSolidOptions} for calls read off something other than a feature: the values of a dialog, for its preview. */
  static refuseSolidCalls(written: ReadonlySet<SolidOnlyCall>, name: string, alsoRefused: readonly SolidOnlyCall[] = []): void {
    const shaping = [...SurfaceMode.SHAPING, ...alsoRefused].find(call => written.has(call));
    if (shaping) {
      throw new BuildError(
        `${name}: .${shaping}() does not apply to a surface.`,
        `Take .${shaping}() out, or take .surface() out to make a solid.`,
      );
    }
    const placing = SurfaceMode.PLACING.find(call => written.has(call));
    if (placing) {
      throw new BuildError(`${name}: a surface is always a separate body; remove .${placing}().`);
    }
  }

  /**
   * {@link refuseSolidCalls} for a preview, which has a dialog's values and
   * no statement: each flag set says the dialog holds what that chained call
   * would write. Refused in the order, and the words, the build refuses
   * them in.
   */
  static refuseSolidValues(held: Partial<Record<SolidOnlyCall, boolean>>, name: string): void {
    const calls = (Object.keys(held) as SolidOnlyCall[]).filter(call => held[call]);
    SurfaceMode.refuseSolidCalls(new Set(calls), name);
  }

  /** The sketches the profile's sources are drawn in (a sketch, or one of its entities), each once, in the order written. */
  static sketchesOf(sources: readonly SceneObject[]): Sketch[] {
    return [...new Set(sources.map(sketchGeometryOwner).filter(sketch => sketch !== null))];
  }

  /** A statement's profile ({@link SurfaceProfileSource}) as the list of its objects. */
  static sourcesOf(source: SurfaceProfileSource): readonly SceneObject[] {
    if (!source) {
      return [];
    }
    return Array.isArray(source) ? source : [source as SceneObject];
  }

  /**
   * The profile as wires, one per connected chain of the source's curves: a
   * sketch's edges with its construction geometry left out, a curve
   * object's, a sketch statement's or an edge selection's (`CurveOperand`).
   * Whether the feature took the source for a sketch or for faces plays no
   * part. Several sources are one profile: their curves are chained
   * together, so a curve that ends where a sketch's begins is one wire with
   * it, and an edge two of them hold counts once. The caller disposes the
   * wires; the sources' own edges stay theirs.
   *
   * No source or no curve, a face selection, a body, and curves that fork
   * are refused.
   */
  static profileWires(source: SurfaceProfileSource, name: string): Wire[] {
    return SurfaceMode.chainProfile(SurfaceMode.profileEdges(source, name), name);
  }

  /**
   * {@link profileWires} before the chaining: the source's curves as its
   * own edges, in statement order, for a feature that leaves some out
   * before it chains the rest (a revolve, the edges lying on its axis).
   * None when the source holds no curve. No source, a face selection and a
   * body are refused.
   */
  static profileEdges(source: SurfaceProfileSource, name: string): Edge[] {
    return SurfaceMode.edgesOf({ sources: SurfaceMode.sourcesOf(source) }, name);
  }

  /**
   * {@link profileEdges} of a profile read ({@link SurfaceProfile}): the
   * sources' curves in statement order, then the edges that come with no
   * object, each edge once. `index` names one profile of several, each an
   * argument of its own (a loft's), in the refusals: from 0, said from 1.
   */
  static edgesOf(profile: SurfaceProfile, name: string, index?: number): Edge[] {
    const picked = profile.picked ?? [];
    if (profile.sources.length === 0 && picked.length === 0) {
      throw SurfaceMode.noCurves(name, index);
    }
    for (const source of profile.sources) {
      if (!source.isContainer() && source.getShapes().some(shape => shape.isFace())) {
        throw SurfaceMode.faceProfileRefusal(name, index);
      }
    }
    const held = CurveOperand.held(profile.sources, SurfaceMode.profileLabel(name, index));
    return [...held, ...picked.filter(edge => !held.some(other => other.isSame(edge)))];
  }

  /** {@link profileWires} for a profile already read as edges: a preview built from picked edges. `index` as {@link edgesOf} takes it. */
  static chainProfile(edges: readonly Edge[], name: string, index?: number): Wire[] {
    if (edges.length === 0) {
      throw SurfaceMode.noCurves(name, index);
    }
    return CurveOperand.chain(edges, SurfaceMode.profileLabel(name, index));
  }

  /**
   * Profile `index` (from 0) of several, each an argument of its own (a
   * loft's), read as one connected curve: its curves as {@link edgesOf}
   * reads them, chained. Refused as a profile is, named by its place
   * (`loft: profile 2`), and refused as well when its curves are several
   * separate chains, saying how many and where they part. The caller
   * disposes the wire.
   */
  static profileWire(profile: SurfaceProfile, index: number, name: string): Wire {
    const wires = SurfaceMode.chainProfile(SurfaceMode.edgesOf(profile, name, index), name, index);
    return CurveOperand.single(wires, SurfaceMode.profileLabel(name, index));
  }

  /**
   * The surfaces of the profile's wires: `prepare` reads the wires as a
   * whole — the plane they lie in, the axis they must keep to one side of —
   * refusing what it must, and answers the feature's kernel call for one
   * wire, which makes one surface of each (`SweptSurface.ofEach`). The
   * wires are taken over: freed once swept, or on a refusal.
   */
  static sweepWires(wires: Wire[], prepare: (wires: readonly Wire[]) => (wire: Wire) => SweptSurfaceParts): SweptSurfaceParts {
    try {
      return SweptSurface.ofEach(wires, prepare(wires));
    } finally {
      wires.forEach(wire => wire.dispose());
    }
  }

  /**
   * The plane the profile lies in, for a feature that takes its direction
   * from it. Sketch geometry lies in its sketch's plane, with the sketch's
   * normal, as it does for a solid. Anything else (a curve object or an
   * edge selection among `sources`, or none of them for picked edges) lies
   * in the plane its edges do; that plane has no side of its own, so its
   * normal is the one that points up, or toward +y, or +x
   * (`Vector3d.canonicalSign`).
   *
   * Among several sources a sketch leads: its plane is the profile's, and
   * the curves given beside it, flat or not, go the way it faces. Sketches
   * that face different ways give no one direction and are refused.
   *
   * Refused as well: curves in no one plane, and a straight line from
   * outside a sketch, which lies in every plane through it.
   */
  static profilePlane(sources: readonly SceneObject[], wires: readonly Wire[], name: string): Plane {
    const sketches = SurfaceMode.sketchesOf(sources);
    if (sketches.length > 0) {
      const plane = sketches[0].getPlane();
      if (sketches.some(sketch => !sketch.getPlane().normal.equals(plane.normal, SurfaceMode.SAME_WAY))) {
        throw new BuildError(
          `${name}: the profiles are drawn in sketches that face different ways, so they have no one ${name} direction.`,
          `Write one ${name} per sketch.`,
        );
      }
      return plane;
    }
    const edges = wires.flatMap(wire => wire.getEdges());
    const plane = CurveOperand.planeOf(edges);
    if (plane) {
      return Plane.upright(plane.origin, plane.normal.canonicalSign());
    }
    if (CurveOperand.isStraight(edges)) {
      throw new BuildError(
        `${name}: the profile is a straight line, which lies in many planes, so it has no ${name} direction.`,
        `Draw the line in a sketch, whose plane gives the direction, or use ruled(edges).direction(d).length(n).`,
      );
    }
    throw new BuildError(
      `${name}: the profile does not lie in a plane, so it has no ${name} direction.`,
      `Use ruled(edges).direction(d).length(n).`,
    );
  }

  /**
   * Makes the swept surfaces the feature's result: checks each is sound,
   * adds them, records their faces and edges as the feature's additions (as
   * a solid kept on its own records them), writes the buckets the accessors
   * read, and takes each source as a solid of the same feature takes it — a
   * sketch or a curve leaves the screen and stays readable, a selection's
   * highlight goes, and the body a selection came from is not touched. One
   * entity of a sketch given on its own (`s.geometries.l1`) is taken as its
   * sketch is: it leaves the screen and stays readable, so the sketch whole,
   * or the same entity again, is still a profile for a later statement.
   *
   * A surface is never fused or cut, so no solid in scope is read and no
   * bucket is carried across a boolean.
   */
  static finalize(feature: ExtrudeBase, parts: SweptSurfaceParts, sources: readonly (SceneObject | null)[], name: string): void {
    try {
      for (const sheet of parts.sheets) {
        requireValidSheet(sheet.getShape(), `${name} surface`, 1);
      }
    } catch (error) {
      SweptSurface.dispose(parts);
      throw error;
    }

    feature.addShapes(parts.sheets);
    ClassifiedBuckets.recordAdditions(feature, parts.sheets);

    const faces = parts.sheets.flatMap(sheet => sheet.getFaces());
    feature.setState('side-faces', faces);
    feature.setState(SurfaceObject.FACES_KEY, faces);
    feature.setState('start-edges', parts.startEdges);
    feature.setState('end-edges', parts.endEdges);
    feature.setState('side-edges', parts.sideEdges);
    feature.setState(SurfaceObject.BOUNDARY_EDGES_KEY, parts.sheets.flatMap(sheet => sheet.getBoundaryEdges()));

    for (const source of sources) {
      if (source && SurfaceMode.isSketchEntity(source)) {
        source.removeShapesFromDisplay(feature);
      } else {
        source?.removeShapes(feature);
      }
    }
  }

  /** Whether `source` is one statement drawn in a sketch, given on its own. */
  private static isSketchEntity(source: SceneObject): boolean {
    const sketch = sketchGeometryOwner(source);
    return sketch !== null && sketch !== source;
  }

  /** The refusal of faces given as the profile, or as profile `index` (from 0) of several: a surface is swept from curves. */
  static faceProfileRefusal(name: string, index?: number): BuildError {
    return new BuildError(
      `${name}: .surface() ${name}s curves; ${SurfaceMode.profileSubject(index)} is a face selection.`,
      `Pick its edges, for example edge().boundaryOf(…).`,
    );
  }

  /** How a refusal names the profile, `extrude: the profile`, or one of several, `loft: profile 2`. */
  private static profileLabel(name: string, index?: number): string {
    return `${name}: ${SurfaceMode.profileSubject(index)}`;
  }

  private static profileSubject(index?: number): string {
    return index === undefined ? 'the profile' : `profile ${index + 1}`;
  }

  private static noCurves(name: string, index?: number): BuildError {
    return new BuildError(
      `${SurfaceMode.profileLabel(name, index)} has no curves to ${name}.`,
      `Draw the profile in a sketch, or give a curve or a selection of edges.`,
    );
  }
}
