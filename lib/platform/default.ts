// Installs the platform of the build it is in. A browser build puts
// `browser.ts` in this file's place; nothing else imports a platform.
import { installPlatform } from "./platform.js";
import { nodePlatform } from "./node.js";

installPlatform(nodePlatform);
