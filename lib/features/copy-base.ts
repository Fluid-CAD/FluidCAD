import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import type { Shape } from "../common/shape.js";
import { Axis } from "../math/axis.js";
import { ShapeOps } from "../oc/shape-ops.js";
import { AxisObjectBase } from "./axis-renderable-base.js";
import { Connector } from "./connector.js";
import { ConnectorAxis } from "./connector-axis.js";
import { ConnectorCopy, ConnectorCopyRules, ConnectorCopyScope, ConnectorFamily } from "./connector-copy.js";
import { Part } from "./part.js";
import type { CopySlot, CopySlotLayout } from "./copy-layout.js";
import { type HeldShape, liveOperandShapes } from "../helpers/live-solids.js";
import { SheetMetalPart } from "./sheet-metal/sheet-metal-part.js";

/**
 * An axis a copy can follow: a concrete Axis, a scene-resident axis object,
 * or a connector's Z axis ({@link ConnectorAxis}).
 */
export type CopyAxisSource = Axis | AxisObjectBase | ConnectorAxis;

/**
 * Shared base for the 3D copy features. A copy takes the shapes its targets
 * hold and adds one moved clone of them per slot of its layout — the slots
 * `CopyLayout` numbers from the statement's axes and options, or, for
 * `copy(pattern, …)` ({@link CopyPattern}), the slots of the repeat it
 * follows.
 *
 * Connector targets never go through that shape path (a connector's only
 * shape is its meta marker): each one gets a {@link ConnectorFamily} instead,
 * one {@link ConnectorCopy} per placed slot, made when the statement runs and
 * folded away under it like a repeat's clones.
 *
 * Also holds axis-source equality for `compareTo`, which runs during
 * cache-compare — before any render — when an `AxisObjectBase` source may not
 * yet have its resolved `Axis` state. The slot moves read the axis lazily, at
 * build time, safe because an axis object is always added to the scene (and
 * thus built) before the copy that consumes it.
 */
export abstract class CopyBase extends SceneObject {

  /**
   * Explicit targets, connectors included, or null for the target-less
   * "copy everything before me" form.
   */
  abstract targetObjects: SceneObject[] | null;

  /** The families this statement made, one per connector target, in target order. */
  private families: ConnectorFamily[] = [];

  /**
   * The statement's slots. Safe at parse time: counts resolve from the
   * options, and each slot's move stays lazy until build.
   */
  abstract slotLayout(): CopySlotLayout;

  /**
   * Why the statement's own options can't copy a connector — a count below
   * one, or a form connector copies don't support yet — or null.
   */
  protected abstract connectorOptionsRefusal(): string | null;

  /**
   * The `repeat()` whose slots the statement follows, or null when it lays
   * out its own pattern — the families name it for the slots it skipped.
   */
  protected followedPattern(): SceneObject | null {
    return null;
  }

  override hidesChildren(): boolean {
    return true;
  }

  /** The explicit targets that are connectors, in target order. */
  connectorTargets(): Connector[] {
    return (this.targetObjects ?? []).filter((target): target is Connector => target instanceof Connector);
  }

  /**
   * Copy the connector targets: one family per seed, one copy per placed
   * slot, parented under this statement — called when the statement runs,
   * right after it joins the scene; the builder registers the returned
   * copies after it, so they build after their seeds and axes. A target
   * {@link ConnectorCopyRules} refuses — or options a connector copy can't
   * take — refuses the whole statement instead, and nothing is copied.
   */
  copyConnectors(scope: ConnectorCopyScope): ConnectorCopy[] {
    const seeds = this.connectorTargets();
    if (seeds.length === 0) {
      return [];
    }
    const refusal = ConnectorCopyRules.seedRefusal(seeds, scope) ?? this.connectorOptionsRefusal();
    if (refusal) {
      this.refuse(refusal);
      return [];
    }
    const layout = this.slotLayout();
    const pattern = this.followedPattern();
    const copies: ConnectorCopy[] = [];
    for (const seed of seeds) {
      const family = new ConnectorFamily(seed, this, layout.originalSlot, layout.slotCount, pattern);
      for (const { slot, matrix } of layout.slots) {
        const copy = new ConnectorCopy(seed, slot, matrix);
        this.addChildObject(copy);
        family.add(copy);
        copies.push(copy);
      }
      seed.attachFamily(family);
      this.families.push(family);
    }
    if (copies.length > 0) {
      // Like a repeat's row: shown while its copies draw, whatever later
      // features do to the shapes it copies.
      this.setAlwaysVisible();
    }
    return copies;
  }

  build(context: BuildSceneObjectContext) {
    const objects = this.shapeTargets(context);

    // A target's own shapes go through `removeShapes` — a datum is only
    // hidden by it — and a body a later feature took from a named target is
    // read where that feature left it (liveOperandShapes) and taken from there.
    // What the copy makes of each original: the original itself, moved over
    // as it is, and its clones — the successors its removal records.
    // A curve a feature has used and hidden — the sketch under a repeated
    // extrude — no longer stands in the model, and is not copied: the same
    // rule a move follows (transformTargets).
    const shown = new Set(context.getSceneObjects());
    const held = objects.flatMap(obj => {
      const hiddenCurves = new Set(liveCurvesOf(obj));
      for (const curve of obj.getShapes({}, undefined, shown)) {
        hiddenCurves.delete(curve);
      }
      return liveOperandShapes(obj).filter(({ shape }) => !hiddenCurves.has(shape));
    });
    SheetMetalPart.refuseTaking("copy", 'copied', held, context.getSceneObjects());
    const clones = this.stampSlots(held, this.slotLayout().slots);
    const made = (shape: Shape): Shape[] | undefined => {
      const list = clones.get(shape);
      return list ? [shape, ...list] : undefined;
    };
    for (const obj of objects) {
      obj.removeShapes(this, undefined, made);
    }
    for (const { holder, shape } of held) {
      if (!objects.includes(holder)) {
        holder.removeShape(shape, this, made(shape));
      }
    }
    // The originals move over as they are: their colours come along from
    // the holder they leave, authors kept.
    for (const { holder, shape } of held) {
      this.addShape(shape);
      this.carryFaceColors(holder, shape);
    }
    for (const { shape } of held) {
      this.addShapes(clones.get(shape) ?? []);
    }
  }

  /**
   * The targets whose shapes the statement copies: the explicit ones that
   * aren't connectors — none at all when every explicit target is one, never
   * the target-less fallback — or, for the target-less form, everything
   * still active before it but the enclosing part. That part is a member of
   * its own scope, yet its shapes are its members', each listed on its own:
   * taking it too copied every solid twice and, removing through it, stripped
   * every member — a connector's marker included, though a copy without
   * targets never copies connectors.
   */
  private shapeTargets(context: BuildSceneObjectContext): SceneObject[] {
    if (this.targetObjects === null) {
      return context.getActiveSceneObjects()
        .filter(obj => !(obj instanceof Part) && !(obj instanceof Connector));
    }
    return this.targetObjects.filter(target => !(target instanceof Connector));
  }

  /** One moved clone of every original shape per slot, in slot order, each with the original's colours — keyed by original, not yet added. */
  private stampSlots(held: HeldShape[], slots: CopySlot[]): Map<Shape, Shape[]> {
    const placements = slots.map(({ matrix }) => matrix.resolve());
    const clones = new Map<Shape, Shape[]>();
    for (const { holder, shape } of held) {
      const colors = holder.getFaceColors(shape);
      const made: Shape[] = [];
      try {
        for (const placement of placements) {
          const { shape: transformed, colors: carried } = ShapeOps.transformColored({ shape, colors }, placement);
          transformed.setMeshSource(shape, placement);
          made.push(transformed);
          this.recordCarriedColors(carried);
        }
      } finally {
        colors.delete();
      }
      clones.set(shape, made);
    }
    return clones;
  }

  protected static axisSourceEquals(a: CopyAxisSource, b: CopyAxisSource): boolean {
    if (a instanceof ConnectorAxis || b instanceof ConnectorAxis) {
      return a instanceof ConnectorAxis && a.compareTo(b);
    }
    const aObj = a instanceof AxisObjectBase;
    const bObj = b instanceof AxisObjectBase;
    if (aObj !== bObj) {
      return false;
    }
    if (aObj) {
      return a.compareTo(b as AxisObjectBase);
    }
    return (a as Axis).equals(b as Axis);
  }

  getDisplayType(): string {
    return "Copy";
  }

  /**
   * The connector families the statement made — for a row that copies
   * connectors, the seeds (ids read live, as the render emits them), the
   * pattern's numbering, the slots its copies sit at, and whether connectors
   * are all it copies (the timeline files such a row with the part's
   * connectors). Nothing otherwise.
   */
  serialize() {
    if (this.families.length === 0) {
      return {};
    }
    const [first] = this.families;
    return {
      connectorCopies: {
        seeds: this.families.map(family => ({ id: family.seed.id, name: family.seed.connectorName })),
        originalSlot: first.originalSlot,
        slotCount: first.slotCount,
        slots: first.getCopies().map(copy => copy.slot),
        connectorsOnly: (this.targetObjects ?? []).every(target => target instanceof Connector),
      },
    };
  }
}

/** The curves — edges and wires — `obj` hands a feature that reads it. */
function liveCurvesOf(obj: SceneObject): Shape[] {
  return obj.getShapes({}).filter(shape => shape.isEdge() || shape.isWire());
}
