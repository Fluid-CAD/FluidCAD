import zlib from 'node:zlib';

/** A decoded picture: `channels` bytes a pixel, rows top to bottom. */
export interface Picture {
  width: number;
  height: number;
  channels: 3 | 4;
  pixels: Uint8Array;
}

/** A box on the page in CSS pixels; `right` and `bottom` are the last pixels inside. */
export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  /** How many pixels inside were the model's. */
  count: number;
}

/**
 * Decodes a PNG as a browser's screenshot writes it: 8 bits a channel, RGB
 * or RGBA, not interlaced. Enough for reading where the model is, with no
 * image library to install.
 */
export function decodePng(file: Buffer): Picture {
  const width = file.readUInt32BE(16);
  const height = file.readUInt32BE(20);
  const depth = file[24];
  const colorType = file[25];
  const interlaced = file[28];
  if (depth !== 8 || (colorType !== 2 && colorType !== 6) || interlaced !== 0) {
    throw new Error(`A PNG this reader does not handle: depth ${depth}, colour type ${colorType}, interlace ${interlaced}.`);
  }
  const channels = colorType === 6 ? 4 : 3;

  const data: Buffer[] = [];
  for (let at = 8; at < file.length;) {
    const length = file.readUInt32BE(at);
    if (file.toString('latin1', at + 4, at + 8) === 'IDAT') {
      data.push(file.subarray(at + 8, at + 8 + length));
    }
    at += 12 + length;
  }
  const packed = zlib.inflateSync(Buffer.concat(data));

  // Each row is a filter byte, then the row predicted from its left and upper neighbours.
  const stride = width * channels;
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = packed[y * (stride + 1)];
    const from = y * (stride + 1) + 1;
    const to = y * stride;
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? pixels[to + i - channels] : 0;
      const up = y > 0 ? pixels[to + i - stride] : 0;
      const upLeft = y > 0 && i >= channels ? pixels[to + i - stride - channels] : 0;
      let predicted = 0;
      if (filter === 1) {
        predicted = left;
      } else if (filter === 2) {
        predicted = up;
      } else if (filter === 3) {
        predicted = (left + up) >> 1;
      } else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      pixels[to + i] = (packed[from + i] + predicted) & 0xff;
    }
  }
  return { width, height, channels, pixels };
}

/**
 * The part of the page the model is looked for in, at the tablet size: the
 * 3D view clear of the bars, the History panel on the left and the view
 * controls on the right.
 */
const MODEL_REGION = { left: 300, top: 110, right: 1090, bottom: 765 };

/**
 * The box around the model in a screenshot of the workspace taken at CSS
 * scale, or null when none of it shows.
 *
 * A pixel is the model's when it has the light blue-grey of a lit face in
 * the dark theme, which nothing else in the 3D view has: the background is
 * near black, the grid dark grey, the axes saturated. A restyle of the
 * faces or a light theme needs this rule revisited.
 */
export function modelBoundsIn(screenshot: Buffer, region = MODEL_REGION): Bounds | null {
  return boundsOf(screenshot, region, (r, g, b) => r > 105 && g > 110 && b > 115 && Math.abs(r - g) < 30 && b >= r);
}

/**
 * The box around the label of the picked dimension, which is the one thing
 * drawn in the highlight's amber: the letters are pictures on the canvas, and
 * no DOM reading says where they are.
 *
 * @param region The scene's box, in CSS pixels.
 * @param except Boxes of the page over it, some of which hold an amber dot of their own.
 */
export function pickedLabelIn(screenshot: Buffer, region: Region, except: readonly Region[]): Bounds | null {
  return boundsOf(screenshot, region, (r, g, b, x, y) => r > 120 && r - b > 70 && g - b > 25 && r > g + 20
    && !except.some((box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom));
}

type Region = Pick<Bounds, 'left' | 'top' | 'right' | 'bottom'>;

/** The box around the pixels of a region that `is` picks. */
function boundsOf(screenshot: Buffer, region: Region, is: (r: number, g: number, b: number, x: number, y: number) => boolean): Bounds | null {
  const { width, height, channels, pixels } = decodePng(screenshot);
  let left = Infinity;
  let top = Infinity;
  let right = -1;
  let bottom = -1;
  let count = 0;
  for (let y = region.top; y < Math.min(region.bottom, height); y++) {
    for (let x = region.left; x < Math.min(region.right, width); x++) {
      const at = (y * width + x) * channels;
      if (is(pixels[at], pixels[at + 1], pixels[at + 2], x, y)) {
        count++;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  if (count === 0) {
    return null;
  }
  return { left, top, right, bottom, width: right - left, height: bottom - top, count };
}

/**
 * How many pixels of a box differ between two screenshots of the same size.
 * For what only the 3D view shows and no DOM reading can tell: a rubber
 * band between two points, a face lighting up under a hovering pointer.
 *
 * @param box In CSS pixels, both screenshots taken at CSS scale.
 * @param tolerance How far a channel may move before the pixel counts; above the noise of antialiasing.
 */
export function changedPixels(before: Buffer, after: Buffer, box: Pick<Bounds, 'left' | 'top' | 'right' | 'bottom'>, tolerance = 24): number {
  const a = decodePng(before);
  const b = decodePng(after);
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`The two pictures differ in size: ${a.width}x${a.height} and ${b.width}x${b.height}.`);
  }
  let changed = 0;
  for (let y = box.top; y <= Math.min(box.bottom, a.height - 1); y++) {
    for (let x = box.left; x <= Math.min(box.right, a.width - 1); x++) {
      const i = (y * a.width + x) * a.channels;
      const j = (y * b.width + x) * b.channels;
      if (Math.abs(a.pixels[i] - b.pixels[j]) > tolerance
        || Math.abs(a.pixels[i + 1] - b.pixels[j + 1]) > tolerance
        || Math.abs(a.pixels[i + 2] - b.pixels[j + 2]) > tolerance) {
        changed++;
      }
    }
  }
  return changed;
}
