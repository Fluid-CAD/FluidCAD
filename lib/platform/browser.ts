import { MemoryFiles } from "./memory-files.js";
import { installPlatform } from "./platform.js";
import { sha1, sha256 } from "./hashing.js";

/** The project a browser build works on, empty until its host loads one. */
export const browserFiles = new MemoryFiles();

// No fonts: a browser lists none, and a host that ships some installs a
// platform of its own with them.
installPlatform({
  files: browserFiles,
  fonts: {
    list: async () => [],
    open: (path) => {
      throw new Error(`No font file ${path} in this build.`);
    },
  },
  sha1,
  sha256,
  env: () => undefined,
});
