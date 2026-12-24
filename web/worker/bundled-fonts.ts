import { create, type Font, type FontCollection } from 'fontkit';
import { FontFetchError, type FontFaceInfo, type FontSource } from '../../lib/dist/platform/index.js';
import { Site } from './site.ts';

/**
 * The fonts the site ships, for a project that carries none: each file is
 * fetched when a text is first set in it, and the build says what is in them.
 */
export class BundledFonts implements FontSource {
  readonly origin = 'bundled';

  constructor(private readonly files: Readonly<Record<string, readonly FontFaceInfo[]>>) {}

  async list(): Promise<string[]> {
    return Object.keys(this.files);
  }

  describe(path: string): readonly FontFaceInfo[] {
    return this.files[path];
  }

  open(path: string): Font | FontCollection {
    // fontkit's types say Buffer, and it parses any bytes.
    return create(BundledFonts.fetch(path) as Buffer);
  }

  /** A text is built in one go, so its font has to come while it waits: a worker may ask for a file so, where a page may not. */
  private static fetch(path: string): Uint8Array {
    const request = new XMLHttpRequest();
    request.open('GET', Site.at(path), false);
    request.responseType = 'arraybuffer';
    try {
      request.send();
    } catch {
      throw new FontFetchError(BundledFonts.failure(path, 'its server could not be reached'));
    }
    if (request.status !== 200) {
      throw new FontFetchError(BundledFonts.failure(path, `the server answered ${request.status}`));
    }
    return new Uint8Array(request.response as ArrayBuffer);
  }

  private static failure(path: string, why: string): string {
    return `The font file ${path.split('/').at(-1)} could not be loaded: ${why}. Change the model or reload the page to try again.`;
  }
}
