// In place of server/src/platform/default.ts.
import { browserServerPlatform } from '../../../../server/src/platform/browser.ts';
import { installServerPlatform } from '../../../../server/src/platform/server-platform.ts';

installServerPlatform(browserServerPlatform({
  engineVersion: '0.0.0',
  grammarLocation: '/server/vendor/tree-sitter-javascript.wasm',
  pageAssets: { 'bridge.js': '', 'workspace-client.js': '', 'workspace-kit.css': '' },
}));
