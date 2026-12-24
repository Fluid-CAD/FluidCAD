import { logicalCpuCount } from '../../../../lib/oc/workers.js';
import { keptPage } from '../../project/kept-project';
import { engineSettings } from './engine-settings';
import {
  FIELD_LABEL,
  field,
  numberField,
  toggleRow,
  type PersistPreference,
  type SettingsContext,
  type SettingsTab,
} from './settings-tab';

/**
 * How many workers the kernel may use, drafted and applied on Save like the
 * other tabs. Below it, the one control that acts at once rather than on
 * Save: put every setting back to its default, behind an inline
 * confirmation. A reset is an action on the stored file, not a draft, so it
 * does not wait for Save and it drops whatever drafts the other tabs hold.
 */
export class AdvancedTab implements SettingsTab {
  readonly id = 'advanced';
  readonly label = 'Advanced';
  private workers!: HTMLInputElement;
  private draftWorkers = engineSettings.current.maxWorkers;
  /** Null where the app counts nothing: on the desktop, say. */
  private usage: HTMLInputElement | null = null;
  private resetBtn!: HTMLButtonElement;
  private confirmRow!: HTMLDivElement;
  private status!: HTMLParagraphElement;

  mount(root: HTMLElement, ctx: SettingsContext): void {
    // At most one worker per CPU: the page runs on the engine's machine.
    this.workers = numberField(1, logicalCpuCount(), (count) => {
      this.draftWorkers = count;
      ctx.changed();
    });
    root.appendChild(field(
      'Maximum workers count',
      this.workers,
      'Parallel workers for booleans and meshing. Fewer workers use less memory after you reopen the project.',
    ));

    if (keptPage()?.usage) {
      const { row, input } = toggleRow('Share anonymous analytics, never your models', () => ctx.changed());
      this.usage = input;
      root.appendChild(row);
    }

    const label = document.createElement('p');
    label.className = `${FIELD_LABEL} mb-2`;
    label.textContent = 'Reset every setting to its default.';
    root.appendChild(label);

    this.resetBtn = document.createElement('button');
    this.resetBtn.type = 'button';
    this.resetBtn.className = 'btn btn-sm btn-outline btn-error';
    this.resetBtn.textContent = 'Reset all to defaults';
    this.resetBtn.addEventListener('click', () => this.askConfirm(true));
    root.appendChild(this.resetBtn);

    this.confirmRow = document.createElement('div');
    this.confirmRow.className = 'hidden flex-wrap items-center gap-2 mt-3';
    this.confirmRow.innerHTML = `<span class="text-xs text-base-content/70">This applies now and cannot be undone.</span>`;
    const confirm = document.createElement('button');
    confirm.type = 'button';
    confirm.className = 'btn btn-sm btn-error';
    confirm.textContent = 'Reset';
    confirm.addEventListener('click', () => void this.reset(ctx));
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn-sm btn-ghost';
    cancel.textContent = 'Keep my settings';
    cancel.addEventListener('click', () => this.askConfirm(false));
    this.confirmRow.appendChild(confirm);
    this.confirmRow.appendChild(cancel);
    root.appendChild(this.confirmRow);

    this.status = document.createElement('p');
    this.status.className = 'hidden text-xs mt-3';
    root.appendChild(this.status);

    this.sync();
  }

  sync(): void {
    this.draftWorkers = engineSettings.current.maxWorkers;
    this.workers.value = String(this.draftWorkers);
    if (this.usage) {
      this.usage.checked = keptPage()!.usage!.shares;
    }
    this.askConfirm(false);
  }

  isDirty(): boolean {
    return this.draftWorkers !== engineSettings.current.maxWorkers || this.isUsageDirty;
  }

  private get isUsageDirty(): boolean {
    return this.usage !== null && this.usage.checked !== keptPage()!.usage!.shares;
  }

  save(persist: PersistPreference): void {
    // Kept by the page and not by the engine, whose settings are of every place it runs in.
    if (this.isUsageDirty) {
      keptPage()!.usage!.share(this.usage!.checked);
    }
    if (this.draftWorkers === engineSettings.current.maxWorkers) {
      return;
    }
    engineSettings.update({ maxWorkers: this.draftWorkers });
    persist('maxWorkers', this.draftWorkers);
  }

  private askConfirm(open: boolean): void {
    // `hidden` and `flex` both set display, so only one may be present.
    this.confirmRow.classList.toggle('hidden', !open);
    this.confirmRow.classList.toggle('flex', open);
    this.resetBtn.classList.toggle('hidden', open);
    this.status.classList.add('hidden');
  }

  private async reset(ctx: SettingsContext): Promise<void> {
    const ok = await ctx.resetAll();
    this.askConfirm(false);
    this.status.textContent = ok
      ? 'Every setting is back to its default.'
      : 'The settings could not be reset. The engine did not answer; try again.';
    this.status.className = ok ? 'text-xs mt-3 text-success' : 'text-xs mt-3 text-error';
  }
}
