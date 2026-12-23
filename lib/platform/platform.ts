import type { Font, FontCollection } from "fontkit";
import type { ProjectFiles } from "./project-files.js";

/** The fonts a family name is looked for in: a machine's, or the ones a browser build ships. */
export interface FontSource {
  /** The path of every font file. */
  list(): Promise<string[]>;
  /** Opens a font file by a path {@link list} answered. Throws when it cannot be read. */
  open(path: string): Font | FontCollection;
}

/**
 * What the engine asks of the machine it runs on. There is one per process
 * (or browser worker), since a process serves one project: it is installed
 * once, before anything asks, and read through {@link platform}.
 */
export interface Platform {
  files: ProjectFiles;
  fonts: FontSource;
  /** The SHA-1 of the bytes, or of the text's UTF-8, in hexadecimal. */
  sha1(content: string | Uint8Array): string;
  /** The SHA-256 of the bytes, or of the text's UTF-8. */
  sha256(content: string | Uint8Array): Uint8Array;
  /** An environment variable; undefined where there is no environment. */
  env(name: string): string | undefined;
}

let installed: Platform | null = null;

/** Makes `next` the platform everything reads from now on. */
export function installPlatform(next: Platform): void {
  installed = next;
}

function current(): Platform {
  if (!installed) {
    throw new Error("No platform installed. Call installPlatform() before using the engine.");
  }
  return installed;
}

/** The installed platform. Each member is looked up as it is read, so a module may import this before one is installed. */
export const platform: Readonly<Platform> = {
  get files() {
    return current().files;
  },
  get fonts() {
    return current().fonts;
  },
  sha1: (content) => current().sha1(content),
  sha256: (content) => current().sha256(content),
  env: (name) => current().env(name),
};
