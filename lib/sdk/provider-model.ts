import type { Solid } from "../common/solid.js";
import type { SceneObject } from "../common/scene-object.js";
import type { Part } from "../features/part.js";
import type { AssemblyInstance, AssemblyMate, AssemblyOccurrence, MateType } from "../rendering/assembly-scene.js";
import type { Scene } from "../rendering/scene.js";
import type { LengthUnit } from "../units/units.js";
import type { JsonValue } from "./generated-template.js";

/**
 * One part of the rendered model, as a provider reads it: in a part file
 * each `part()`, in an assembly each part template its `insert()`s built,
 * once however often it is inserted.
 */
export type ProviderPart = Readonly<{
  /** The part's id in this render, as the scene names it: a new render gives new ids. */
  id: string;
  /** The name `part('Plate', …)` gave it. */
  name: string;
  /**
   * The file its `part()` is written in, from the project's root with
   * forward slashes (`parts/plate.part.js`); null for a part written
   * outside the project (an installed package's) or when the project's
   * root is not known.
   */
  file: string | null;
  /** The material id `.material(id)` gave it, or null. */
  material: string | null;
  /** The values its body published with `property()`, by name: `{}` when it publishes none. */
  properties: Readonly<Record<string, JsonValue>>;
  /**
   * In an assembly, the configuration `insert(def, 'Long')` built the
   * template from; null for one built from the literals, and in a part file.
   */
  configuration: string | null;
  /**
   * The solids it holds now, after every later feature, in the part's own
   * frame: in an assembly, where the part file builds it, not where an
   * instance places it. A solid's `id` is the `shapeId` a page names it by.
   * The model owns them: never dispose one.
   */
  solids: readonly Solid[];
}>;

/** One inserted part of an assembly: an `insert()` of a part, a replica of one, or one a sub-assembly holds. */
export type ProviderInstance = Readonly<{
  /** The instance's id in this render (`inst-0`, `asm-0/inst-1`): the `instanceId` a page names it by. */
  id: string;
  /** Its name: the part's, or what `.name()` gave the insert. */
  name: string;
  /** The sub-assembly it is inserted in, by occurrence id (`asm-0`, `asm-0/asm-1`); `''` at the root. */
  owner: string;
  /** The template it is an instance of: the same object {@link ProviderModel.parts} lists. */
  part: ProviderPart;
  /** Whether a `replicate()` made it. */
  replica: boolean;
}>;

/** One inserted sub-assembly: an `insert()` of an `assembly()`, or a replica of one. */
export type ProviderOccurrence = Readonly<{
  /** Its id in this render, the path of the sub-assemblies it sits in: `asm-0`, `asm-0/asm-1`. */
  id: string;
  /** Its name: the assembly's, or what `.name()` gave the insert. */
  name: string;
  /** The name `assembly('Drawer', …)` gave the definition. */
  assembly: string;
  /** The sub-assembly it is inserted in, by id; `''` at the root. */
  parent: string;
}>;

/**
 * One side of a mate: what a `mate()` statement was handed for it.
 *
 * - `'connector'`: a part's connector on an instance (`base.connectors.axle`).
 * - `'assembly-connector'`: a `connector('name', [x, y, z])` of the assembly
 *   itself, on no instance.
 * - `'exposed'`: geometry a part published with `expose()`, on an instance
 *   (`cam.features.profile`): the sides of a tangent mate.
 */
export type ProviderMateSide = Readonly<{
  kind: 'connector' | 'assembly-connector' | 'exposed';
  /** The instance the side is on: the same object {@link ProviderModel.instances} lists. Null for an assembly connector. */
  instance: ProviderInstance | null;
  /** The name of the connector, or of the exposed geometry. */
  name: string;
}>;

/** One mate of an assembly: a `mate()` statement, one a sub-assembly holds, or a replica of one. */
export type ProviderMate = Readonly<{
  /** The mate's id in this render (`mate-0`, `asm-0/mate-1`). */
  id: string;
  /** The name `.name()` gave it, or null. */
  name: string | null;
  /** The sub-assembly its statement is written in, by occurrence id; `''` at the root. */
  owner: string;
  /** The kind of joint: `'fastened'`, `'revolute'`, `'slider'`, `'cylindrical'`, `'planar'`, `'parallel'`, `'pin-slot'` or `'tangent'`. */
  type: MateType;
  /** The first side `mate()` was given: the one whose frame the joint's Z, offset and limits are measured in. */
  a: ProviderMateSide;
  /** The second side. */
  b: ProviderMateSide;
  /** What `.rotate()` turned the joint by about its Z, in degrees; 0 without one. */
  rotate: number;
  /** Whether `.flip()` turned the second side over. */
  flip: boolean;
  /** What `.offset(x, y, z)` moved the joint by, in the model's unit; `[0, 0, 0]` without one. */
  offset: readonly [number, number, number];
  /**
   * What `.limits(min, max)` bounds the free motion to: a revolute's swing
   * in degrees, a slider's travel in the model's unit. Null without limits.
   */
  limits: readonly [number, number] | null;
  /** Tangent only: whether the contact follows the whole tangent chain of the picked geometry (false after `.noPropagate()`). True for every other mate. */
  propagate: boolean;
  /** Whether a `replicate()` made it. */
  replica: boolean;
}>;

/**
 * The rendered model as a provider reads it (`context.model`): its parts,
 * the solids outside every part, and, in an assembly, its instances,
 * sub-assemblies and mates. A documented, read-only view of the scene, which keeps
 * its shape while the scene's own members may change; every list is worked
 * out once, when first asked.
 */
export type ProviderModel = {
  /** Whether the model on screen is a part file or an assembly. */
  readonly kind: 'part' | 'assembly';
  /**
   * The unit the model's geometry is in: what every solid measures in. An
   * answer's lengths are in `context.unit`, so convert from this one.
   */
  readonly unit: LengthUnit;
  /** A part file's `part()`s, in model order; an assembly's part templates, each once, in the order first inserted. */
  parts(): readonly ProviderPart[];
  /** The solids no `part()` holds, in model order (a part file's loose extrudes); `[]` when there are none. */
  solids(): readonly Solid[];
  /** An assembly's inserted parts, nested ones and replicas included, in insert order; `[]` for a part file. */
  instances(): readonly ProviderInstance[];
  /** An assembly's inserted sub-assemblies, a parent before its children; `[]` for a part file. */
  occurrences(): readonly ProviderOccurrence[];
  /**
   * An assembly's mates as they are written, nested ones and replicas
   * included, in statement order; `[]` for a part file. What the statements
   * say, not what a solve made of them: no pose, and no word on whether a
   * mate could be met.
   */
  mates(): readonly ProviderMate[];
};

/** What an assembly scene adds to a scene, as the model reads it. */
type AssemblyRecords = {
  getInstances(): AssemblyInstance[];
  getOccurrences(): AssemblyOccurrence[];
  /** Absent on a scene of an engine from before the model listed mates. */
  getMates?(): AssemblyMate[];
};

/**
 * The provider model of a scene ({@link ProviderModel}), kept per scene and
 * project root, so every provider asked about one render reads the same
 * lists.
 *
 * The scene is read by its members' shapes, not their classes: a process may
 * hold more than one copy of the engine's modules (the tests' module runner
 * gives the server code its own), and a scene one copy rendered may be read
 * through another, as the registries allow (`Providers`). An assembly scene
 * is the one that lists instances, and a part is the object whose type is
 * `'part'`.
 */
export class ProviderModels {

  /** Per scene, the model by project root (`''` for an unknown one). */
  private static readonly kept = new WeakMap<Scene, Map<string, ProviderModel>>();

  /**
   * The model of `scene`. `root` is the project's root, absolute: a part's
   * `file` is made relative to it, and is null under a null root or outside it.
   */
  static of(scene: Scene, root: string | null): ProviderModel {
    let byRoot = ProviderModels.kept.get(scene);
    if (!byRoot) {
      byRoot = new Map();
      ProviderModels.kept.set(scene, byRoot);
    }
    const key = root ?? '';
    let model = byRoot.get(key);
    if (!model) {
      model = new SceneModel(scene, root);
      byRoot.set(key, model);
    }
    return model;
  }

  /**
   * `file` from `root`, with forward slashes; null when either is unknown or
   * the file is not under the root. Paths are compared as they are spelled,
   * the live editor's `virtual:live-render:` overlay aside, as the engine's
   * own project lookups compare them; a drive letter's case does not count.
   */
  static relative(file: string | null | undefined, root: string | null): string | null {
    if (!file || !root) {
      return null;
    }
    const path = ProviderModels.slashed(file);
    const dir = ProviderModels.slashed(root).replace(/\/+$/, '');
    if (dir === '') {
      return null;
    }
    const fold = (text: string) => text.replace(/^[A-Za-z]:/, drive => drive.toLowerCase());
    const [inPath, inDir] = [fold(path), fold(dir)];
    if (!inPath.startsWith(`${inDir}/`)) {
      return null;
    }
    const rest = path.slice(dir.length + 1);
    return rest === '' ? null : rest;
  }

  private static slashed(file: string): string {
    return file.replace('virtual:live-render:', '').replace(/\\/g, '/');
  }
}

/** {@link ProviderModel} over one scene, each list worked out on first read. */
class SceneModel implements ProviderModel {

  readonly kind: 'part' | 'assembly';

  private readonly assembly: AssemblyRecords | null;
  private partList: readonly ProviderPart[] | null = null;
  private solidList: readonly Solid[] | null = null;
  private instanceList: readonly ProviderInstance[] | null = null;
  private occurrenceList: readonly ProviderOccurrence[] | null = null;
  private mateList: readonly ProviderMate[] | null = null;
  /** Each part read so far, by the engine's part: an instance's `part` is the very object `parts()` lists. */
  private readonly read = new Map<Part, ProviderPart>();

  constructor(private readonly scene: Scene, private readonly root: string | null) {
    const records = scene as unknown as Partial<AssemblyRecords>;
    this.assembly = typeof records.getInstances === 'function' && typeof records.getOccurrences === 'function'
      ? records as AssemblyRecords
      : null;
    this.kind = this.assembly ? 'assembly' : 'part';
  }

  get unit(): LengthUnit {
    return this.scene.unit;
  }

  parts(): readonly ProviderPart[] {
    if (this.partList === null) {
      this.partList = Object.freeze(this.assembly ? this.templates(this.assembly) : this.declaredParts());
    }
    return this.partList;
  }

  solids(): readonly Solid[] {
    if (this.solidList === null) {
      const loose = new Set<Solid>();
      for (const object of this.topLevel()) {
        if (SceneModel.isPart(object)) {
          continue;
        }
        for (const solid of SceneModel.solidsOf(object)) {
          loose.add(solid);
        }
      }
      this.solidList = Object.freeze([...loose]);
    }
    return this.solidList;
  }

  instances(): readonly ProviderInstance[] {
    if (this.instanceList === null) {
      // The templates first: an instance's part is the one they list.
      this.parts();
      this.instanceList = Object.freeze((this.assembly?.getInstances() ?? []).map(instance => Object.freeze({
        id: instance.instanceId,
        name: instance.name,
        owner: instance.owner,
        part: this.partOf(instance.part, null),
        replica: instance.replica !== undefined,
      })));
    }
    return this.instanceList;
  }

  occurrences(): readonly ProviderOccurrence[] {
    if (this.occurrenceList === null) {
      this.occurrenceList = Object.freeze((this.assembly?.getOccurrences() ?? []).map(occurrence => Object.freeze({
        id: occurrence.occurrenceId,
        name: occurrence.name,
        assembly: occurrence.assemblyName,
        parent: occurrence.parentPath,
      })));
    }
    return this.occurrenceList;
  }

  mates(): readonly ProviderMate[] {
    if (this.mateList === null) {
      const instances = new Map(this.instances().map(instance => [instance.id, instance]));
      const side = (
        bound: { instanceId: string; connector: { connectorName: string } } | undefined,
        frame: { connector: { connectorName: string } } | undefined,
        geometry: { instanceId: string; exposed: { exposeName: string } } | undefined,
      ): ProviderMateSide => {
        if (geometry) {
          return Object.freeze({ kind: 'exposed', instance: SceneModel.instanceOf(instances, geometry.instanceId), name: geometry.exposed.exposeName });
        }
        if (bound) {
          return Object.freeze({ kind: 'connector', instance: SceneModel.instanceOf(instances, bound.instanceId), name: bound.connector.connectorName });
        }
        if (frame) {
          return Object.freeze({ kind: 'assembly-connector', instance: null, name: frame.connector.connectorName });
        }
        throw new Error('A mate of the model has a side with nothing on it.');
      };
      this.mateList = Object.freeze((this.assembly?.getMates?.() ?? []).map(mate => {
        const options = mate.options ?? {};
        return Object.freeze({
          id: mate.mateId,
          name: mate.name ?? null,
          owner: mate.owner,
          type: mate.type,
          a: side(mate.connectorA, mate.frameA, mate.geometryA),
          b: side(mate.connectorB, mate.frameB, mate.geometryB),
          rotate: options.rotate ?? 0,
          flip: options.flip ?? false,
          offset: Object.freeze([...(options.offset ?? [0, 0, 0])]) as readonly [number, number, number],
          limits: options.limits ? Object.freeze([...options.limits]) as readonly [number, number] : null,
          propagate: options.propagate ?? true,
          replica: mate.replica !== undefined,
        });
      }));
    }
    return this.mateList;
  }

  /** The instance a mate's side names, which the scene always lists. */
  private static instanceOf(instances: ReadonlyMap<string, ProviderInstance>, id: string): ProviderInstance {
    const instance = instances.get(id);
    if (!instance) {
      throw new Error(`A mate of the model names the instance "${id}", which the assembly does not hold.`);
    }
    return instance;
  }

  /** A part file's parts: its top-level `part()`s, in model order. */
  private declaredParts(): ProviderPart[] {
    return this.topLevel()
      .filter(SceneModel.isPart)
      .map(part => this.partOf(part as Part, null));
  }

  /**
   * An assembly's part templates, each once, in the order first inserted.
   * A template is a part as one `insert()` built it, so two configurations
   * of one part are two templates; its configuration is the one its
   * instances were inserted with, as the flat patterns read it.
   */
  private templates(assembly: AssemblyRecords): ProviderPart[] {
    const instancesOf = new Map<Part, AssemblyInstance[]>();
    for (const instance of assembly.getInstances()) {
      const listed = instancesOf.get(instance.part);
      if (listed) {
        listed.push(instance);
      } else {
        instancesOf.set(instance.part, [instance]);
      }
    }
    return [...instancesOf].map(([part, instances]) => {
      const configuration = instances.find(instance => instance.configuration !== undefined)?.configuration ?? null;
      return this.partOf(part, configuration);
    });
  }

  /** The provider's record of `part`, made on first read and the same object after. */
  private partOf(part: Part, configuration: string | null): ProviderPart {
    let record = this.read.get(part);
    if (!record) {
      const properties: Record<string, JsonValue> = {};
      for (const [name, value] of Object.entries(part.getPropertyValues())) {
        properties[name] = Array.isArray(value) ? Object.freeze([...value]) : value;
      }
      record = Object.freeze({
        id: part.id,
        name: part.partName,
        file: ProviderModels.relative(part.getSourceLocation()?.filePath, this.root),
        material: part.getMaterial() ?? null,
        properties: Object.freeze(properties),
        configuration,
        solids: Object.freeze(SceneModel.solidsOf(part)),
      });
      this.read.set(part, record);
    }
    return record;
  }

  /** The scene's top-level objects: a `part()` whole (its statements are its children), and every statement outside one. */
  private topLevel(): SceneObject[] {
    return this.scene.getAllSceneObjects().filter(object => object.getParent() === null);
  }

  /** The solids `object` holds now; a container's are its children's. */
  private static solidsOf(object: SceneObject): Solid[] {
    return object.getShapes(undefined, 'solid') as Solid[];
  }

  private static isPart(object: SceneObject): boolean {
    return object.getType() === 'part';
  }
}
