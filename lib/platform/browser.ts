import { MemoryFiles } from "./memory-files.js";
import { installPlatform, type Platform } from "./platform.js";
import { sha1, sha256 } from "./hashing.js";

/** The project a browser build works on, empty until its host loads one. */
export const browserFiles = new MemoryFiles();

// No fonts: a browser lists none, and a host that ships some installs this
// platform with them in it.
export const browserPlatform: Platform = {
  files: browserFiles,
  fonts: {
    origin: "bundled",
    list: async () => [],
    open: (path) => {
      throw new Error(`No font file ${path} in this build.`);
    },
  },
  sha1,
  sha256,
  env: () => undefined,
};

installPlatform(browserPlatform);
