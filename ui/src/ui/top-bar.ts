import { FileTabs, type FileTab, type FileTabsHandlers } from '../editor/tabs';
import { createBrand } from './brand';
import { TopBarActions, type TopBarAction, type TopBarActionHandlers } from './top-bar-actions';
import type { SceneObjectRender, SerializedAssembly } from '../types';
// Every icon button of the chrome gets its `title` as its accessible name;
// importing the module starts the watch, on the app's own pages.
import './icon-button-names';

export interface TopBarHandlers extends TopBarActionHandlers {
  /** Tab interactions. Absent on a viewport-only host — see {@link TopBar.setFileName}. */
  tabs?: FileTabsHandlers;
}

/**
 * The top application bar (Onshape-inspired): logo + wordmark, the project
 * name, the open files as tabs, and the document-wide actions the tabs leave
 * room for on the right — Import, Export and the light/dark toggle
 * ({@link TopBarActions}, which collapses them into one menu on a narrow
 * window).
 *
 * Panel toggles are not among those actions: they are latch buttons on the
 * PanelRail now, beside the panels they open. And there is no file tree here
 * or anywhere: files are tabs, added with `+`
 * (`docs/desktop/05-editor-surface-design.md`).
 */
export class TopBar {
  private readonly el: HTMLDivElement;
  private readonly tabs: FileTabs;
  private readonly actions: TopBarActions;
  private readonly projectName: HTMLSpanElement;
  private readonly engineVersion: HTMLSpanElement;

  constructor(container: HTMLElement, handlers: TopBarHandlers) {
    this.el = document.createElement('div');
    this.el.className =
      // z sits one above the navbar's z-[120] — both are stacking contexts and
      // the navbar is later in the DOM, so the Export dropdown, which hangs
      // below this bar, would otherwise paint underneath it.
      // `touch-pan-y`: a finger moving sideways on the bar is not a pan of the
      // page. Nothing here scrolls that way natively, so the browser carried
      // the swipe to the page's edge and took it for "back", out of the
      // project. Now it is the tab strip's to answer, and nothing anywhere
      // else on the bar.
      'absolute top-0 left-0 right-0 h-12 z-[121] flex items-center gap-2 px-3 ' +
      'panel-bg border-b border-base-content/10 select-none touch-pan-y';

    // Logo + wordmark
    const brand = createBrand();
    // The engine version (the server's package version — not the desktop
    // shell's, which can run several engines), under the wordmark. Hidden
    // until the host reports it, so the wordmark stays centered meanwhile.
    this.engineVersion = document.createElement('span');
    this.engineVersion.className = 'hidden text-[8px] leading-[10px] text-base-content/50 whitespace-nowrap';
    brand.wordmarkColumn.appendChild(this.engineVersion);
    this.el.appendChild(brand.element);

    // Divider — the brand on one side, the open document on the other.
    const divider = document.createElement('div');
    divider.className = 'w-px h-5 bg-base-content/15 mx-1 shrink-0';
    this.el.appendChild(divider);

    // Project folder name, ahead of the tabs — the document the tabs are
    // pages of. Hidden until a host that knows its project names it.
    this.projectName = document.createElement('span');
    this.projectName.className =
      'hidden text-[17px] font-semibold text-base-content/80 tracking-tight truncate max-w-[20vw] shrink-0 mr-1';
    this.el.appendChild(this.projectName);

    this.tabs = new FileTabs(this.el, handlers.tabs ?? NO_TABS, handlers.tabs !== undefined);
    this.actions = new TopBarActions(this.el, handlers, handlers.tabs !== undefined);

    container.appendChild(this.el);
  }

  /** The plain label a viewport-only host shows instead of tabs. */
  setFileName(absPath: string): void {
    this.tabs.setFileName(absPath);
  }

  /** The running engine's version, shown in small print beside the wordmark. */
  setEngineVersion(version: string): void {
    this.engineVersion.textContent = version;
    this.engineVersion.classList.toggle('hidden', version === '');
  }

  /** The project's folder name, shown ahead of the tabs. */
  setProjectName(name: string): void {
    this.projectName.textContent = name;
    this.projectName.classList.toggle('hidden', name === '');
  }

  /** Put a host's own element in the place of the project's name. */
  mountProject(element: HTMLElement): void {
    this.projectName.replaceWith(element);
  }

  /** Add a host's own bar button, ahead of the shared ones and styled like them. */
  addAction(action: TopBarAction): HTMLButtonElement {
    return this.actions.addAction(action);
  }

  /** Make an added button another action in place — see {@link TopBarActions.setAction}. */
  setAction(button: HTMLButtonElement, action: TopBarAction): void {
    this.actions.setAction(button, action);
  }

  /** New scene: refresh what the Export dropdown lists — see {@link TopBarActions.updateSolids}. */
  updateSolids(objects: SceneObjectRender[], assembly?: SerializedAssembly): void {
    this.actions.updateSolids(objects, assembly);
  }

  /** Where a menu-invoked quick-open should hang from. */
  get tabAddAnchor(): HTMLElement {
    return this.tabs.addAnchor;
  }

  setTabs(tabs: FileTab[], activePath: string | null, currentModelPath: string | null, shownPath?: string | null): void {
    this.tabs.setTabs(tabs, activePath, currentModelPath, shownPath);
  }
}

/** Stand-in for a host with no tabs; never reached, since none are rendered. */
const NO_TABS: FileTabsHandlers = {
  onActivate: () => undefined,
};
