// Installs the server platform of the build it is in. A browser build puts a
// file of its own in this one's place, which installs `browserServerPlatform`
// with what the build ships; nothing else imports a platform.
import { nodeServerPlatform } from './node.ts';
import { installServerPlatform } from './server-platform.ts';

installServerPlatform(nodeServerPlatform);
