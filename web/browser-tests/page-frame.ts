import type { Frame } from 'playwright';
import { expect } from 'vitest';
import type { WebPage } from './web-page.ts';

/** The page in the frame of the app that shows one, once it has loaded. */
export async function framed({ page }: Pick<WebPage, 'page'>, title: string): Promise<Frame> {
  let found: Frame | null = null;
  await expect.poll(async () => {
    for (const frame of page.frames().slice(1)) {
      if (await frame.evaluate((wanted) => document.title === wanted && document.readyState === 'complete', title).catch(() => false)) {
        found = frame;
      }
    }
    return found !== null;
  }, { timeout: 20_000 }).toBe(true);
  return found!;
}

/** What a page's client is asked, in its frame. */
export const client = (frame: Frame, run: string) => frame.evaluate(`(async (workspace) => { ${run} })(window.fluidcad.workspace)`) as Promise<any>;
