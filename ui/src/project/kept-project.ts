import type { DeliveryResult, DesktopFileFilter } from '../desktop';

/**
 * Where a page with no server behind it keeps its project, and what the user
 * is told of that. The desktop has none: its engine writes to the disk, and
 * the page needs to know nothing about it.
 */
export interface KeptProject {
  /** What the user calls it. */
  readonly name: string;
  readonly state: KeepingState;
  /** Calls `listener` whenever {@link state} changed. */
  onChange(listener: () => void): void;
  /** Calls `listener` with what the user is to be told once, what there was to tell before included. */
  onTell(listener: (message: string) => void): void;
  /**
   * Tries again to store what is not. To be called on a click: where the
   * browser wants the user's permission first, it asks for it then.
   */
  retry(): Promise<void>;
  /** Settles the conflict over an {@link UnsavedFile}. */
  settle(path: string, keep: 'ours' | 'theirs'): Promise<void>;
  /** Hands the user the project as one file. */
  download(): Promise<void>;
  /** The user does not want to be reminded for now. */
  snooze(): void;
  /** Goes to the start page. */
  leave(): Promise<void>;
  /** Hands the user a file made of the project: where they say, if the browser can ask. */
  deliver(file: Blob, name: string, filters: DesktopFileFilter[]): Promise<DeliveryResult>;
  /** A model with a solid in it is on screen, of which `capture` takes a picture with nothing behind it. */
  shown(capture: () => Promise<Blob>): void;
  readonly drafts: DraftKeeper;
}

export interface KeepingState {
  /** Where the project is kept; `memory` is nowhere. */
  place: { kind: 'browser' } | { kind: 'folder'; name: string } | { kind: 'memory' };
  status: 'saved' | 'saving' | 'failed';
  /** How many changes are still to be stored. */
  waiting: number;
  unsaved: UnsavedFile[];
  /** Why nothing can be stored until {@link KeptProject.retry}, or null. */
  blocked: { why: string; action: string } | null;
  /** Of a project kept in the browser: the file the user has of it. */
  copy: { downloadedAt: string | null; hasUndownloadedWork: boolean } | null;
  /** There is work no downloaded file has, for so long that the user should hear of it. */
  isReminderDue: boolean;
}

export interface UnsavedFile {
  /** Relative to the project. */
  path: string;
  /** For the user, a sentence. */
  why: string;
  /** Another program changed it. Null for a side that deleted it. */
  conflict: { ours: Uint8Array | null; theirs: Uint8Array | null } | null;
}

/** Text typed into a file and not saved. */
export interface Draft {
  /** Relative to the project. */
  path: string;
  text: string;
  /** What the file held when the typing began. */
  base: string;
}

/** Keeps what is typed and not saved where a tab that ends leaves it. */
export interface DraftKeeper {
  /** What there is from before. */
  all(): Promise<Draft[]>;
  keep(draft: Draft): Promise<void>;
  drop(path: string): Promise<void>;
  /** Whether the file is stored, and holds `text`. */
  isStored(path: string, text: string): boolean;
  /** Calls `listener` whenever everything saved so far is stored. */
  onStored(listener: () => void): void;
  /** What `flush` returns is waited for, as long as it can be, before the page goes away; `isBehind` says there is something. */
  beforeLeaving(keeper: { isBehind(): boolean; flush(): Promise<void> }): void;
}

/** What the page around a {@link KeptProject} has that the desktop's own menu offers there. */
export interface KeptPage {
  /** Ends the engine, however it is, and starts another over the project as it is. */
  restartEngine(): Promise<void>;
  /** The address of the page that says what becomes of the user's data. */
  readonly privacy: string;
  /** Null where the app counts nothing of its use. */
  readonly usage: UsageSharing | null;
}

/** Whether the app may count what it is used for. */
export interface UsageSharing {
  readonly shares: boolean;
  share(isShared: boolean): void;
}

let kept: KeptProject | null = null;
let page: KeptPage | null = null;

/** Called once, before the page is loaded. */
export function setKeptProject(project: KeptProject, around: KeptPage): void {
  kept = project;
  page = around;
}

/** Null on the desktop, and wherever else a server has the project. */
export function keptProject(): KeptProject | null {
  return kept;
}

/** Null where {@link keptProject} is. */
export function keptPage(): KeptPage | null {
  return page;
}
