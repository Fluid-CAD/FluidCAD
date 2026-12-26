/**
 * The desktop shell bridge, from the page's side.
 *
 * The same `ui/dist` runs in two places: a browser tab from `npx fluidcad
 * serve`, and the Electron shell. Only the latter exposes
 * `window.fluidcadDesktop`, so every function here degrades to the browser
 * behaviour when it isn't there — that is the contract, not a fallback.
 *
 * What the shell adds is native gestures the page cannot perform for itself:
 * a real Save dialog (instead of a silent download into ~/Downloads), a file
 * picker outside the project, and the application menu.
 */

import { keptProject } from '../project/kept-project';

export type DesktopFileFilter = { name: string; extensions: string[] };

type DesktopApi = {
  isDesktop: true;
  platform: string;
  showOpenDialog(request: {
    title?: string;
    defaultPath?: string;
    filters?: DesktopFileFilter[];
    properties?: string[];
  }): Promise<string[] | null>;
  showSaveDialog(request: {
    title?: string;
    defaultPath?: string;
    filters?: DesktopFileFilter[];
  }): Promise<string | null>;
  writeFile(filePath: string, base64: string): Promise<{ ok: boolean; error?: string }>;
  readFile(filePath: string): Promise<{ ok: boolean; base64?: string; error?: string }>;
  showItemInFolder(filePath: string): void;
  setTitle(title: string): void;
  onMenuCommand(handler: (command: string, payload?: unknown) => void): void;
  restartEngine(): Promise<void>;
  /** A PNG of the whole page as the window shows it. Absent in a shell older than the page. */
  captureWindow?(): Promise<{ ok: boolean; base64?: string; error?: string }>;
  /**
   * Print a print view of this page's engine (`/api/print-view/<id>`, as an
   * absolute URL) natively, from a hidden window: the system print dialog,
   * or with `pdf` a PDF saved where the user picks. Answers when the dialog
   * closes. Absent in a shell older than the page, which prints from a
   * hidden frame instead.
   */
  printHtml?(url: string, options?: { pdf?: boolean }): Promise<DesktopPrintResult>;
};

/** What printing a print view natively came to ({@link DesktopApi.printHtml}); the shell's `PrintHtmlResult`. */
export type DesktopPrintResult =
  | { result: 'printed' | 'cancelled' }
  | { result: 'saved'; path: string }
  | { result: 'failed'; error: string };

declare global {
  interface Window {
    fluidcadDesktop?: DesktopApi;
  }
}

export function desktop(): DesktopApi | null {
  return typeof window !== 'undefined' && window.fluidcadDesktop?.isDesktop
    ? window.fluidcadDesktop
    : null;
}

export function isDesktop(): boolean {
  return desktop() !== null;
}

async function toBase64(blob: Blob): Promise<string> {
  const buffer = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const CHUNK = 0x8000; // Chunked: String.fromCharCode(...huge) blows the stack.
  for (let i = 0; i < buffer.length; i += CHUNK) {
    binary += String.fromCharCode(...buffer.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** Whether the shell can take a picture of the whole window ({@link captureDesktopWindow}). */
export function canCaptureDesktopWindow(): boolean {
  return typeof desktop()?.captureWindow === 'function';
}

/**
 * A PNG of the whole page as the desktop window shows it: toolbars, panels
 * and scene. Null in a browser, in a shell that predates the capture, or
 * when the capture fails; the caller then pictures the scene alone.
 */
export async function captureDesktopWindow(): Promise<Blob | null> {
  const api = desktop();
  if (!api?.captureWindow) {
    return null;
  }
  try {
    const result = await api.captureWindow();
    if (!result.ok || !result.base64) {
      return null;
    }
    const binary = atob(result.base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: 'image/png' });
  } catch {
    return null;
  }
}

export type DeliveryResult = 'saved' | 'cancelled' | 'downloaded' | 'failed';

/**
 * Hand a produced file to the user: a native Save dialog on the desktop, and
 * an ordinary browser download everywhere else. A page with no server behind
 * it asks where the file goes when the browser can (`KeptProject.deliver`).
 */
export async function deliverFile(
  blob: Blob,
  defaultName: string,
  filters: DesktopFileFilter[] = [],
): Promise<DeliveryResult> {
  const kept = keptProject();
  if (kept) {
    return kept.deliver(blob, defaultName, filters);
  }
  const api = desktop();
  if (!api) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = defaultName;
    anchor.click();
    URL.revokeObjectURL(url);
    return 'downloaded';
  }

  const filePath = await api.showSaveDialog({ defaultPath: defaultName, filters });
  if (!filePath) {
    return 'cancelled';
  }
  const result = await api.writeFile(filePath, await toBase64(blob));
  if (!result.ok) {
    return 'failed';
  }
  // Land the user where the file went; it is the whole reason they picked a path.
  api.showItemInFolder(filePath);
  return 'saved';
}

/** Every command the application menu can send; a page that keeps its project has them in a menu of its own (`ProjectMenu`). */
export type DesktopMenuHandlers = {
  save?: () => void;
  'save-all'?: () => void;
  'new-file'?: () => void;
  'quick-open'?: () => void;
  'toggle-editor'?: () => void;
  undo?: () => void;
  redo?: () => void;
  import?: () => void;
  export?: () => void;
  /** Help → Report an Issue, with a project open: the bug report panel. */
  'report-bug'?: () => void;
};

/**
 * Route the shell's menu commands into the page. The shell deliberately
 * decides nothing here: it names an intent, and the page — which owns the
 * editor, the dialogs and the scene — decides what it means.
 */
export function installDesktopMenu(handlers: DesktopMenuHandlers): void {
  const api = desktop();
  if (!api) {
    return;
  }
  api.onMenuCommand((command) => {
    const handler = handlers[command as keyof DesktopMenuHandlers];
    if (handler) {
      handler();
    }
  });
}
