import { Part } from "./part.js";
import { PartBuildStack } from "./part-build-stack.js";
import { registerPartDefinitionClass } from "./part-args.js";
import type { Connector } from "./connector.js";
import type { Exposed } from "./exposed.js";
import type { PartProperty, PropertyValues } from "./part-property.js";
import type { SceneObject } from "../common/scene-object.js";
import type { Scene } from "../rendering/scene.js";
import { AssemblyScene } from "../rendering/assembly-scene.js";
import type { SourceLocation } from "../common/scene-object.js";
import { BreakpointHit } from "../common/breakpoint-hit.js";
import { getCurrentScene } from "../scene-manager.js";
import { getParamRegistry, popParamScope, pushParamScope } from "../param-registry.js";
import type { ParamOverrides, ParamVal } from "../param-registry.js";
import { canonicalVariantKey, collectedParamValues, toOverrideMap, warnUnknownOverrides } from "./param-overrides.js";
import { getActiveUnit, getUnitRegistry, withUnit } from "../units/registry.js";
import type { LengthUnit } from "../units/units.js";
import { PartRules } from "./part-rules.js";

/**
 * A lazy part definition created by `part(name, callback)`.
 *
 * Nothing builds at definition time — geometry materializes per VARIANT
 * (one distinct assignment of the definition's `param()` values), keyed by
 * the canonicalized override map and cached per scene, so
 * `insert(def, { Length: 380 })` twice builds one template shared by both
 * instances, exactly like the old `const base = factory(380)` sharing
 * pattern. Mirrors the lazy `Assembly` definition (13-sub-assemblies);
 * `part()`'s old eager build survives as the entry-file materialization
 * pass (every definition an open part file declares still renders).
 *
 * Detected across engine realms by duck-typed
 * `getType() === 'part-definition'`; the materialized scene object keeps
 * `getType() === 'part'`, so old-engine/new-server combinations stay
 * classifiable.
 *
 * The `T` parameter (the callback's return type) is deprecated: the return
 * value no longer feeds `def.features` — kept only so user code that passes
 * definitions around stays typed.
 */
export class PartDefinition<T = unknown> {
  /**
   * Built variants, per scene: canonical override key → template Part.
   * Keyed weakly so disposed scenes release their templates.
   */
  private readonly variantsByScene = new WeakMap<Scene, Map<string, Part>>();

  /** Display name new variants materialize with — `.name()` overrides partName. */
  private displayName: string;

  /** Material id new variants materialize with — `.material()` sets it; null until then. */
  private materialId: string | null = null;

  /** Appearance id new variants materialize with — `.appearance()` sets it; null until then. */
  private appearanceId: string | null = null;

  /** One warning per definition when a callback still returns a features object. */
  private warnedReturn = false;

  /** Why a part rule refuses this definition ({@link PartRules}), or null — see {@link refuse}. */
  private refusal: string | null = null;

  constructor(
    public readonly partName: string,
    private readonly callback: () => T,
    private sourceLocation: SourceLocation | null = null,
  ) {
    this.displayName = partName;
  }

  /**
   * The rules a `part()` call is checked against where it runs
   * ({@link PartRules}): a call inside a body of its own file — which no
   * export can reach — and a second `part()` of a name the file already
   * used are refused on the spot, before anything builds. The export rule
   * waits for the module's exports (`Scene.refuseUnexportedParts`). A
   * definition no script frame located (engine code, a test calling
   * `part()` directly) has no file, so the file rules do not apply.
   */
  checkDeclaration(scene: Scene | null): void {
    const location = this.sourceLocation;
    if (!location) {
      return;
    }
    if (getParamRegistry().currentBodyFile() === location.filePath) {
      this.refuse(PartRules.nestedMessage(this.partName));
      return;
    }
    if (scene && !scene.claimPartName(this.partName, location)) {
      this.refuse(PartRules.duplicateMessage(this.partName));
    }
  }

  /**
   * Refuse the definition under a part rule: its body never runs, and every
   * variant is an empty part whose build error is `message`, reported on
   * its row at its `part()` call. A variant `scene` already built (a read
   * while the module was still evaluating, before its exports were known)
   * is refused in place, and the renderer leaves its members unbuilt. The
   * first refusal stands.
   */
  refuse(message: string, scene?: Scene): void {
    if (this.refusal === null) {
      this.refusal = message;
    }
    for (const variant of scene ? this.builtVariantsIn(scene) : []) {
      variant.refuse(this.refusal);
    }
  }

  /** The export rule's refusal — `Scene.refuseUnexportedParts` calls it for a part its module does not export. */
  refuseUnexported(scene: Scene): void {
    this.refuse(PartRules.unexportedMessage(this.partName), scene);
  }

  /** Why a part rule refuses this definition, or null when it builds. */
  getRefusal(): string | null {
    return this.refusal;
  }

  /** Re-stamp where the definition was authored — variants built after this call carry it. */
  setSourceLocation(location: SourceLocation): this {
    this.sourceLocation = location;
    return this;
  }

  getSourceLocation(): SourceLocation | null {
    return this.sourceLocation;
  }

  /** The name variants materialize with — `partName` unless `.name()` overrode it. */
  getDisplayName(): string {
    return this.displayName;
  }

  getType(): string {
    return "part-definition";
  }

  /** Rename: variants materialized after this call carry `value` as their part name. */
  name(value: string): this {
    this.displayName = value;
    return this;
  }

  /**
   * Assigns the part's material by id — a built-in (`'fluidcad-steel-1020'`,
   * `'fluidcad-aluminum-6061'`, …) or a key of the `materials` map in the
   * project's `fluidcad.json`. Mass in Shape Properties derives from it.
   * An id the merged list does not know is a warning on the part's row,
   * never a build error: the geometry builds and the raw id stays on the
   * part. Variants materialized after this call carry it, like `.name()`.
   *
   *     export const bracket = part('Bracket', () => { … }).material('fluidcad-aluminum-6061')
   *
   * @param id - A material id from the built-in list or the project's `fluidcad.json` `materials` map.
   */
  material(id: string): this {
    if (typeof id !== "string" || id.length === 0) {
      throw new Error(`part '${this.partName}': .material() takes a material id, e.g. .material('fluidcad-steel-1020').`);
    }
    this.materialId = id;
    return this;
  }

  /** The material id `.material()` assigned, or null. */
  getMaterial(): string | null {
    return this.materialId;
  }

  /**
   * Assigns the part's appearance by id — the look the viewport shades its
   * bodies with (`'oak'`, `'steel'`, `'brass'`, …; see the Appearance docs
   * for the list). A look, not a substance: it is independent of
   * `.material()`, which names what the part is made of for its mass. A
   * face painted with `color()` keeps its flat colour over the appearance.
   * An id the table does not know is a warning on the part's row, never a
   * build error: the geometry builds and the raw id stays on the part.
   * Variants materialized after this call carry it, like `.name()`.
   *
   *     export const shelf = part('Shelf', () => { … }).appearance('oak')
   *
   * @param id - An appearance id from the built-in list.
   */
  appearance(id: string): this {
    if (typeof id !== "string" || id.length === 0) {
      throw new Error(`part '${this.partName}': .appearance() takes an appearance id, e.g. .appearance('oak').`);
    }
    this.appearanceId = id;
    return this;
  }

  /** The appearance id `.appearance()` assigned, or null. */
  getAppearance(): string | null {
    return this.appearanceId;
  }

  private variantsIn(scene: Scene): Map<string, Part> {
    let variants = this.variantsByScene.get(scene);
    if (!variants) {
      variants = new Map();
      this.variantsByScene.set(scene, variants);
    }
    return variants;
  }

  /** Whether any variant of this definition was built into `scene`. */
  hasVariantIn(scene: Scene): boolean {
    return (this.variantsByScene.get(scene)?.size ?? 0) > 0;
  }

  /** The variants built into `scene`, in build order — the timeline lists them at this definition's call. */
  builtVariantsIn(scene: Scene): Part[] {
    return [...(this.variantsByScene.get(scene)?.values() ?? [])];
  }

  /**
   * The insert path: always builds under a parameter scope (even with zero
   * overrides), so an inserted part's `param()` calls never reach the
   * consuming file's global registry / params panel. `configuration` is the
   * row `insert(def, 'Name', extra)` asked for: the body's `configurations()`
   * resolves it, and `extra` layers on top of the row.
   */
  materializeVariant(scene: Scene, extra?: ParamOverrides, configuration?: string): Part {
    return this.buildVariant(scene, toOverrideMap(extra), true, configuration);
  }

  /**
   * The entry-file path (standalone render of the defining file): builds
   * through the GLOBAL registry so the definition's params land in the
   * panel with override/baseline bookkeeping intact.
   */
  materializeInto(scene: Scene): Part {
    return this.buildVariant(scene, new Map(), false);
  }

  /**
   * Materialize into the current scene — the host's export arm and the
   * legacy-access hatch (`def.features`, `.from(def)`, transform-argument
   * coercion). In an assembly scene the build is SCOPED like insert()'s:
   * a read and an insert() share the default-variant template instead of
   * racing for the cache slot with different scoping, and the definition's
   * param() calls never leak into the consuming assembly's global registry
   * (they are the part's insertion interface, not the assembly's panel).
   * Part-kind scenes keep panel semantics — the same unscoped build the
   * entry-file pass does.
   */
  materialize(): Part {
    const scene = getCurrentScene();
    if (!scene) {
      throw new Error(`part '${this.partName}': no active scene to build into.`);
    }
    if (scene instanceof AssemblyScene) {
      return this.materializeVariant(scene);
    }
    return this.materializeInto(scene);
  }

  /**
   * The variant `overrides` names in `scene`: the one cached under its key
   * (its unit, configuration and canonical overrides), else a new template
   * whose body ({@link runBody}) runs once now. `scoped` builds under a
   * parameter scope of `overrides` — the insert path, which keeps the
   * body's `param()` calls out of the consumer's registry; unscoped, they
   * register globally (the entry-file path). A subclass that reads its
   * values another way (`definePart`) passes the canonical values it keys
   * the variant by, unscoped.
   */
  protected buildVariant(scene: Scene, overrides: Map<string, ParamVal>, scoped: boolean, configuration?: string): Part {
    const variants = this.variantsIn(scene);
    // The body's numbers are in the DEFINING file's unit, whatever the
    // consumer runs in. The consumer is the ACTIVE unit at this call: the
    // scene's root unit for insert() and the entry-file pass, the enclosing
    // part's unit when another definition reads `def.features` mid-body.
    // The render pass rescales the built geometry from the former into the
    // latter (part-scale.ts) — nothing is built here, only registered.
    const definitionUnit = getUnitRegistry().resolve(this.sourceLocation?.filePath);
    const targetUnit = getActiveUnit();
    const key = variantKey(overrides, targetUnit, configuration);
    const cached = variants.get(key);
    if (cached) {
      return cached;
    }
    if (this.refusal !== null) {
      // A refused definition never runs its body: the variant is the empty
      // part its row shows the refusal on.
      return this.refusedVariant(scene, this.refusal, this.sourceLocation, key);
    }
    // A read that lands here while THIS definition's body is still running
    // is a dependency loop — refused with the loop named, never recursed.
    PartBuildStack.enter(scene, this);

    const partObj = this.newVariant(definitionUnit, targetUnit);

    const scope = scoped ? pushParamScope(overrides, configuration) : null;
    // The registry's body frame is what `configurations()` checks: it must
    // run before this body's first `param()`, once per run.
    const registry = getParamRegistry();
    let extensions: T;
    try {
      // Templates are always top-level: a definition referenced mid-build of
      // another container (a filter's `.from(def)`, a nested reference) must
      // not become that container's child.
      extensions = withUnit(definitionUnit, () => scene.runTopLevel(() => {
        scene.startProgressiveContainer(partObj);
        registry.beginBody(this.partName, "part", this.sourceLocation?.filePath ?? null);
        try {
          const result = this.runBody(scene, partObj, overrides);
          // Connectors the consuming assembly declared on this definition
          // (`connector(def, 'name', …)`) are made last, still inside the
          // part and in its unit: they stand on the finished body.
          if (scene instanceof AssemblyScene) {
            for (const declared of scene.declaredConnectorsOf(this)) {
              declared.attach(scene, partObj);
            }
          }
          return result;
        } finally {
          registry.endBody();
          scene.endProgressiveContainer();
        }
      }));
    } catch (e) {
      if (e instanceof BreakpointHit) {
        // A paused build IS this variant's world: the partial Part is already
        // in the scene, so record it — otherwise a second materialization
        // pass (the host's export arm plus the leftover-definitions pass both
        // materialize entry-file definitions) re-runs the callback and lands
        // a DUPLICATE partial part in the same scene. The pause is stamped on
        // the partial so consumer reads of an exposure the breakpoint kept
        // from registering re-propagate the pause instead of failing the
        // render (Part.features).
        partObj.markPaused(e);
        variants.set(key, partObj);
      }
      throw e;
    } finally {
      PartBuildStack.exit(scene, this);
      if (scope) {
        popParamScope();
      }
    }

    if (extensions && typeof extensions === 'object' && !this.warnedReturn) {
      // Hard cutover: the callback's return value no longer feeds
      // `def.features` — publications are declared with expose().
      this.warnedReturn = true;
      console.warn(
        `part '${this.partName}': the callback's return value is ignored — `
        + `declare publications with expose('name', source); consumers keep reading def.features.<name>.`,
      );
    }
    if (scope) {
      if (scope.collected.size > 0) {
        partObj.params = Array.from(scope.collected.values());
        partObj.paramValues = collectedParamValues(scope);
      }
      if (scope.configurationNames) {
        partObj.configurations = scope.configurationNames;
      }
      warnUnknownOverrides('part', this.partName, scope);
    }

    // Rescaling into the target unit happens at render time, once the
    // part's members have built (SceneRenderer → scaleForeignPart): the
    // geometry does not exist yet here. Geometry and part-owned connectors
    // are scaled, never the instance pose.
    variants.set(key, partObj);
    return partObj;
  }

  /**
   * Run one variant's body, inside the variant's part (the active
   * container), in the definition's unit: a `part()` body is its callback,
   * whose `param()` calls read `overrides` through the parameter scope. A
   * subclass whose body is engine code (`definePart`) builds the variant's
   * statements from `overrides` itself.
   */
  protected runBody(_scene: Scene, _part: Part, _overrides: ReadonlyMap<string, ParamVal>): T {
    return this.callback();
  }

  /**
   * A variant refused on the spot: an empty part whose body never runs and
   * whose build error is `message`, reported on its row at `location` — the
   * statement that asked for it. It is in `scene`, top-level; with a `key`
   * it is cached under it, so a second request for the same variant shares
   * it (and the definition counts as built in `scene`), else every request
   * gets one of its own, at its own statement.
   */
  protected refusedVariant(scene: Scene, message: string, location: SourceLocation | null, key?: string): Part {
    const cached = key === undefined ? undefined : this.variantsIn(scene).get(key);
    if (cached) {
      return cached;
    }
    const refused = this.newVariant(
      getUnitRegistry().resolve(this.sourceLocation?.filePath),
      getActiveUnit(),
    );
    if (location) {
      refused.setSourceLocation(location);
    }
    refused.refuse(message);
    scene.runTopLevel(() => {
      scene.startProgressiveContainer(refused);
      scene.endProgressiveContainer();
    });
    if (key !== undefined) {
      this.variantsIn(scene).set(key, refused);
    }
    return refused;
  }

  /** A new, empty variant: the definition's name, location, material and appearance, in its unit, consumed in `targetUnit`. */
  private newVariant(definitionUnit: LengthUnit, targetUnit: LengthUnit): Part {
    const partObj = new Part(this.displayName);
    if (this.sourceLocation) {
      partObj.setSourceLocation(this.sourceLocation);
    }
    partObj.setMaterial(this.materialId);
    partObj.setAppearance(this.appearanceId);
    // The Part itself bypasses registerBuilder so it is stamped here.
    partObj.setUnit(definitionUnit);
    partObj.setTargetUnit(targetUnit);
    return partObj;
  }

  /**
   * The definition's geometry interface: exposure sources by name, as
   * registered by the part body's `expose('name', source)` statements.
   * First touch materializes the default variant into the current scene.
   *
   * Untyped by design (mirroring `InstanceConnectors`): the `T` inferred
   * from the callback no longer types this — the callback return value is
   * a deprecated contract and no longer feeds `features`.
   */
  get features(): Record<string, SceneObject> {
    return this.materialize().features;
  }

  getConnectors(): Connector[] {
    return this.materialize().getConnectors();
  }

  getNamedConnectors(): Record<string, Connector> {
    return this.materialize().getNamedConnectors();
  }

  getExposed(): Exposed[] {
    return this.materialize().getExposed();
  }

  getNamedExposures(): Record<string, SceneObject> {
    return this.materialize().getNamedExposures();
  }

  /**
   * The definition's value interface: `property()` values of the DEFAULT
   * variant (a part file sizing itself from a donor's
   * `def.properties.internalWidth`). An inserted variant's own values
   * are on its instance: `instance.properties.<name>`.
   */
  get properties(): PropertyValues {
    return this.materialize().properties;
  }

  getProperties(): PartProperty[] {
    return this.materialize().getProperties();
  }
}

/**
 * Variant cache key: the configuration name, the canonical override map and
 * the unit the variant is consumed in. One render has one root, so a
 * definition normally meets a single target unit per scene — but a
 * foreign-unit part reading another definition mid-body consumes it in ITS
 * unit, and the root may consume the same definition in the scene's, so the
 * two scaled templates must not share a slot. The configuration is part of
 * the identity, not expanded into values: `insert(def, 'Wide')` twice shares
 * one template, while `insert(def, 'Wide')` and `insert(def, { Width: 1200 })`
 * build their own even when the row holds exactly that value — the row is
 * only known once the body runs, after the cache is consulted.
 */
function variantKey(overrides: Map<string, ParamVal>, targetUnit: LengthUnit, configuration?: string): string {
  return `${targetUnit}\u0000${configuration ?? ''}\u0000${canonicalVariantKey(overrides)}`;
}

/**
 * Coerce any part definitions among mixed user arguments to their built
 * default variant in the current scene — the runtime half of definitions
 * flowing where built parts used to (`translate(50, 0, 0, def)`,
 * `face().from(def)`, `remove(def)`). Coercion at argument-evaluation time
 * keeps build order: the donor's geometry enters the scene before the
 * consuming statement does.
 */
registerPartDefinitionClass(PartDefinition);
