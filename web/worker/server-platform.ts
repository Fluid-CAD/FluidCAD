// In place of server/src/platform/default.ts, and it gives the engine's own
// platform the fonts of the site.
import { browserPlatform } from '../../lib/dist/platform/browser.js';
import { installPlatform } from '../../lib/dist/platform/index.js';
import { EngineHealth } from '../../server/src/engine-health.ts';
import { browserServerPlatform } from '../../server/src/platform/browser.ts';
import { installServerPlatform } from '../../server/src/platform/server-platform.ts';
import { BundledFonts } from './bundled-fonts.ts';
import { Restart } from './restart.ts';
import { Site } from './site.ts';

installPlatform({ ...browserPlatform, fonts: new BundledFonts(Site.fonts) });

installServerPlatform({
  ...browserServerPlatform({
    engineVersion: Site.engineVersion,
    grammarLocation: Site.grammar,
    // For pages the engine serves, and it serves none here (`pages: false`).
    pageAssets: { 'bridge.js': '', 'workspace-client.js': '', 'workspace-kit.css': '' },
  }),
  env: (name) => (name === EngineHealth.RESTART_EXIT_CODE_ENV ? String(Restart.EXIT_CODE) : undefined),
});
