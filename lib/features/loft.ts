import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { Explorer } from "../oc/explorer.js";
import { LoftOps, LoftOptions, LoftEndCondition, ThinLoftWalls } from "../oc/loft-ops.js";
import { Wire } from "../common/wire.js";
import { Face } from "../common/face.js";
import { Extrudable } from "../helpers/types.js";
import { FaceMaker2 } from "../oc/face-maker2.js";
import { FaceOps } from "../oc/face-ops.js";
import { FaceQuery } from "../oc/face-query.js";
import { Plane } from "../math/plane.js";
import { ILoft, LoftConditionType } from "../core/interfaces.js";
import { type NumberParam, resolveParam } from "../core/param.js";
import { fuseWithSceneObjects, cutWithSceneObjects } from "../helpers/scene-helpers.js";
import { CurveOperand } from "../helpers/curve-operand.js";
import { ExtrudeBase } from "./extrude-base.js";
import { ThinFaceMaker } from "../oc/thin-face-maker.js";
import { Shape } from "../common/shape.js";
import { requireShapes } from "../common/operand-check.js";
import { Point, PointLike } from "../math/point.js";
import { AnchoredLazyVertex } from "./anchored-vertex.js";
import { LazyVertex } from "./lazy-vertex.js";
import { PointResolver } from "./point-resolver.js";
import { SelectSceneObject } from "./select.js";
import { disposeBuildTemporaries } from "./build-temporaries.js";
import { LoftSurface } from "./loft-surface.js";
import { UnfillableProfile } from "./unfillable-profile.js";

export class Loft extends ExtrudeBase implements ILoft {
  private _profiles: SceneObject[] = [];
  private _guides: SceneObject[] = [];
  private _connections: (Point | LazyVertex)[][] = [];
  private _startCondition?: LoftEndCondition;
  private _endCondition?: LoftEndCondition;

  constructor(...profiles: SceneObject[]) {
    super();
    this._profiles = profiles;
  }

  get profiles(): SceneObject[] {
    return this._profiles;
  }

  get guideObjects(): SceneObject[] {
    return this._guides;
  }

  connect(...points: (PointLike | LazyVertex)[]): this {
    // Keep references live; snapshot coordinate literals so later edits to
    // the caller's arrays cannot change a feature without changing its code.
    this._connections.push(points.map(point => Loft.snapshotPoint(point)));
    return this;
  }

  private static snapshotPoint(point: PointLike | LazyVertex): Point | LazyVertex {
    if (point instanceof LazyVertex) {
      return point;
    }
    if (Array.isArray(point)) {
      return new Point(point[0], point[1], point[2]);
    }
    // Anything else resolves to non-finite coordinates, reported at build.
    return new Point(point?.x, point?.y, point?.z);
  }

  /**
   * Adds side guide curves the loft surface must follow. FluidCAD supports
   * one or two guides (`GuidedLoft` carries sections onto the rails with a
   * two-point affine map); each guide must pass through every profile.
   */
  guides(...guides: SceneObject[]): this {
    if (guides.length === 0) {
      throw new Error("loft.guides: provide at least one guide curve.");
    }
    // A guide arrives through the chain, where the builder's own claim of
    // its arguments does not reach.
    SelectSceneObject.claimOperands(guides, this.getSourceLocation());
    this._guides = guides;
    return this;
  }

  /**
   * Constrains how the surface leaves the first profile: 'normal' takes off
   * perpendicular to the profile plane, 'tangent' takes off inside the
   * profile plane (outward), 'none' clears the constraint. The magnitude
   * scales the takeoff strength (default 1).
   */
  startCondition(type: LoftConditionType, magnitude?: NumberParam): this {
    this._startCondition = Loft.resolveCondition("startCondition", type, magnitude);
    return this;
  }

  /**
   * Constrains how the surface arrives at the last profile — see
   * {@link startCondition}.
   */
  endCondition(type: LoftConditionType, magnitude?: NumberParam): this {
    this._endCondition = Loft.resolveCondition("endCondition", type, magnitude);
    return this;
  }

  private static resolveCondition(
    method: string,
    type: LoftConditionType,
    magnitude: NumberParam | undefined,
  ): LoftEndCondition | undefined {
    if (type === "none") {
      if (magnitude !== undefined) {
        throw new Error(`loft.${method}: magnitude has no effect with 'none'.`);
      }
      return undefined;
    }
    if (type !== "normal" && type !== "tangent") {
      throw new Error(`loft.${method}: expected 'none', 'normal' or 'tangent', got '${type}'.`);
    }
    const value = magnitude === undefined ? 1 : resolveParam(magnitude);
    if (value === 0) {
      throw new Error(`loft.${method}: magnitude must be non-zero.`);
    }
    return { kind: type, magnitude: value };
  }

  private hasConditions(): boolean {
    return this._startCondition !== undefined || this._endCondition !== undefined;
  }

  override validate() {
    for (const [i, connection] of this._connections.entries()) {
      if (connection.length !== this._profiles.length) {
        throw new Error(`Loft connection ${i + 1}: connect expects ${this._profiles.length} points, one per profile, got ${connection.length}.`);
      }
    }
    for (let i = 0; i < this._profiles.length; i++) {
      requireShapes(this._profiles[i], `profile ${i + 1}`, "loft");
    }
    for (let i = 0; i < this._guides.length; i++) {
      requireShapes(this._guides[i], `guide ${i + 1}`, "loft");
    }
    if (this._guides.length > 2) {
      throw new Error("Loft supports at most two guide curves.");
    }
    if (this._guides.length > 0 && this.isThin()) {
      throw new Error("Loft guides cannot be combined with thin mode.");
    }
  }

  build(context: BuildSceneObjectContext) {
    if (this.profiles.length < 2) {
      throw new Error("Loft requires at least two profiles.");
    }

    const p = context.getProfiler();
    // Wrappers this build makes for itself — profile regions, guide wires,
    // the lofted solids a fuse or cut consumes, as-built faces a remap
    // replaces — freed once the state is final; whatever it kept stays.
    const scratch: Shape[] = [];
    try {
      if (this.isSurface()) {
        p.record('Loft surface', () => LoftSurface.build(this, scratch));
        this.consumeConnectionAnchors();
        this.setFinalShapes(this.getShapes());
        return;
      }
      this.buildLoft(context, scratch);
    } finally {
      disposeBuildTemporaries(this, scratch);
    }
  }

  private buildLoft(context: BuildSceneObjectContext, scratch: Shape[]) {
    const p = context.getProfiler();
    const options = p.record('Resolve loft options', () => this.loftOptions(scratch));
    let newShapes: Shape[];

    if (this.isThin()) {
      newShapes = p.record('Build thin loft', () => this.buildThinLoft(options, scratch));
    } else {
      const allWires: Wire[] = [];

      for (const [i, profile] of this.profiles.entries()) {
        const wires = p.record('Get profile wires', () => this.getWiresFromSceneObject(profile, scratch));

        if (wires.length === 0) {
          if (this._connections.length > 0) {
            throw new Error(`Loft connections require closed, planar profiles with exactly one region per profile; profile ${i + 1} has no closed region.`);
          }
          if (profile.isExtrudable()) {
            UnfillableProfile.refuseOpen([], (profile as unknown as Extrudable).getGeometries(), LoftSurface.NAME, i);
          } else if (profile.getShapes().some(shape => shape.isEdge())) {
            throw UnfillableProfile.noFace(LoftSurface.NAME);
          }
          throw new Error("Could not read an outline from the profile.");
        }
        // Each profile contributes one section; extra regions are not
        // additional sections on the same plane.
        if (wires.length !== 1) {
          if (this._connections.length > 0) {
            throw new Error(`Loft connections require exactly one region per profile; profile ${i + 1} has ${wires.length}.`);
          }
          throw new Error(`Loft requires exactly one region per profile; profile ${i + 1} has ${wires.length}. Use a single closed outline; mark helper lines as construction geometry with .guide().`);
        }

        if (this._connections.length === 0 && !wires[0].isClosed()) {
          throw UnfillableProfile.open(LoftSurface.NAME, i);
        }
        allWires.push(wires[0]);
      }

      newShapes = p.record('Make loft', () => LoftOps.makeLoft(allWires, options));
    }
    scratch.push(...newShapes);

    for (const profile of this.profiles) {
      profile.removeShapes(this);
    }
    for (const guide of this._guides) {
      guide.removeShapes(this);
    }
    this.consumeConnectionAnchors();

    // Classify faces into start/end/side using profile planes
    const firstPlane = this.getProfilePlane(this.profiles[0]);
    const lastPlane = this.getProfilePlane(this.profiles[this.profiles.length - 1]);

    const startFaces: Face[] = [];
    const endFaces: Face[] = [];
    const sideFaces: Face[] = [];

    for (const shape of newShapes) {
      const faces = Explorer.findFacesWrapped(shape);
      scratch.push(...faces);
      for (const f of faces) {
        if (firstPlane && FaceQuery.isFaceOnPlane(f, firstPlane)) {
          startFaces.push(f as Face);
        } else if (lastPlane && FaceQuery.isFaceOnPlane(f, lastPlane)) {
          endFaces.push(f as Face);
        } else {
          sideFaces.push(f as Face);
        }
      }
    }

    this.setState('start-faces', startFaces);
    this.setState('end-faces', endFaces);
    this.setState('side-faces', sideFaces);

    // Handle boolean operation based on operation mode
    if (this._operationMode === 'remove') {
      const stock = p.record('Resolve fusion scope', () => this.resolveFusionStock(context.getSceneObjects()));
      const plane = firstPlane || lastPlane;
      p.record('Cut with scene objects', () => {
        cutWithSceneObjects(stock, newShapes, plane, 0, this, { recordHistoryFor: this });
      });
      this.setFinalShapes(this.getShapes());
      return;
    }

    const sceneObjects = p.record('Resolve fusion scope', () => this.resolveFusionScope(context.getSceneObjects()));

    if (sceneObjects.length === 0) {
      this.addShapes(newShapes);
      this.recordShapeFacesAndEdgesAsAdditions(newShapes);
      this.classifyExtrudeEdges();
      this.setFinalShapes(this.getShapes());
      return;
    }

    const stock = this.resolveFusionStock(context.getSceneObjects());
    const fusionResult = p.record('Fuse with scene objects', () => fuseWithSceneObjects(stock, newShapes, {
      recordHistoryFor: this,
    }));

    for (const modifiedShape of fusionResult.modifiedShapes) {
      if (modifiedShape.object) {
        modifiedShape.object.removeShape(modifiedShape.shape, this, modifiedShape.successors);
      }
    }

    this.addShapes(fusionResult.newShapes);

    if (fusionResult.toolHistory) {
      this.remapClassifiedBuckets(fusionResult.toolHistory, fusionResult.newShapes);
    } else {
      this.classifyExtrudeEdges();
    }
    this.setFinalShapes(this.getShapes());
  }

  /**
   * Connection points were resolved with the options; the selections they
   * are anchored to (`sel.end()`) served only to locate them.
   */
  private consumeConnectionAnchors(): void {
    for (const point of this._connections.flat()) {
      if (point instanceof AnchoredLazyVertex) {
        point.consumeFor(this);
      }
    }
  }

  /**
   * The options for `LoftOps`, with guide objects resolved to wires, which
   * join `scratch`. A single guide argument may carry several separate
   * curves (e.g. a sketch with a curve and its mirror) — each connected
   * chain counts as one guide. Returns undefined for a plain loft.
   */
  loftOptions(scratch: Shape[]): LoftOptions | undefined {
    if (this._guides.length === 0 && !this.hasConditions() && this._connections.length === 0) {
      return undefined;
    }

    let guides: Wire[] | undefined;
    if (this._guides.length > 0) {
      guides = this._guides.flatMap((guide, i) => CurveOperand.wires(guide, `loft guide ${i + 1}`));
      // Chained from the guides' edges for this build only.
      scratch.push(...guides);
      if (guides.length > 2) {
        throw new Error(`Loft supports at most two guide curves, got ${guides.length}.`);
      }
    }

    const connections = this._connections.length > 0 ? this._connections.map((connection, i) =>
      connection.map((point, k) => {
        try {
          const world = PointResolver.toWorld(point);
          // References follow their cloned sources. Literals and unanchored
          // lazy coordinates need the profile's clone transform explicitly.
          const transform = point instanceof LazyVertex && point.getDependencies().length > 0
            ? null : this.getTransform();
          return transform ? world.transform(transform) : world;
        } catch (error) {
          throw new Error(`Loft connection ${i + 1}, profile ${k + 1}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }),
    ) : undefined;
    this.setState('connection-points', connections);

    return {
      startCondition: this._startCondition,
      endCondition: this._endCondition,
      guides,
      connections,
    };
  }

  private buildThinLoft(options: LoftOptions | undefined, scratch: Shape[]): Shape[] {
    const outerWires: Wire[] = [];
    const innerWires: Wire[] = [];
    const walls: ThinLoftWalls[] = [];

    for (const [k, profile] of this.profiles.entries()) {
      if (!profile.isExtrudable()) {
        throw new Error("Thin loft requires all profiles to be sketches.");
      }
      const extrudable = profile as unknown as Extrudable;
      const profilePlane = extrudable.getPlane();
      const thinResult = ThinFaceMaker.make(
        extrudable.getGeometries(), profilePlane, this._thin[0], this._thin[1]
      );
      // The thin faces (whose wires the sections are) and the profile wires
      // they offset are this build's.
      scratch.push(...thinResult.faces, ...thinResult.walls.map(wall => wall.source));
      for (const [f, face] of thinResult.faces.entries()) {
        const wires = face.getWires();
        const { source, outerDistance, innerDistance } = thinResult.walls[f];
        outerWires.push(wires[0]);
        if (wires.length > 1 && innerDistance !== null) {
          innerWires.push(wires[1]);
          walls.push({ outer: wires[0], inner: wires[1], source, outerDistance, innerDistance });
        } else if (this._connections.length > 0) {
          throw new Error(`Loft connections with thin walls require closed profiles; profile ${k + 1} is open.`);
        }
      }
    }

    // Closed profiles offset into two walls, assembled directly (walls +
    // ring caps) — booleans between two nearly-parallel B-spline shells
    // take OCC seconds. An open profile offsets into a single band, whose
    // outline is the section.
    if (walls.length > 0 && walls.length === outerWires.length) {
      return LoftOps.makeThinLoft(walls, options);
    }
    return LoftOps.makeLoft(outerWires, options);
  }

  private getProfilePlane(profile: SceneObject): Plane | null {
    if ('getPlane' in profile && typeof (profile as any).getPlane === 'function') {
      return (profile as Extrudable).getPlane();
    }
    return null;
  }

  /**
   * The profile's section wires. Wires read off the object's own faces or
   * wires are its; regions and wires built here go to `scratch`.
   */
  private getWiresFromSceneObject(obj: SceneObject, scratch: Shape[]): Wire[] {
    // Meta shapes are never geometry: a plane's quad or an axis's line a
    // consumer hid stays readable, and is no profile.
    const shapes = obj.getShapes();


    // If shapes are faces, extract their outer wires
    const faceShapes = shapes.filter(s => s.isFace()) as Face[];
    if (faceShapes.length > 0) {
      const wires: Wire[] = [];
      for (const face of faceShapes) {
        const faceWires = face.getWires();
        if (faceWires.length > 0) {
          wires.push(faceWires[0]); // outer wire
        }
      }
      return wires;
    }

    // If shapes are wires directly
    const wireShapes = shapes.filter(s => s.isWire()) as Wire[];
    if (wireShapes.length > 0) {
      return wireShapes;
    }

    // If it's an extrudable (sketch), get geometries and make faces to get wires
    if ('getGeometries' in obj && 'getPlane' in obj) {
      const extrudable = obj as unknown as Extrudable;
      const geometries = extrudable.getGeometries();
      const plane = extrudable.getPlane();
      const faces = FaceMaker2.getRegions(geometries, plane);
      scratch.push(...faces);
      const wires: Wire[] = [];
      for (const face of faces) {
        const faceWires = face.getWires();
        if (faceWires.length > 0) {
          wires.push(faceWires[0]);
        }
      }
      return wires;
    }

    // Try to extract wires from solid shapes
    const solidShapes = shapes.filter(s => s.isSolid());
    if (solidShapes.length > 0) {
      const wires: Wire[] = [];
      for (const solid of solidShapes) {
        const solidWires = Explorer.findWiresWrapped(solid);
        scratch.push(...solidWires);
        if (solidWires.length > 0) {
          wires.push(solidWires[0]);
        }
      }
      return wires;
    }

    return [];
  }

  protected override hasSurfaceMode(): boolean {
    return true;
  }

  override getDependencies(): SceneObject[] {
    return [...new Set([
      ...this._profiles, ...this._guides,
      ...this._connections.flat().filter((point): point is LazyVertex => point instanceof LazyVertex),
    ])];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const profiles = this._profiles.map(p => remap.get(p) || p);
    const copy = new Loft(...profiles);
    copy.syncWith(this);
    copy._guides = this._guides.map(g => remap.get(g) || g);
    copy._connections = this._connections.map(connection => connection.map(point =>
      point instanceof LazyVertex
        ? (remap.get(point) ?? point.createCopy(remap)) as LazyVertex
        : point.clone(),
    ));
    copy._startCondition = this._startCondition ? { ...this._startCondition } : undefined;
    copy._endCondition = this._endCondition ? { ...this._endCondition } : undefined;
    return copy;
  }

  compareTo(other: Loft): boolean {
    if (!(other instanceof Loft)) {
      return false;
    }

    if (!super.compareTo(other)) {
      return false;
    }

    if (this.profiles.length !== other.profiles.length) {
      return false;
    }

    for (let i = 0; i < this.profiles.length; i++) {
      if (!this.profiles[i].compareTo(other.profiles[i])) {
        return false;
      }
    }

    if (this._guides.length !== other._guides.length) {
      return false;
    }

    for (let i = 0; i < this._guides.length; i++) {
      if (!this._guides[i].compareTo(other._guides[i])) {
        return false;
      }
    }

    if (!Loft.conditionsEqual(this._startCondition, other._startCondition)
      || !Loft.conditionsEqual(this._endCondition, other._endCondition)) {
      return false;
    }

    if (this._connections.length !== other._connections.length) {
      return false;
    }
    for (let i = 0; i < this._connections.length; i++) {
      const a = this._connections[i];
      const b = other._connections[i];
      if (a.length !== b.length || !a.every((point, k) => {
        const otherPoint = b[k];
        return point instanceof LazyVertex
          ? otherPoint instanceof LazyVertex && point.compareTo(otherPoint)
          : otherPoint instanceof Point && point.equals(otherPoint);
      })) {
        return false;
      }
    }

    return true;
  }

  private static conditionsEqual(a: LoftEndCondition | undefined, b: LoftEndCondition | undefined): boolean {
    if (a === undefined || b === undefined) {
      return a === b;
    }
    return a.kind === b.kind && a.magnitude === b.magnitude;
  }

  getType(): string {
    return "loft";
  }

  /** Built world points for edit-dialog seeding; empty without connections. */
  getConnectionPoints(): Point[][] {
    return (this.getState('connection-points') as Point[][] | undefined) ?? [];
  }

  serialize() {
    return {
      profiles: this.profiles.map(f => f.serialize()),
      guides: this._guides.length > 0 ? this._guides.map(g => g.serialize()) : undefined,
      connections: this._connections.length > 0 ? this._connections.map(connection =>
        connection.map(point => point instanceof LazyVertex ? point.serialize() : point.toArray()),
      ) : undefined,
      connectionPoints: (this.getState('connection-points') as Point[][] | undefined)
        ?.map(connection => connection.map(point => point.toArray())),
      startCondition: this._startCondition,
      endCondition: this._endCondition,
      operationMode: this._operationMode !== 'add' ? this._operationMode : undefined,
      thin: this._thin,
      ...this.serializeResultKind(),
    }
  }
}
