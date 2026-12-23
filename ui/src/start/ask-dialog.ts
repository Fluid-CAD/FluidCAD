import { ICON_CLOSE } from '../ui/icons';
import type { Question } from './host';

/** A {@link Question} whose answer is a name. */
export type NameQuestion = Omit<Question, 'text' | 'danger'> & {
  text?: string;
  label: string;
  /** What the field holds at first, selected. */
  value?: string;
};

/** The longest name a project can be given. */
const MAX_NAME = 200;

/**
 * The page's own question, for a host with no native dialogs to ask it in:
 * whether to go on, or a project's name. Built like the package name dialog.
 * What is behind it cannot be reached while it is up, and the keyboard goes
 * back to where it was afterwards.
 */
export class AskDialog {
  readonly element: HTMLDivElement;
  private readonly title: HTMLHeadingElement;
  private readonly text: HTMLParagraphElement;
  private readonly field: HTMLLabelElement;
  private readonly label: HTMLSpanElement;
  private readonly input: HTMLInputElement;
  private readonly agree: HTMLButtonElement;
  private asksName = false;
  /** Settles the question under way. */
  private answer: ((name: string | null) => void) | null = null;
  private behind: HTMLElement[] = [];
  private focusedBefore: Element | null = null;

  constructor() {
    this.element = document.createElement('div');
    this.element.className = 'fixed inset-0 z-[300] bg-black/50 flex items-center justify-center p-4 hidden';
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-modal', 'true');
    this.element.setAttribute('aria-labelledby', 'fluidcad-ask-title');
    this.element.setAttribute('aria-describedby', 'fluidcad-ask-text');
    this.element.innerHTML = `
      <div class="w-[460px] max-w-full flex flex-col bg-base-100 border border-base-content/10 rounded-lg shadow-[0_4px_24px_rgba(0,0,0,0.5)] overflow-hidden">
        <div class="flex items-center justify-between px-5 py-3 border-b border-base-content/10 shrink-0">
          <h3 id="fluidcad-ask-title" class="text-sm font-medium text-base-content/90 min-w-0 truncate"></h3>
          <button data-ref="close" type="button" class="btn btn-ghost btn-square btn-xs text-base-content/60" title="Close" aria-label="Close">
            <span class="[&>svg]:size-4">${ICON_CLOSE}</span>
          </button>
        </div>
        <div class="px-5 py-4 grid gap-3">
          <p id="fluidcad-ask-text" class="text-sm text-base-content/70 whitespace-pre-line break-words min-w-0"></p>
          <label data-ref="field" class="grid gap-1.5">
            <span data-ref="label" class="text-sm text-base-content/80"></span>
            <input data-ref="name" type="text" spellcheck="false" autocomplete="off" maxlength="${MAX_NAME}" class="input input-sm w-full" />
          </label>
        </div>
        <div class="flex items-center justify-end gap-2 px-5 py-3 border-t border-base-content/10 shrink-0">
          <button data-ref="cancel" type="button" class="btn btn-sm btn-ghost">Cancel</button>
          <button data-ref="agree" type="button" class="btn btn-sm"></button>
        </div>
      </div>
    `;
    const ref = <T extends HTMLElement>(name: string) => this.element.querySelector<T>(`[data-ref="${name}"]`)!;
    this.title = this.element.querySelector('h3')!;
    this.text = this.element.querySelector('p')!;
    this.field = ref('field');
    this.label = ref('label');
    this.input = ref('name');
    this.agree = ref('agree');

    ref('close').addEventListener('click', () => this.close());
    ref('cancel').addEventListener('click', () => this.close());
    this.agree.addEventListener('click', () => this.submit());
    this.input.addEventListener('input', () => this.sync());
    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        this.submit();
      }
    });
    this.element.addEventListener('mousedown', (event) => {
      if (event.target === this.element) {
        this.close();
      }
    });
    // Capture phase, like the other dialogs: this one is on top, so its Escape is its own.
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && this.isOpen()) {
          event.stopPropagation();
          event.preventDefault();
          this.close();
        }
      },
      true,
    );
  }

  /** Showing, in the page: a dialog that left the document keeps no hold on its keys. */
  isOpen(): boolean {
    return this.element.isConnected && !this.element.classList.contains('hidden');
  }

  /** Whether the user agreed. What cannot be undone has Cancel under the Enter key. */
  async confirm(question: Question): Promise<boolean> {
    const answer = this.show(question, null);
    (question.danger ? this.element.querySelector<HTMLElement>('[data-ref="cancel"]')! : this.agree).focus();
    return (await answer) !== null;
  }

  /** The name, trimmed, or null when the dialog was dismissed. */
  askName(question: NameQuestion): Promise<string | null> {
    const answer = this.show({ text: '', ...question }, question);
    this.input.select();
    this.input.focus();
    return answer;
  }

  close(): void {
    this.settle(null);
  }

  private show(question: Question, name: NameQuestion | null): Promise<string | null> {
    // Asked again while up: the first asker gets nothing.
    this.settle(null);
    this.asksName = name !== null;
    this.title.textContent = question.title;
    this.text.textContent = question.text;
    this.text.classList.toggle('hidden', question.text === '');
    this.field.classList.toggle('hidden', name === null);
    this.label.textContent = name?.label ?? '';
    this.input.value = name?.value ?? '';
    this.agree.textContent = question.action;
    this.agree.classList.toggle('btn-error', question.danger === true);
    this.agree.classList.toggle('btn-primary', question.danger !== true);
    this.sync();
    this.focusedBefore = document.activeElement;
    this.behind = [...(this.element.parentElement?.children ?? [])]
      .filter((sibling): sibling is HTMLElement => sibling instanceof HTMLElement && sibling !== this.element && !sibling.inert);
    this.behind.forEach((sibling) => (sibling.inert = true));
    this.element.classList.remove('hidden');
    return new Promise((resolve) => {
      this.answer = resolve;
    });
  }

  private submit(): void {
    const name = this.input.value.trim();
    if (!this.asksName || name !== '') {
      this.settle(name);
    }
  }

  private settle(answer: string | null): void {
    const settle = this.answer;
    if (!settle) {
      return;
    }
    this.answer = null;
    this.element.classList.add('hidden');
    this.behind.splice(0).forEach((sibling) => (sibling.inert = false));
    if (this.focusedBefore instanceof HTMLElement && this.focusedBefore.isConnected) {
      this.focusedBefore.focus();
    }
    settle(answer);
  }

  /** The action only once there is a name. */
  private sync(): void {
    this.agree.disabled = this.asksName && this.input.value.trim() === '';
  }
}
