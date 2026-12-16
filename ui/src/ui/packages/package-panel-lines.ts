import type { PackageManifest } from '../../api';
import { PackageText } from './packages-state';

/**
 * What a row of a package list says under an installed package that adds
 * panels (Settings → Packages, the project's Packages): their titles, why
 * they stay off when they need a newer FluidCAD, and what their pages may
 * do, a line each, in the install dialog's words (`PackageText`). A
 * package that came with a project was never shown the install dialog
 * here, so these lines are where its panels are told.
 *
 * Every title is the package author's, set as text.
 */
export class PackagePanelLines {
  /** The lines for `manifest`; null for a package without panels. */
  static of(manifest: PackageManifest | null): HTMLDivElement | null {
    const panels = PackageText.panelsOf(manifest);
    if (panels.length === 0) {
      return null;
    }
    const wrap = document.createElement('div');
    wrap.dataset.ref = 'package-panels';
    wrap.className = 'flex flex-col gap-0.5 mt-0.5 min-w-0';

    const titles = document.createElement('div');
    titles.dataset.ref = 'panels';
    titles.className = 'text-[11px] text-base-content/70 truncate';
    titles.textContent = `${panels.length === 1 ? 'Panel' : 'Panels'}: ${panels.map((panel) => panel.title).join(', ')}`;
    titles.title = titles.textContent;
    wrap.appendChild(titles);

    const problem = PackageText.panelApiProblem(manifest);
    if (problem) {
      const line = document.createElement('div');
      line.dataset.ref = 'panel-api';
      line.className = 'text-[11px] leading-snug text-warning';
      line.textContent = problem;
      wrap.appendChild(line);
    }

    const access = document.createElement('div');
    access.dataset.ref = 'permissions';
    access.className = 'flex flex-col gap-0.5';
    for (const sentence of PackageText.panelAccess(manifest)) {
      const line = document.createElement('div');
      line.className = 'text-[11px] leading-snug text-base-content/55';
      line.textContent = sentence;
      access.appendChild(line);
    }
    wrap.appendChild(access);
    return wrap;
  }
}
