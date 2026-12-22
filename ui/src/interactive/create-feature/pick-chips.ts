import { gotoSource, type SourceSlotRef } from '../../api';
import type { SelectionChipRow } from '../../helpers/entities';
import { SceneIndex } from '../../helpers/scene-index';
import type { SceneObjectRender } from '../../types';
import type { PickSlotChip } from '../pick-slot';

/** A statement a chip names: where it is written, under the name its feature goes by in the timeline. */
export type NamedStatement = { label: string; filePath: string; line: number; column: number };

/** An edge, a face or a vertex a chip names, by the shape it is on. */
export type ChipEntity = { shapeId: string; sub: { type: 'edge' | 'face' | 'vertex' } };

/** What a slot adds to a chip's words: its badge and its ✕. */
export type ChipTrim = Pick<PickSlotChip, 'badge' | 'badgeMuted' | 'removable'>;

/**
 * A chosen target as its chip reads it: a body by its statement, or — in an
 * edit — an argument kept as written (`label`), with the call site of the
 * statement it names where it names one.
 */
export type TargetChip =
  | { kind: 'option'; option: NamedStatement }
  | { kind: 'keep'; label: string; loc?: { filePath: string; line: number; column: number } };

/** How a chip names an entity, one and several. */
const ENTITY_WORDS = {
  edge: ['Edge', 'edges'],
  face: ['Face', 'faces'],
  vertex: ['Vertex', 'vertices'],
} as const;

/**
 * The chips of the pick slots, written in one place so a pick reads the same
 * in every dialog — and the same in an edit, where the chip stands for what
 * the statement already has, as in a create, where the user just picked it:
 *
 * - a **statement** (a sketch, a plane, an axis, a curve, a solid's feature)
 *   reads as its feature's name — the one `.name('…')` gave it, else its
 *   default `<Type> <n>` — beside its line, which jumps to it;
 * - an **entity** (an edge, a face, a vertex) reads as what it is and the
 *   feature it is on (`Face · Base`), beside that feature's line;
 * - an argument of an edited statement that the scene cannot name (an
 *   expression, a statement no longer on offer) reads **as written**.
 */
export class PickChips {
  /** The name a feature's row goes by: the one `.name('…')` gave it, else its default `<Type> <n>`; `fallback` for a row that carries none. */
  static nameOf(row: SceneObjectRender, fallback: string): string {
    return row.name || fallback;
  }

  /**
   * How a chip names one entity of a sketch taken on its own: what it is —
   * its own name, else its type — and the sketch it is drawn in (`Line ·
   * Sketch 1`).
   */
  static sketchEntityLabel(entity: SceneObjectRender, sketchName: string): string {
    const type = entity.type ?? 'entity';
    return `${PickChips.nameOf(entity, `${type.charAt(0).toUpperCase()}${type.slice(1)}`)} · ${sketchName}`;
  }

  /** A statement's chip: its feature's name, and its line with the jump to it. */
  static statement(option: NamedStatement, trim: ChipTrim = {}): PickSlotChip {
    return {
      ...trim,
      label: option.label,
      line: option.line,
      onGoto: () => gotoSource({ filePath: option.filePath, line: option.line, column: option.column }),
    };
  }

  /** An entity's chip: what it is and the feature it is on, with that feature's line. */
  static entity(entity: ChipEntity, sceneObjects: readonly SceneObjectRender[], trim: ChipTrim = {}): PickSlotChip {
    return PickChips.part(ENTITY_WORDS[entity.sub.type][0], entity.shapeId, sceneObjects, trim);
  }

  /**
   * The chip of a part of a shape that goes by a name of its own (`Edge
   * end`, `Corner`): `what`, and the feature the shape is on, with that
   * feature's line.
   */
  static part(what: string, shapeId: string, sceneObjects: readonly SceneObjectRender[], trim: ChipTrim = {}): PickSlotChip {
    return PickChips.on(what, PickChips.featureOf(shapeId, sceneObjects), trim);
  }

  /**
   * Several entities held as one pick, as one chip: how many of what
   * (`3 edges`), and the feature they are on where they share one. A single
   * entity reads as {@link entity} names it.
   */
  static entities(entities: readonly ChipEntity[], sceneObjects: readonly SceneObjectRender[], trim: ChipTrim = {}): PickSlotChip {
    if (entities.length === 1) {
      return PickChips.entity(entities[0], sceneObjects, trim);
    }
    const type = entities[0]?.sub.type;
    const noun = type !== undefined && entities.every(entity => entity.sub.type === type) ? ENTITY_WORDS[type][1] : 'picks';
    const features = new Set(entities.map(entity => PickChips.featureOf(entity.shapeId, sceneObjects)));
    const [feature] = features;
    return PickChips.on(`${entities.length} ${noun}`, features.size === 1 ? feature : undefined, trim);
  }

  /**
   * The chip of one row of a pick set ({@link selectionChipRows}): a plain
   * pick as the entity it is, on the feature it is on; a chain under its
   * own label (`Tangent chain · 4 edges`).
   */
  static row(row: SelectionChipRow, sceneObjects: readonly SceneObjectRender[], trim: ChipTrim = {}): PickSlotChip {
    return row.chain ? { ...trim, label: row.label } : PickChips.entity(row.members[0], sceneObjects, trim);
  }

  /** An argument the scene cannot name, as the statement writes it. */
  static written(text: string, trim: ChipTrim = {}): PickSlotChip {
    return { ...trim, label: text };
  }

  /**
   * What an argument of an edited statement reads as, given what the engine
   * resolved it to: the chip a pick of the same thing would wear — the
   * statement it names, where `statements` (the slot's own options) offer
   * it, or the entities it selects, while this scene draws them (an answer
   * from before a render names shapes that are gone). Null where the scene
   * cannot name it: a slot then shows the argument {@link written}.
   */
  static kept(
    ref: SourceSlotRef | null | undefined,
    sceneObjects: readonly SceneObjectRender[],
    statements: readonly NamedStatement[] = [],
  ): PickSlotChip | null {
    if (ref?.kind === 'sketch') {
      const option = statements.find(statement => statement.filePath === ref.filePath && statement.line === ref.line);
      return option ? PickChips.statement(option) : null;
    }
    const drawn = ref?.kind === 'entities' && ref.entities.length > 0
      && ref.entities.every(entity => PickChips.featureOf(entity.shapeId, sceneObjects) !== undefined);
    return drawn ? PickChips.entities(ref.entities, sceneObjects) : null;
  }

  /**
   * An argument of an edited statement as its slot shows it: `resolved` —
   * the chip a pick of the same thing would wear ({@link kept}) — or, where
   * the scene cannot name it, the argument as written. Either way the
   * argument as written is its tooltip.
   */
  static own(text: string, resolved: PickSlotChip | null, trim: ChipTrim = {}): PickSlotChip {
    return { ...(resolved ?? PickChips.written(text)), ...trim, title: text };
  }

  /**
   * A chosen target's chip, with its ✕: a body by its statement — one
   * picked, or an argument of an edited statement the scene offers — and an
   * argument the scene does not offer as written, beside the line of the
   * statement it names where it names one.
   */
  static target(choice: TargetChip): PickSlotChip {
    if (choice.kind === 'option') {
      return PickChips.statement(choice.option, { removable: true });
    }
    const named = choice.loc ? PickChips.statement({ ...choice.loc, label: choice.label }) : null;
    return PickChips.own(choice.label, named, { removable: true });
  }

  /** `what` on a feature (`Face · Base`), with the feature's line; `what` alone where no feature holds it. */
  private static on(what: string, feature: SceneObjectRender | undefined, trim: ChipTrim): PickSlotChip {
    const loc = feature?.sourceLocation;
    if (!feature || !loc) {
      return { ...trim, label: what };
    }
    return PickChips.statement({
      label: `${what} · ${PickChips.nameOf(feature, feature.type ?? 'Feature')}`,
      filePath: loc.filePath,
      line: loc.line,
      column: loc.column,
    }, trim);
  }

  /**
   * The feature a shape is on: the row that draws it — shown, or hidden by
   * its consumer — and, for an entity of a sketch, the sketch.
   */
  private static featureOf(shapeId: string, sceneObjects: readonly SceneObjectRender[]): SceneObjectRender | undefined {
    const holder = sceneObjects.find(row => row.sceneShapes?.some(shape => shape.shapeId === shapeId)
      || row.hiddenShapes?.some(shape => shape.shapeId === shapeId));
    return holder && (SceneIndex.of(sceneObjects).enclosing(holder, 'sketch') ?? holder);
  }
}
