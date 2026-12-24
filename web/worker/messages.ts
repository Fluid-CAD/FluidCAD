// What the page and the engine's worker say beside the engine's own port.
// Mirrored in ui/src/web/worker-messages.ts: the UI imports no engine code.

/** One file: text, or bytes, and the time it last changed where that is known. */
export type ProjectFile = { content: string | Uint8Array; mtimeMs?: number };

/** A project's files, by path from its root. */
export type ProjectContents = Record<string, ProjectFile>;

export type PageToWorker =
  /** The first message, and sent once: the engine works on `project` from then on, answers at `port`, and asks for what is on the hub at the hub's. */
  | { type: 'start'; project: { name: string; files: ProjectContents }; port: MessagePort; hub: { origin: string; port: MessagePort } }
  /** The worker is about to be ended. */
  | { type: 'end' };

export type WorkerToPage =
  /** Whoever asks for the web lock `lock` has it once this worker is gone, however it went. */
  | { type: 'alive'; lock: string }
  /** The engine answers at its port. It says there itself when it can render, or why it can't. */
  | { type: 'answering' }
  /** There will be no engine to say anything. */
  | { type: 'failed'; error: string }
  /** Files changed since the last of these, null for one that is gone. */
  | { type: 'files'; changed: Record<string, ProjectFile | null> }
  /** The page asked the engine to be started again. */
  | { type: 'restart' }
  /** Nothing is left running: the worker can be ended. */
  | { type: 'ended' };
