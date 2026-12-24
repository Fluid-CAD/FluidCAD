/** The product page, which runs as it is imported: `ui/src/main.ts`, by an alias of the build's. */
declare module 'fluidcad-editor' {}

/** The engine's worker, by its path from the page, which the build fills in. */
interface ImportMetaEnv {
  readonly ENGINE_WORKER: string;
}

interface Window {
  /** A project for the page to open in place of a stored one: for the browser tests, and kept nowhere. */
  fluidcadProject?: { name: string; files: import('../worker/messages.ts').ProjectFiles };
}
