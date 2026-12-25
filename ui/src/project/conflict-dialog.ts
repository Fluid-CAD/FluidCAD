import type * as Monaco from 'monaco-editor/editor/editor.api.js';
import { ICON_CLOSE } from '../ui/icons';

/** Two contents of one file, of which one is to stay. Null for a side that has no file. */
export interface Conflict {
  path: string;
  mine: Uint8Array | string | null;
  theirs: Uint8Array | string | null;
}

/**
 * Shows both sides of a file that was changed here and by another program,
 * and asks which one stays. Dismissed, nothing is decided and nothing lost.
 */
export class ConflictDialog {
  private readonly element: HTMLDivElement;
  private readonly body: HTMLElement;
  private answer: ((keep: 'mine' | 'theirs' | null) => void) | null = null;
  private shown: Monaco.IDisposable[] = [];

  constructor(container: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'fixed inset-0 z-[1200] bg-black/50 flex items-center justify-center p-4 hidden';
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-modal', 'true');
    this.element.setAttribute('aria-labelledby', 'fluidcad-conflict-title');
    this.element.innerHTML = `
      <div class="w-[960px] max-w-full max-h-full flex flex-col bg-base-100 border border-base-content/10 rounded-lg shadow-[0_4px_24px_rgba(0,0,0,0.5)] overflow-hidden">
        <div class="flex items-center justify-between px-5 py-3 border-b border-base-content/10 shrink-0">
          <h3 id="fluidcad-conflict-title" class="text-sm font-medium text-base-content/90 min-w-0 truncate"></h3>
          <button data-ref="close" type="button" class="btn btn-ghost btn-square btn-xs text-base-content/60" title="Close" aria-label="Close">
            <span class="[&>svg]:size-4">${ICON_CLOSE}</span>
          </button>
        </div>
        <p class="px-5 pt-4 text-sm text-base-content/70">Another program changed this file while you did. Which version should stay? The other one is lost.</p>
        <div data-ref="labels" class="px-5 pt-3 pb-1.5 grid grid-cols-2 gap-4 text-xs text-base-content/60">
          <span class="flex items-center gap-1.5"><i class="size-2 rounded-full bg-error"></i>On disk</span>
          <span class="flex items-center gap-1.5"><i class="size-2 rounded-full bg-success"></i>Yours</span>
        </div>
        <div data-ref="body" class="mx-5 h-[50dvh] min-h-0 border border-base-content/10 rounded overflow-hidden"></div>
        <div class="flex flex-wrap items-center justify-end gap-2 px-5 py-3">
          <button data-ref="later" type="button" class="btn btn-sm btn-ghost">Decide later</button>
          <button data-ref="theirs" type="button" class="btn btn-sm btn-outline"></button>
          <button data-ref="mine" type="button" class="btn btn-sm btn-primary"></button>
        </div>
      </div>
    `;
    container.appendChild(this.element);
    this.body = this.ref('body');
    this.ref('close').addEventListener('click', () => this.settle(null));
    this.ref('later').addEventListener('click', () => this.settle(null));
    this.ref('theirs').addEventListener('click', () => this.settle('theirs'));
    this.ref('mine').addEventListener('click', () => this.settle('mine'));
    // Capture phase, as in the other dialogs: this one is on top, so the keys are its own.
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.isOpen()) {
        event.stopPropagation();
        event.preventDefault();
        this.settle(null);
      }
    }, true);
  }

  isOpen(): boolean {
    return this.answer !== null;
  }

  /** Resolves with the side the user keeps, null when they did not say. */
  async ask({ path, mine, theirs }: Conflict): Promise<'mine' | 'theirs' | null> {
    this.settle(null);
    this.element.querySelector('h3')!.textContent = path;
    this.ref('mine').textContent = mine === null ? 'Delete it, as I did' : 'Keep mine';
    this.ref('theirs').textContent = theirs === null ? 'Leave it deleted' : 'Use the one on disk';
    this.element.classList.remove('hidden');
    const answer = new Promise<'mine' | 'theirs' | null>((resolve) => { this.answer = resolve; });
    this.ref('mine').focus();
    const texts = [theirs, mine].map(ConflictDialog.textOf);
    // One text to look at, or two to compare; no text at all is only told apart by what it is.
    if (texts.includes(null)) {
      this.showInWords([theirs, mine], texts);
    } else {
      await this.showTexts(path, texts as string[]);
    }
    return answer;
  }

  private async showTexts(path: string, [theirs, mine]: string[]): Promise<void> {
    const { setupMonaco, EDITOR_OPTIONS } = await import('../editor/monaco-setup');
    const { ModelLanguage } = await import('../editor/model-language');
    if (!this.isOpen()) {
      return;
    }
    const monaco = setupMonaco();
    const [original, modified] = [theirs, mine].map((text) => monaco.editor.createModel(text, ModelLanguage.of(path)));
    this.body.replaceChildren();
    const editor = monaco.editor.createDiffEditor(this.body, {
      ...EDITOR_OPTIONS,
      language: undefined,
      readOnly: true,
      originalEditable: false,
      glyphMargin: false,
      renderOverviewRuler: false,
      useInlineViewWhenSpaceIsLimited: true,
      renderSideBySideInlineBreakpoint: 600,
      hideUnchangedRegions: { enabled: true },
    } as Monaco.editor.IStandaloneDiffEditorConstructionOptions);
    editor.setModel({ original, modified });
    this.shown = [editor, original, modified];
  }

  private showInWords(sides: Conflict['mine'][], texts: (string | null)[]): void {
    this.body.replaceChildren(...sides.map((side, i) => {
      const box = document.createElement('pre');
      box.className = 'h-full w-1/2 float-left p-3 overflow-auto text-xs text-base-content/80 whitespace-pre-wrap break-words border-base-content/10 first:border-r';
      box.textContent = side === null ? 'The file was deleted.' : texts[i] ?? `Not a text: ${side.length} bytes.`;
      return box;
    }));
  }

  /** Null for no file, and for one that is no text. */
  private static textOf(content: Uint8Array | string | null): string | null {
    if (content === null || typeof content === 'string') {
      return content as string | null;
    }
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(content as Uint8Array);
      return text.includes('\0') ? null : text;
    } catch {
      return null;
    }
  }

  private settle(keep: 'mine' | 'theirs' | null): void {
    const { answer } = this;
    if (answer === null) {
      return;
    }
    this.answer = null;
    this.element.classList.add('hidden');
    this.shown.splice(0).forEach((shown) => shown.dispose());
    this.body.replaceChildren();
    answer(keep);
  }

  private ref(name: string): HTMLElement {
    return this.element.querySelector(`[data-ref="${name}"]`)!;
  }
}
