import type { UsageReporter } from './usage-reporter.ts';

/** Tells a new user, once, that the app counts what it is used for. It asks nothing, and is in nobody's way. */
export class UsageNote {
  static async show(usage: UsageReporter | null, privacy: string): Promise<void> {
    if (usage === null || !await usage.isNews()) {
      return;
    }
    const note = document.createElement('aside');
    note.setAttribute('role', 'status');
    note.dataset.usageNote = '';
    note.className = 'fixed bottom-5 right-5 z-[1200] w-[340px] max-w-[calc(100vw-2.5rem)] bg-base-200 text-base-content border border-base-content/15 '
      + 'rounded-xl shadow-[0_8px_32px_rgba(0,0,0,0.35)] p-5';
    note.innerHTML = `
      <strong class="block text-[15px] mb-1.5">Hi, welcome to FluidCAD!</strong>
      <p class="text-sm text-base-content/75 mb-4">We collect anonymous analytics, like which tools are the most popular, to make FluidCAD better for everyone. Your models are never part of it. They stay with you.</p>
      <div class="flex items-center justify-between gap-3">
        <a class="link link-hover text-xs text-base-content/60" target="_blank" rel="noopener">Learn more</a>
        <button type="button" class="btn btn-sm btn-primary">Got it</button>
      </div>`;
    note.querySelector('a')!.href = privacy;
    note.querySelector('button')!.addEventListener('click', () => {
      usage.told();
      note.remove();
    });
    document.body.appendChild(note);
  }
}
