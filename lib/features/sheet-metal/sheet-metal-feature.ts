import { BuildError } from "../../common/build-error.js";
import { BucketDefs } from "../../common/bucket-defs.js";
import { BuildSceneObjectContext, SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import type { ShapeHistory } from "../../common/shape-history-tracker.js";
import type { FuseRefusal } from "../../helpers/scene-helpers.js";
import { BucketSelection, type FaceBucketArgs } from "../bucket-selection.js";
import { disposeBuildTemporaries } from "../build-temporaries.js";
import { ClassifiedBucketRemapper } from "../classified-buckets.js";
import { ClassifiedFaces, ExtrudeBase, type ProfileSource, type SolidOnlyCall } from "../extrude-base.js";
import type { LazySelectionSceneObject } from "../lazy-scene-object.js";
import { WrittenCalls } from "../written-calls.js";
import type { ResolvedRules, SheetMetalRules } from "./rules.js";
import type { RulesLookup } from "./rules-lookup.js";
import { SheetRecords, type SheetRecord } from "./sheet-record.js";

/**
 * A sheet metal tool that adds material: a tab, a flange. It builds a solid
 * as thick as the part's rules say, adds it to the model like an extrude
 * (`.add()`, `.new()`, `.scope()`), and writes down which of the faces it
 * built are the two sides of a wall, which are a bend and which run round
 * the thickness — the record the sheet model is read from.
 *
 * The class holds what every such tool shares: the rules it follows
 * (`.rules()`, else the nearest `sheetMetal()` before it), the record's way
 * through the tool's own fuse, and the `bendFaces()` accessor. Removing
 * material is another tool's work, so `.remove()` is refused here.
 */
export abstract class SheetMetalFeature extends ExtrudeBase {
  /** The chained calls of a profile's solid no sheet metal tool has a use for: the sheet has one thickness and square edges. */
  private static readonly REFUSED_CALLS: readonly SolidOnlyCall[] = ['thin', 'draft', 'endOffset', 'drill', 'remove'];

  constructor(protected readonly lookup: RulesLookup, profile?: ProfileSource) {
    super(profile);
  }

  /** The statement's callee, as its refusals name it: `tab`. */
  protected abstract callee(): string;

  /** Follow `rules` in place of the nearest `sheetMetal()` before the statement. */
  rules(rules: SheetMetalRules): this {
    this.lookup.use(rules);
    return this;
  }

  /** The rules the tool builds by, with every default applied; refused when the part states none before it. */
  resolvedRules(): ResolvedRules {
    return this.lookup.require(this.callee());
  }

  /** The faces of the bends the tool built, both sides of the sheet. */
  bendFaces(...args: FaceBucketArgs): LazySelectionSceneObject {
    const name = this.generateUniqueName(BucketSelection.suffix(BucketDefs.SHEET.bends, args));
    return BucketSelection.faces(this, name, BucketDefs.SHEET.bends, args);
  }

  override validate(): void {
    const tool = this.callee();
    WrittenCalls.refuse(this.solidCalls(), SheetMetalFeature.REFUSED_CALLS, call => call === 'remove'
      ? new BuildError(
        `${tool}() adds material; it has no .remove().`,
        "Cut a sheet metal part with extrude(…).remove() or cut(…).",
      )
      : new BuildError(
        `${tool}: .${call}() does not apply to sheet metal.`,
        `Take .${call}() out: the sheet has one thickness, the rules', and square edges.`,
      ));
    if (this.isSurface()) {
      throw new BuildError(`${tool}: .surface() does not apply to sheet metal.`, "Take .surface() out.");
    }
  }

  /**
   * Keeps `record` — the faces as built — as the tool's, then places
   * `solids` in the model as an extrude's are. The record follows the fuse
   * through {@link remapClassifiedBuckets}; what it named of the as-built
   * faces is freed with the build's other temporaries.
   */
  protected recordAndFuse(
    solids: Shape[],
    classified: ClassifiedFaces,
    record: SheetRecord,
    rules: ResolvedRules,
    context: BuildSceneObjectContext,
    fuseOpts?: { refuse?: FuseRefusal },
  ): void {
    SheetRecords.write(this, record, rules);
    this.finalizeAndFuse(solids, classified, context, fuseOpts);
    this.setFinalShapes(this.getShapes());
    disposeBuildTemporaries(this, [
      ...record.walls.flatMap(wall => [wall.a, wall.b]),
      ...record.bends.flatMap(bend => [bend.a, bend.b]),
      ...record.rim,
    ]);
  }

  /** The record follows the fuse with the standard buckets, read through the same history. */
  protected override remapClassifiedBuckets(history: ShapeHistory, finalShapes: Shape[]): void {
    const remapper = new ClassifiedBucketRemapper(history, finalShapes);
    let replaced: Shape[];
    try {
      replaced = SheetRecords.carry(this, remapper);
    } finally {
      remapper.dispose();
    }
    super.remapClassifiedBuckets(history, finalShapes);
    disposeBuildTemporaries(this, replaced);
  }

  override getDependencies(): SceneObject[] {
    return [...new Set([...this.getSourceDependencies(), ...this.lookup.dependencies()])];
  }

  /** The lookup of a copy of the tool: the same rules, or the copies `remap` holds of them. */
  protected remappedLookup(remap: Map<SceneObject, SceneObject>): RulesLookup {
    return this.lookup.remapped(remap);
  }

  override compareTo(other: ExtrudeBase): boolean {
    return other instanceof SheetMetalFeature
      && super.compareTo(other)
      && this.sameProfile(other)
      && this.lookup.matches(other.lookup);
  }

  /**
   * What every tool's payload says of its rules: the thickness it built
   * with, and the `sheetMetal()` it follows — for the edit dialog's
   * read-only line.
   */
  protected serializeRules() {
    const rules = this.lookup.rules;
    return {
      thickness: rules?.getResolved()?.thickness,
      rules: rules ? rules.serialize() : undefined,
    };
  }
}
