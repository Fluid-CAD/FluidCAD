// In place of server/src/platform/default.ts, for the part of the server that
// runs in the page: the store, which only asks whether there is an environment
// or a home directory. What the engine has besides is the worker's to say.
import { browserServerPlatform } from '../../server/src/platform/browser.ts';
import { installServerPlatform } from '../../server/src/platform/server-platform.ts';

installServerPlatform(browserServerPlatform({
  engineVersion: '0.0.0',
  grammarLocation: '',
  pageAssets: { 'bridge.js': '', 'workspace-client.js': '', 'workspace-kit.css': '' },
}));
