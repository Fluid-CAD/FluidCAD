import type { TopAbs_ShapeEnum } from "ocjs-fluidcad";
import { BuildError } from "../../common/build-error.js";
import type { Face } from "../../common/face.js";
import type { SceneObject, SourceLocation } from "../../common/scene-object.js";
import type { Solid } from "../../common/solid.js";
import type { Shape } from "../../common/shape.js";
import { heldBodiesOf, successorsOf } from "../../helpers/live-solids.js";
import { getOC } from "../../oc/init.js";
import { FlatPattern, FlatPatternError, type FlatFixedWall } from "../../oc/sheet-metal/flat-pattern.js";
import { AssemblyScene, type AssemblyInstance } from "../../rendering/assembly-scene.js";
import { DefaultNames } from "../../rendering/default-names.js";
import { Part } from "../part.js";
import { FlatFaceRequestError, FlatFaceRequests, type FlatFacePick, type FlatFaceRef, type FlatFaceRequest } from "./flat-face-request.js";
import { SheetMetalRules } from "./rules.js";
import { SheetModel, type Wall } from "./sheet-model.js";
import { SheetRecords, type SheetSide } from "./sheet-record.js";
import { SlabSheets } from "./slab-sheet.js";

/** A scene, as the flat patterns read it. */
export type FlatScene = { getAllSceneObjects(): SceneObject[]; getTimelineObjects?(): SceneObject[] };

/**
 * On an assembly, the part template a flat is of, and the instances of it
 * the assembly holds. A template is a part as one `insert()` built it: its
 * name with the configuration or the values it was inserted with, so two
 * configurations of a part are two templates.
 */
export type InsertedPart = {
  part: Part;
  /** The configuration it was inserted with (`insert(tray, 'Long')`); null for the literals. */
  configuration: string | null;
  /** Every instance of the template in the tree — those in nested assemblies and the replicas too — in insert order. */
  instances: AssemblyInstance[];
};

/**
 * What a request for flat patterns asks beside the faces on the bench.
 * `slabs`: unfold the plain slabs too — flat plates of one thickness that
 * no sheet metal tool built (`SlabSheets`). Off unless asked for.
 */
export type FlatPatternsOptions = { slabs?: boolean };

/**
 * One sheet metal part of a scene and its flat pattern — or why it has
 * none. `pattern` is the engine's cached one: the caller neither keeps it
 * past the scene nor disposes it. With slabs asked for, also a plain slab
 * (`slab`), and a body that is neither sheet metal nor a slab, which has
 * no model and whose `error` says why it is no slab.
 */
export type PartFlat = {
  solid: Solid;
  /** The object holding the solid at the end of the scene. */
  holder: SceneObject;
  /** The `part()` the solid is built in, by name; null for a solid outside every part. */
  partName: string | null;
  /** What a view and a file name call the part: its part's name, else the feature that built its first wall ("Tab 1"). */
  label: string;
  /** Its walls and bends; null for a body asked for as a plain slab that is not one. */
  model: SheetModel | null;
  /** Whether it is a plain slab, or a body asked for as one: no sheet metal tool built it. */
  slab: boolean;
  /** Whether the request chose the face on the bench — also one that is no wall's, which `error` then says. */
  explicit: boolean;
  /** The wall and side the request put on the bench; null for the default: the part's first wall, side A. */
  fixed: FlatFixedWall | null;
  /** That choice as a request names it again after a rebuild; null for the default, and for a wall no statement of a file built. */
  fixedRef: FlatFaceRef | null;
  pattern: FlatPattern | null;
  /** Why the part has no flat pattern: the engine's refusal; for a body that is no slab, what makes it none (`not-a-slab`). */
  error: FlatPatternError | BuildError | null;
  /** On an assembly: the part template the solid is of, and its instances. Absent on a part. */
  inserted?: InsertedPart;
};

/**
 * The flat patterns of a scene (step 15): every solid that has a sheet
 * model — rules, and built with sheet metal tools (step 03) — unfolded
 * about the wall the request chose for it, or the default one. Solids with
 * no sheet model are not sheet metal and are left out without a word. What
 * the flat pane, the bend table and the exports read.
 *
 * Nothing about the flat is kept in the scene or in the file: flattening
 * is done after the model, on request, and the face on the bench is the
 * request's to say.
 *
 * On an assembly the solids are its part templates, in each part's own
 * frame: each sheet metal part is listed once however often it is
 * inserted, with its instances (`PartFlat.inserted`), and labelled so no
 * two share a name ({@link inserted}).
 *
 * A request may ask for the plain slabs too (`slabs`): every solid with no
 * sheet model is then read as a flat plate of one thickness
 * (`SlabSheets`), and listed with its outline as its flat pattern — a
 * laser-cut panel modelled as a plain extrude. A solid that is not one is
 * listed too, with why as its error, so a panel left out of the cut list
 * is never left out without a word.
 */
export class FlatPatterns {
  /**
   * `fixed` puts a face on the bench for the parts it names, at most one a
   * part (of two for one part the later counts). A named face whose wall
   * is not in the scene any more chooses nothing: its part gets the
   * default. Throws a {@link FlatFaceRequestError} for a picked face the
   * scene cannot find.
   */
  static of(scene: FlatScene, fixed: readonly FlatFaceRequest[] = [], options: FlatPatternsOptions = {}): PartFlat[] {
    const objects = scene.getAllSceneObjects();
    const labelOf = FlatPatterns.labelsOf(scene);
    const found: PartFlat[] = [];
    for (const { holder, body } of heldBodiesOf(objects)) {
      if (!body.isSolid()) {
        continue;
      }
      const solid = body as Solid;
      const partName = FlatPatterns.partNameOf(holder);
      const model = SheetModel.of(solid, scene);
      if (!SheetModel.isFailure(model)) {
        found.push({
          solid, holder, partName, label: partName ?? labelOf(model.walls[0]?.feature ?? holder), model, slab: false,
          explicit: false, fixed: null, fixedRef: null, pattern: null, error: null,
        });
        continue;
      }
      if (options.slabs !== true) {
        continue;
      }
      // Named after the feature that first made the body, so a hole cut later does not rename it.
      const maker = FlatPatterns.firstMakerOf(solid, holder, objects);
      const slab = SlabSheets.of(solid, maker);
      const refused = SlabSheets.isRefusal(slab);
      found.push({
        solid, holder, partName, label: partName ?? labelOf(maker), model: refused ? null : slab, slab: true,
        explicit: false, fixed: null, fixedRef: null, pattern: null,
        error: refused ? new FlatPatternError('not-a-slab', slab.message, slab.hint, slab.faces) : null,
      });
    }
    // Labelled before the requests are read: a request names a part by its label.
    const parts = scene instanceof AssemblyScene ? FlatPatterns.inserted(found, scene) : found;
    // A picked face that is no wall's: the engine refuses it, saying what it is and what to pick.
    const notWalls = new Map<PartFlat, Face>();
    for (const request of fixed) {
      FlatPatterns.choose(request, parts, objects, notWalls);
    }
    for (const part of parts) {
      if (!part.model) {
        continue;
      }
      const chosen = notWalls.get(part) ?? part.fixed;
      try {
        part.pattern = FlatPattern.of(part.model, { ...(chosen ? { fixed: chosen } : {}), scene });
      } catch (error) {
        if (!(error instanceof BuildError)) {
          throw error;
        }
        part.error = error;
      }
    }
    return parts;
  }

  /**
   * Whether the scene holds a sheet metal part: a solid with a sheet model,
   * one {@link of} would list. Nothing is unfolded, and a scene that states
   * no `sheetMetal()` rules is answered without a look at its solids. The
   * sheet models read are the ones the render already read for its rows
   * (`SheetModel.of` keeps them per scene), so after a render this costs a
   * lookup per solid. The `sheetMetal` scene fact (`SceneFacts`).
   */
  static hasParts(scene: FlatScene): boolean {
    const objects = scene.getAllSceneObjects();
    if (!objects.some(object => object instanceof SheetMetalRules)) {
      return false;
    }
    for (const { body } of heldBodiesOf(objects)) {
      if (body.isSolid() && !SheetModel.isFailure(SheetModel.of(body as Solid, scene))) {
        return true;
      }
    }
    return false;
  }

  /** The part a request names by its solid's id or its label; −1 for none. */
  static indexOf(parts: readonly PartFlat[], name: string): number {
    const wanted = name.trim().toLowerCase();
    return parts.findIndex(part => part.solid.id === name || part.label.toLowerCase() === wanted);
  }

  /** The name of the `part()` an object is built in; null outside every part. */
  static partNameOf(obj: SceneObject): string | null {
    return FlatPatterns.enclosingPart(obj)?.partName ?? null;
  }

  /** The `part()` an object is built in — on an assembly, the part template; null outside every part. */
  static enclosingPart(obj: SceneObject): Part | null {
    for (let at: SceneObject | null = obj; at; at = at.getParent()) {
      if (at instanceof Part) {
        return at;
      }
    }
    return null;
  }

  /** How the timeline names each object ("Tab 1"), for the labels a view shows. */
  static labelsOf(scene: FlatScene): (obj: SceneObject) => string {
    const objects = typeof scene.getTimelineObjects === 'function' ? scene.getTimelineObjects() : scene.getAllSceneObjects();
    const labels = DefaultNames.labelsFor(objects);
    return obj => DefaultNames.labelFor(obj, labels);
  }

  /**
   * How a request names `wall`, `side` down, after a rebuild: the statement
   * of the tool that first made the wall, and the wall's place among the
   * walls that statement's tools recorded. Null for a wall whose tool was
   * written in no file.
   */
  static refOf(wall: Wall, side: SheetSide, objects: readonly SceneObject[]): FlatFaceRef | null {
    const { recorder, at } = wall.origin;
    const statement = recorder.getSourceLocation();
    if (!statement) {
      return null;
    }
    const first = FlatPatterns.placesAt(objects, statement).get(recorder);
    return first === undefined
      ? null
      : { statement: { filePath: statement.filePath, line: statement.line, column: statement.column }, wall: first + at, side };
  }

  // -------------------------------------------------------------------------

  /**
   * An assembly's flats: of each sheet metal body of a part template the
   * assembly inserts, with the template's instances — how many of it the
   * assembly holds. A body in no inserted part is in no instance, and is
   * left out. Each is labelled with its part's name and the configuration
   * it was inserted with (`tray (Long)`), and a label two would share —
   * parts inserted with different values, a part with two bodies — takes a
   * number (`tray 2`), so a request, a file name and a manifest row each
   * name one.
   */
  private static inserted(found: readonly PartFlat[], scene: AssemblyScene): PartFlat[] {
    const instancesOf = new Map<string, AssemblyInstance[]>();
    for (const instance of scene.getInstances()) {
      const listed = instancesOf.get(instance.part.id);
      if (listed) {
        listed.push(instance);
      } else {
        instancesOf.set(instance.part.id, [instance]);
      }
    }
    const taken = new Set<string>();
    const parts: PartFlat[] = [];
    for (const flat of found) {
      const part = FlatPatterns.enclosingPart(flat.holder);
      const instances = part ? instancesOf.get(part.id) : undefined;
      if (!part || !instances) {
        continue;
      }
      const configuration = instances.find(instance => instance.configuration !== undefined)?.configuration ?? null;
      const label = FlatPatterns.unique(configuration === null ? part.partName : `${part.partName} (${configuration})`, taken);
      parts.push({ ...flat, label, inserted: { part, configuration, instances } });
    }
    return parts;
  }

  /**
   * The feature that first made the body `solid` came from: the solid is
   * followed back through each feature that took a body to make it (a cut,
   * a fillet, a fuse — the first body it took, for one that took several)
   * to the one that took none.
   */
  private static firstMakerOf(solid: Solid, holder: SceneObject, objects: readonly SceneObject[]): SceneObject {
    let body: Shape = solid;
    let maker = holder;
    const seen = new Set<Shape>();
    while (!seen.has(body)) {
      seen.add(body);
      let source: { body: Shape; maker: SceneObject } | null = null;
      for (const object of objects) {
        const removal = object.getRemovedShapes().find(taken =>
          !taken.soft && taken.removedBy === maker && taken.shape.isBody() && successorsOf(taken).includes(body));
        if (removal) {
          source = { body: removal.shape, maker: object };
          break;
        }
      }
      if (!source) {
        break;
      }
      ({ body, maker } = source);
    }
    return maker;
  }

  /** `wanted`, or `wanted 2`, `wanted 3`, … — the first no label in `taken` has, case aside; taken with it. */
  private static unique(wanted: string, taken: Set<string>): string {
    let label = wanted;
    for (let n = 2; taken.has(label.toLowerCase()); n++) {
      label = `${wanted} ${n}`;
    }
    taken.add(label.toLowerCase());
    return label;
  }

  /**
   * One request applied to the part it names: the wall and side on the
   * bench, or — for a picked face that is no wall's — the face in
   * `notWalls`, for the engine to refuse.
   */
  private static choose(request: FlatFaceRequest, parts: PartFlat[], objects: readonly SceneObject[], notWalls: Map<PartFlat, Face>): void {
    const set = (part: PartFlat, wall: Wall, side: SheetSide) => {
      notWalls.delete(part);
      part.explicit = true;
      part.fixed = { wall: wall.id, side };
      part.fixedRef = FlatPatterns.refOf(wall, side, objects);
    };
    if (FlatFaceRequests.isRef(request)) {
      const places = FlatPatterns.placesAt(objects, request.statement);
      for (const part of parts) {
        const wall = part.model?.walls.find(candidate => {
          const first = places.get(candidate.origin.recorder);
          return first !== undefined && first + candidate.origin.at === request.wall;
        });
        if (wall) {
          set(part, wall, request.side);
          return;
        }
      }
      return;
    }
    const part = FlatPatterns.partOf(request, parts);
    if (!part.model) {
      // No slab, so no wall to lay on the bench: its error already says why.
      return;
    }
    const faces = FlatPatterns.viewerFaces(part.solid);
    const face = faces[request.face];
    if (!face) {
      throw new FlatFaceRequestError(
        `Face ${request.face} is not a face of ${part.label}: it has ${faces.length} faces, 0 to ${faces.length - 1}.`,
      );
    }
    const wall = SheetModel.wallAtFace(part.model, face);
    if (SheetModel.isFailure(wall)) {
      notWalls.set(part, face);
      part.explicit = true;
      part.fixed = null;
      part.fixedRef = null;
      return;
    }
    set(part, wall, wall.facesA.includes(face) ? 'a' : 'b');
  }

  /**
   * The part a picked face is on: the one it names, or the scene's only
   * one. A body that is no slab has no face to lay on the bench, so it is
   * not counted when the pick names no part.
   */
  private static partOf(pick: FlatFacePick, parts: PartFlat[]): PartFlat {
    const labels = parts.map(part => part.label);
    if (parts.length === 0) {
      throw new FlatFaceRequestError('This model has no sheet metal part to unfold.');
    }
    if (pick.part === undefined) {
      const unfolded = parts.filter(part => part.model !== null);
      if (unfolded.length > 1) {
        throw new FlatFaceRequestError(
          `This model has ${unfolded.length} sheet metal parts; say which the face is on (part): ${unfolded.map(part => part.label).join(', ')}.`,
          unfolded.map(part => part.label),
        );
      }
      return unfolded[0] ?? parts[0];
    }
    const at = FlatPatterns.indexOf(parts, pick.part);
    if (at < 0) {
      throw new FlatFaceRequestError(`No sheet metal part "${pick.part}". The parts are: ${labels.join(', ')}.`, labels);
    }
    return parts[at];
  }

  /**
   * The tools the statement at `location` made that recorded walls, in the
   * scene's order, each with the place its first wall takes among the
   * statement's walls. One tool for most statements; a repeat's statement
   * made every copy.
   */
  private static placesAt(objects: readonly SceneObject[], location: SourceLocation): Map<SceneObject, number> {
    const places = new Map<SceneObject, number>();
    let next = 0;
    for (const object of objects) {
      const at = object.getSourceLocation();
      if (!at || at.filePath !== location.filePath || at.line !== location.line || at.column !== location.column) {
        continue;
      }
      const record = SheetRecords.read(object);
      if (!record) {
        continue;
      }
      places.set(object, next);
      next += record.walls.length;
    }
    return places;
  }

  /** A solid's faces in the viewer's order (the explorer's first-seen order), as the solid's own. */
  private static viewerFaces(solid: Solid): (Face | null)[] {
    const oc = getOC();
    const map = new oc.TopTools_IndexedMapOfShape();
    try {
      oc.TopExp.MapShapes(solid.getShape(), oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum, map);
      const faces: (Face | null)[] = [];
      for (let i = 1; i <= map.Extent(); i++) {
        const raw = map.FindKey(i);
        try {
          faces.push(solid.getFace(raw));
        } finally {
          raw.delete();
        }
      }
      return faces;
    } finally {
      map.delete();
    }
  }
}
