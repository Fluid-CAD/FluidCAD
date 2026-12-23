/**
 * What the server asks of the machine it runs on besides the engine's own
 * platform (`lib/platform`): the environment, the user's home directory and
 * preferences, and what the engine ships. Common code imports it from here
 * and nowhere else.
 */
import './default.ts';

export { installServerPlatform, serverPlatform } from './server-platform.ts';
export type { ModuleBundler, PageAsset, PreferenceStore, ProjectHost, ServerPlatform } from './server-platform.ts';
