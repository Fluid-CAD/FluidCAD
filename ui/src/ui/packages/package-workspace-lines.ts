import type { PackageManifest } from '../../api';
import { PackageText } from './packages-state';

/**
 * What a row of a package list says under an installed package that adds
 * workspaces (Settings → Packages, the project's Packages): their titles, why
 * they stay off when they need a newer FluidCAD, and what their pages may
 * do, a line each, in the install dialog's words (`PackageText`). A
 * package that came with a project was never shown the install dialog
 * here, so these lines are where its workspaces are told. A package with
 * providers or outputs says, too, that its code runs whenever a project is
 * open (`PackageText.providerCode`), with workspaces or without.
 *
 * Every title is the package author's, set as text.
 */
export class PackageWorkspaceLines {
  /** The lines for `manifest`; null for a package without workspaces, providers or outputs. */
  static of(manifest: PackageManifest | null): HTMLDivElement | null {
    const workspaces = PackageText.workspacesOf(manifest);
    const providerCode = PackageText.providerCode(manifest);
    if (workspaces.length === 0 && providerCode === null) {
      return null;
    }
    const wrap = document.createElement('div');
    wrap.dataset.ref = 'package-workspaces';
    wrap.className = 'flex flex-col gap-0.5 mt-0.5 min-w-0';
    if (providerCode !== null) {
      const line = document.createElement('div');
      line.dataset.ref = 'provider-code';
      line.className = 'text-[11px] leading-snug text-base-content/55';
      line.textContent = providerCode;
      wrap.appendChild(line);
    }
    if (workspaces.length === 0) {
      return wrap;
    }

    const titles = document.createElement('div');
    titles.dataset.ref = 'workspaces';
    titles.className = 'text-[11px] text-base-content/70 truncate';
    titles.textContent = `${workspaces.length === 1 ? 'Workspace' : 'Workspaces'}: ${workspaces.map((workspace) => workspace.title).join(', ')}`;
    titles.title = titles.textContent;
    wrap.appendChild(titles);

    const problem = PackageText.workspaceApiProblem(manifest);
    if (problem) {
      const line = document.createElement('div');
      line.dataset.ref = 'workspace-api';
      line.className = 'text-[11px] leading-snug text-warning';
      line.textContent = problem;
      wrap.appendChild(line);
    }

    const access = document.createElement('div');
    access.dataset.ref = 'permissions';
    access.className = 'flex flex-col gap-0.5';
    for (const sentence of PackageText.workspaceAccess(manifest)) {
      const line = document.createElement('div');
      line.className = 'text-[11px] leading-snug text-base-content/55';
      line.textContent = sentence;
      access.appendChild(line);
    }
    wrap.appendChild(access);
    return wrap;
  }
}
