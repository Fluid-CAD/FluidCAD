import type { Shape } from "../../common/shape.js";
import { massGrams, materialDensityGcm3 } from "../../common/materials.js";
import type { DensityUnit } from "../../common/materials.js";
import { ShapeProps } from "../../oc/props.js";
import type { Part } from "../part.js";

/** What a mass takes of a material: its density, in the unit it is given in. */
export type MassMaterial = { density: number; densityUnit: DensityUnit };

/**
 * The mass a title block states for a part: the volume of its solids times
 * its material's density, as text with its unit.
 *
 * The volume is the one the Shape Properties panel sums
 * (`ShapeProps.getProperties` of each solid) and the grams come from the
 * same formula as a part's properties (`massGrams`), so the cell agrees
 * with both. A solid is measured once: a drawing renders again on every
 * view move while its part's solids stay the same objects, and their
 * volumes are kept with them.
 */
export class TitleBlockMass {
  /** Each measured solid's volume, in its part's unit cubed; let go with the solid. */
  private static readonly volumes = new WeakMap<Shape, number>();
  /** How many solids were measured since the engine started: what a test reads to see nothing was measured twice. */
  static measured = 0;

  /**
   * The mass of `part` made of `material`, or undefined for a part with no
   * solid or a density that is no positive number: the cell stays empty.
   * The part's volume is in the unit it was built in (`getTargetUnit`), an
   * inch part's in cubic inches.
   */
  static of(part: Part, material: MassMaterial): string | undefined {
    const density = materialDensityGcm3({ ...material, id: '', name: '', source: 'project' });
    if (!Number.isFinite(density) || density <= 0) {
      return undefined;
    }
    const solids = part.getShapes(undefined, 'solid').filter((shape) => shape.isSolid());
    if (solids.length === 0) {
      return undefined;
    }
    let volume = 0;
    for (const solid of solids) {
      volume += TitleBlockMass.volumeOf(solid);
    }
    return TitleBlockMass.text(massGrams(volume, part.getTargetUnit(), density));
  }

  private static volumeOf(solid: Shape): number {
    let volume = TitleBlockMass.volumes.get(solid);
    if (volume === undefined) {
      volume = ShapeProps.getProperties(solid.getShape()).volumeMm3;
      TitleBlockMass.volumes.set(solid, volume);
      TitleBlockMass.measured++;
    }
    return volume;
  }

  /**
   * `grams` to three significant figures, in the unit that keeps the number
   * between 1 and 1000: "412 g", "1.24 kg", "0.86 g", "12.5 t". A whole
   * number carries no decimals ("2 kg"), and nothing is written in exponent
   * form.
   */
  static text(grams: number): string | undefined {
    if (!Number.isFinite(grams) || grams < 0) {
      return undefined;
    }
    const [value, unit] = grams >= 1e6 ? [grams / 1e6, 't'] : grams >= 1000 ? [grams / 1000, 'kg'] : [grams, 'g'];
    return `${TitleBlockMass.threeFigures(value)} ${unit}`;
  }

  private static threeFigures(value: number): string {
    if (value === 0) {
      return '0';
    }
    const digits = Math.max(0, 2 - Math.floor(Math.log10(value)));
    return String(Number(value.toFixed(Math.min(digits, 6))));
  }
}
