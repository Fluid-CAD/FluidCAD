import { BuildError } from "../../common/build-error.js";
import { SceneObject } from "../../common/scene-object.js";
import { convertLength } from "../../units/units.js";
import type { ISheetMetalRules } from "../../core/interfaces.js";

/** The shape of the cut at the end of one bend. */
export type BendReliefType = 'rectangle' | 'obround' | 'tear';

/** The shape of the cut where two or more bends meet. */
export type CornerReliefType = 'square' | 'round' | 'closed';

/** The two sizes of a bend relief; one left out keeps its default. */
export type ReliefSize = { depth?: number; width?: number };

/** A part's rules with every default applied, lengths in the statement's unit. */
export type ResolvedRules = {
  thickness: number;
  /** The inside bend radius. */
  radius: number;
  kFactor: number;
  relief: BendReliefType;
  /** How far a bend relief runs past the bend. */
  reliefDepth: number;
  reliefWidth: number;
  cornerRelief: CornerReliefType;
  /** The gap kept at mitres and rips, so two walls never touch. */
  gap: number;
};

/**
 * `sheetMetal(thickness)`: the rules the sheet metal tools of a part share.
 * The statement builds nothing; its build checks the values and keeps the
 * resolved record, which the tools after it read.
 */
export class SheetMetalRules extends SceneObject implements ISheetMetalRules {
  static readonly BEND_RELIEFS: readonly BendReliefType[] = ['rectangle', 'obround', 'tear'];
  static readonly CORNER_RELIEFS: readonly CornerReliefType[] = ['square', 'round', 'closed'];
  static readonly DEFAULT_K_FACTOR = 0.45;
  static readonly DEFAULT_GAP_MM = 0.1;

  private static readonly RESOLVED_KEY = 'resolved-rules';

  private _radius?: number;
  private _kFactor?: number;
  private _relief?: BendReliefType;
  private _reliefDepth?: number;
  private _reliefWidth?: number;
  private _cornerRelief?: CornerReliefType;
  private _gap?: number;

  constructor(private readonly thickness: number) {
    super();
  }

  radius(radius: number): this {
    this._radius = radius;
    return this;
  }

  kFactor(kFactor: number): this {
    this._kFactor = kFactor;
    return this;
  }

  relief(type: BendReliefType): this {
    this._relief = type;
    return this;
  }

  reliefSize(size: ReliefSize): this {
    if (size === null || typeof size !== 'object') {
      throw new Error("sheetMetal().reliefSize() takes an object with the depth, the width or both, e.g. reliefSize({ depth: 0.5, width: 1.5 }).");
    }
    this._reliefDepth = size.depth;
    this._reliefWidth = size.width;
    return this;
  }

  cornerRelief(type: CornerReliefType): this {
    this._cornerRelief = type;
    return this;
  }

  gap(gap: number): this {
    this._gap = gap;
    return this;
  }

  /** A reference row: it draws nothing and nothing consumes it, so it is never dimmed. */
  override isAlwaysVisible(): boolean {
    return true;
  }

  build(): void {
    this.setState(SheetMetalRules.RESOLVED_KEY, Object.freeze(this.resolve()));
  }

  /** The rules as the last build resolved them; null while the statement has not built or was refused. */
  getResolved(): ResolvedRules | null {
    return this.getState(SheetMetalRules.RESOLVED_KEY) ?? null;
  }

  /** The stated values checked, with the defaults that follow from them. */
  private resolve(): ResolvedRules {
    const thickness = SheetMetalRules.positive(this.thickness, 'thickness', 'sheetMetal(2)');
    const radius = this._radius === undefined
      ? thickness
      : SheetMetalRules.positive(this._radius, 'bend radius', '.radius(2)');
    const kFactor = this._kFactor ?? SheetMetalRules.DEFAULT_K_FACTOR;
    if (!Number.isFinite(kFactor) || kFactor < 0 || kFactor > 1) {
      throw new BuildError(
        `sheetMetal: the K-factor must be between 0 and 1; got ${kFactor}.`,
        "0 puts the layer that keeps its length on the inside face of a bend, 1 on the outside face; most sheet is near 0.45.",
      );
    }
    const relief = SheetMetalRules.oneOf(this._relief ?? 'rectangle', SheetMetalRules.BEND_RELIEFS, 'bend relief');
    const reliefDepth = this._reliefDepth ?? radius / 2;
    if (!Number.isFinite(reliefDepth) || reliefDepth < 0) {
      throw new BuildError(
        `sheetMetal: the relief depth must be 0 or more; got ${reliefDepth}.`,
        "It is how far the relief runs past the bend, e.g. `.reliefSize({ depth: 0.5 })`.",
      );
    }
    const reliefWidth = this._reliefWidth === undefined
      ? thickness
      : SheetMetalRules.positive(this._reliefWidth, 'relief width', '.reliefSize({ width: 1.5 })');
    const cornerRelief = SheetMetalRules.oneOf(this._cornerRelief ?? 'square', SheetMetalRules.CORNER_RELIEFS, 'corner relief');
    const gap = this._gap === undefined
      ? convertLength(SheetMetalRules.DEFAULT_GAP_MM, 'mm', this.getAuthoredUnit())
      : SheetMetalRules.positive(this._gap, 'minimal gap', '.gap(0.1)');
    return { thickness, radius, kFactor, relief, reliefDepth, reliefWidth, cornerRelief, gap };
  }

  private static positive(value: number, label: string, example: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new BuildError(
        `sheetMetal: the ${label} must be greater than 0; got ${value}.`,
        `Give a positive length, e.g. \`${example}\`.`,
      );
    }
    return value;
  }

  private static oneOf<T extends string>(value: T, allowed: readonly T[], label: string): T {
    if (!allowed.includes(value)) {
      throw new BuildError(
        `sheetMetal: "${value}" is not a ${label}.`,
        `Use one of ${allowed.map(name => `"${name}"`).join(', ')}.`,
      );
    }
    return value;
  }

  override createCopy(): SceneObject {
    const copy = new SheetMetalRules(this.thickness);
    copy._radius = this._radius;
    copy._kFactor = this._kFactor;
    copy._relief = this._relief;
    copy._reliefDepth = this._reliefDepth;
    copy._reliefWidth = this._reliefWidth;
    copy._cornerRelief = this._cornerRelief;
    copy._gap = this._gap;
    return copy;
  }

  override compareTo(other: SceneObject): boolean {
    if (!(other instanceof SheetMetalRules) || !super.compareTo(other)) {
      return false;
    }
    return this.thickness === other.thickness
      && this._radius === other._radius
      && this._kFactor === other._kFactor
      && this._relief === other._relief
      && this._reliefDepth === other._reliefDepth
      && this._reliefWidth === other._reliefWidth
      && this._cornerRelief === other._cornerRelief
      && this._gap === other._gap
      // The default gap is a length in millimetres: the same statement under another unit resolves another value.
      && this.getAuthoredUnit() === other.getAuthoredUnit();
  }

  getType(): string {
    return 'sheet-metal-rules';
  }

  override getDisplayType(): string {
    return 'Rules';
  }

  /** The values as stated; one the statement leaves to its default is absent. */
  serialize() {
    return {
      thickness: this.thickness,
      radius: this._radius,
      kFactor: this._kFactor,
      relief: this._relief,
      reliefDepth: this._reliefDepth,
      reliefWidth: this._reliefWidth,
      cornerRelief: this._cornerRelief,
      gap: this._gap,
    };
  }
}
