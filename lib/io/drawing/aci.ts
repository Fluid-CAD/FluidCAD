/**
 * The AutoCAD Color Index: the 255 colours a DXF layer is given by number
 * (group 62), as their RGB. 1–9 are the named ones; 10–249 run through 24
 * hues 15° apart, each at five brightnesses, full and half saturated; 250–255
 * are greys. Index 7 is the drawing colour: white on a dark screen, black on
 * paper.
 */
export class Aci {
  /** The named colours, 1–9, as the colour pickers of drawing programs list them. */
  static readonly NAMES: Readonly<Record<number, string>> = {
    1: 'Red', 2: 'Yellow', 3: 'Green', 4: 'Cyan', 5: 'Blue', 6: 'Magenta', 7: 'White / black', 8: 'Grey', 9: 'Light grey',
  };

  private static readonly NAMED: Readonly<Record<number, [number, number, number]>> = {
    1: [255, 0, 0], 2: [255, 255, 0], 3: [0, 255, 0], 4: [0, 255, 255], 5: [0, 0, 255], 6: [255, 0, 255],
    7: [255, 255, 255], 8: [128, 128, 128], 9: [192, 192, 192],
  };

  private static readonly GREYS: readonly number[] = [51, 80, 105, 130, 190, 255];

  /** The brightness of each of the five rows of a hue, as a fraction of 255. */
  private static readonly VALUES: readonly number[] = [1, 0.8, 0.6, 0.5, 0.3];

  /** Whether `index` is a colour a layer can have: a whole number from 1 to 255. */
  static isIndex(index: unknown): index is number {
    return typeof index === 'number' && Number.isInteger(index) && index >= 1 && index <= 255;
  }

  /** The colour as `[r, g, b]`, 0–255; index 7 is white, as on a dark screen. */
  static rgb(index: number): [number, number, number] {
    if (!Aci.isIndex(index)) {
      throw new Error(`An AutoCAD colour index is a whole number from 1 to 255; got ${index}.`);
    }
    const named = Aci.NAMED[index];
    if (named) {
      return [...named];
    }
    if (index >= 250) {
      const grey = Aci.GREYS[index - 250];
      return [grey, grey, grey];
    }
    const offset = index - 10;
    const hue = Math.floor(offset / 10) * 15;
    const row = offset % 10;
    const value = Aci.VALUES[Math.floor(row / 2)];
    const saturation = row % 2 === 0 ? 1 : 0.5;
    return Aci.fromHsv(hue, saturation, value);
  }

  /** The colour as `#rrggbb` on a white page: index 7 is black there. */
  static paper(index: number): string {
    return index === 7 ? '#000000' : Aci.hex(Aci.rgb(index));
  }

  /** The colour as `#rrggbb` on a dark screen: index 7 is white there. */
  static screen(index: number): string {
    return Aci.hex(Aci.rgb(index));
  }

  private static hex(rgb: [number, number, number]): string {
    return `#${rgb.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
  }

  /** HSV → RGB with every channel rounded down, which is how the index's own table reads. */
  private static fromHsv(hue: number, saturation: number, value: number): [number, number, number] {
    const sector = Math.floor(hue / 60) % 6;
    const f = hue / 60 - Math.floor(hue / 60);
    const v = 255 * value;
    const p = v * (1 - saturation);
    const q = v * (1 - saturation * f);
    const t = v * (1 - saturation * (1 - f));
    const [r, g, b] = [
      [v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q],
    ][sector];
    return [Math.floor(r + 1e-9), Math.floor(g + 1e-9), Math.floor(b + 1e-9)];
  }
}
