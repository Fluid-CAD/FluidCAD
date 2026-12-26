import { opaqueBounds, padRect } from '../../launcher/src/previews/thumbnail-bounds.ts';

/** As the desktop's launcher cuts its own (`launcher/src/previews/thumbnails.ts`). */
const MARGIN_PX = 16;
/** Sharp on a card, and small to keep. */
const LONGEST_PX = 640;
/** After a model came on screen: the next change is often a moment away. */
const QUIET_MS = 2_000;

/** Takes the picture of a project for the start page, when its model has been left alone for a moment. */
export class ThumbnailTaker {
  private capture: (() => Promise<Blob>) | null = null;
  private timer = 0;

  constructor(private readonly keep: (picture: Blob) => Promise<void>) {}

  /** The model on screen, of which `capture` takes a picture with nothing behind it. */
  shown(capture: () => Promise<Blob>): void {
    this.capture = capture;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.take(), QUIET_MS);
  }

  /** Takes the one that is due now, if any. */
  async take(): Promise<void> {
    window.clearTimeout(this.timer);
    const { capture } = this;
    this.capture = null;
    try {
      const picture = capture && await ThumbnailTaker.cut(await capture());
      if (picture) {
        await this.keep(picture);
      }
    } catch (error) {
      console.warn('FluidCAD: no picture was taken for the start page:', error);
    }
  }

  /** The picture cut to what is drawn in it, null when nothing is: a model that is still only a sketch. */
  private static async cut(picture: Blob): Promise<Blob | null> {
    const image = await createImageBitmap(picture);
    const { width, height } = image;
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const bounds = opaqueBounds(new Uint8Array(context.getImageData(0, 0, width, height).data.buffer), width, height);
    if (bounds === null) {
      return null;
    }
    const { x, y, width: w, height: h } = padRect(bounds, MARGIN_PX, width, height);
    const scale = Math.min(1, LONGEST_PX / Math.max(w, h));
    const cut = new OffscreenCanvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
    const cutContext = cut.getContext('2d');
    cutContext.imageSmoothingQuality = 'high';
    cutContext.drawImage(image, x, y, w, h, 0, 0, cut.width, cut.height);
    return cut.convertToBlob({ type: 'image/png' });
  }
}
