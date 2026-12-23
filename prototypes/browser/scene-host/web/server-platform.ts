import { browserServerPlatform } from '../../../../server/src/platform/browser.ts';
import { installServerPlatform } from '../../../../server/src/platform/server-platform.ts';

declare const ENGINE_VERSION: string;

installServerPlatform(browserServerPlatform({
  engineVersion: ENGINE_VERSION,
  grammarLocation: (() => { throw new Error('no grammars here'); }) as never,
  pageAssets: {} as never,
}));
