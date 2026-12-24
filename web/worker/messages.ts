import type { FileChange } from '../../lib/dist/platform/memory-files.js';
import type { ProjectFileEvent } from '../../server/src/files/project-watcher.ts';

// What the page and the engine's worker say beside the engine's own port.

/** One file: text, or bytes, and the time it last changed where that is known. */
export type ProjectFile = { content: string | Uint8Array; mtimeMs?: number };

/** A project's files, by path from its root. */
export type ProjectFiles = Record<string, ProjectFile>;

/** A whole project, as an engine begins with it. */
export interface ProjectCopy {
  /** Its path in the engine's files. */
  root: string;
  files: ProjectFiles;
  /** Its folders, of which only the empty ones are needed. */
  directories: string[];
}

/** What another program made of one path: a file, a folder, or null for nothing. */
export interface Adopted {
  path: string;
  now: ProjectFile | 'directory' | null;
}

/**
 * The page has the project's files, and stores them; the engine works on a
 * copy. Each tells the other at once of what changes, and goes on. So two
 * changes of one file can cross on their way: a message about files carries
 * how many of the other side's were heard by then, by which the receiver
 * knows.
 */
export type PageToWorker =
  /**
   * The first message, and sent once: the engine works on `project` from then on, answers at `port`, and asks for what is
   * on the hub at the hub's. With `isHeld` it renders nothing until it is told to, or the project changes (`render-hold.ts`).
   */
  | { type: 'start'; project: ProjectCopy; port: MessagePort; hub: { origin: string; port: MessagePort }; isHeld: boolean }
  /** An engine that is held may render now. */
  | { type: 'resume' }
  /** Answered by `pong`, once whatever the engine is in the middle of is over. */
  | { type: 'ping' }
  /** Another program changed the project where it is kept. */
  | { type: 'adopted'; adopted: Adopted; heard: number }
  /** The same as the desktop's watcher tells it, after the `adopted` it is about. */
  | { type: 'file-event'; event: ProjectFileEvent }
  /** Asks for what is at `path`, all of it, as `changes`. */
  | { type: 'tell'; path: string }
  /** To `is-stored`: why it is not, for the user, or null when it is. */
  | { type: 'stored'; id: number; why: string | null }
  /** The worker is about to be ended. */
  | { type: 'end' };

export type WorkerToPage =
  /** Whoever asks for the web lock `lock` has it once this worker is gone, however it went. */
  | { type: 'alive'; lock: string }
  /** The engine answers at its port. It says there itself when it can render, or why it can't. */
  | { type: 'answering' }
  /** `isBusy`: something is being rendered, or waits for that. */
  | { type: 'pong'; isBusy: boolean }
  /** An engine that was held renders from now on. */
  | { type: 'resumed' }
  /** The engine has its kernel, and can render. */
  | { type: 'loaded' }
  /** There will be no engine to say anything. */
  | { type: 'failed'; error: string }
  /** The engine changed the project, in this order. Sent as it does, also in the middle of a render. */
  | { type: 'changes'; changes: FileChange[]; heard: number }
  /** Asks for a `stored` once what the engine last did at `path` is stored, or cannot be. */
  | { type: 'is-stored'; id: number; path: string }
  /** The page asked the engine to be started again. */
  | { type: 'restart' }
  /** Nothing is left running: the worker can be ended. */
  | { type: 'ended' };
