import type { WorkspaceContext, WorkspaceInstance, WorkspaceLayout, WorkspaceModule, WorkspaceSpec } from '../../workspace/workspace';
import { SheetPane, type SheetPaneEvents, type SheetPaneSheet } from './sheet-pane';

const ICON_FIT = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>';
const ICON_EXPORT = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M8 2v8M5 5l3-3 3 3M3 10v4h10v-4"/></svg>';

/**
 * What the sheet pane declares to the workspace host: a drawing's sheet in
 * the model's place while a `*.drawing.js` file is the scene (the `drawing`
 * file kind names it, `FileKinds.CORE`). It applies to drawing scenes only,
 * keeps the panel column on screen (the Sheets list and the timeline are a
 * drawing's own), and its buttons — Fit, Export — are all the toolbar shows
 * meanwhile: a drawing has none of the model's tools. Nothing of it is
 * remembered: the drawing's tab opens it.
 */
export const SHEET_WORKSPACE: WorkspaceSpec = {
  id: 'sheet',
  title: 'Sheet',
  slot: 'full',
  scenes: ['drawing'],
  keepsPanels: true,
  remember: false,
  commands: [
    { id: 'fit', title: 'Fit the sheet to the pane', label: 'Fit', icon: ICON_FIT, keywords: ['zoom'] },
    { id: 'export', title: 'Export the drawing\'s sheets as SVG', label: 'Export', icon: ICON_EXPORT, keywords: ['svg'] },
  ],
};

export type SheetWorkspaceDeps = SheetPaneEvents & {
  /** The Export button. */
  onExport(): void;
};

/** Air a fit leaves between the panel column and the paper, in px. */
const PANEL_AIR_PX = 12;

/**
 * The sheet workspace's code: the {@link SheetPane} in the workspace's
 * body, the sheet's name and paper in a corner of it, and its two buttons.
 * What it shows is the page's to say ({@link show}): the host tells a
 * workspace of a render's rows, not of a drawing's sheets.
 */
export class SheetWorkspace implements WorkspaceInstance {
  readonly pane: SheetPane;
  private readonly caption: HTMLElement;
  private readonly root: HTMLElement;
  private readonly host: HTMLElement;
  private resizes: ResizeObserver | null = null;

  constructor(workspace: WorkspaceContext, deps: SheetWorkspaceDeps) {
    this.root = workspace.root;
    workspace.header.innerHTML = '<span class="flex-1 min-w-0"></span>';
    // With the buttons on the page's toolbar the title bar holds a title and
    // nothing else, under the panel column that lies over the pane's corner:
    // it is left out, and the sheet says what it is in a corner of its own.
    const bar = workspace.root.querySelector<HTMLElement>('[data-ref="workspace-bar"]');
    if (bar && !bar.querySelector('button')) {
      bar.classList.add('hidden');
    }
    workspace.body.innerHTML = `
      <div data-ref="sheet-pane" class="flex-1 min-h-0 min-w-0">
        <div data-ref="sheet-caption" class="hidden absolute right-3 bottom-3 z-[1] max-w-[60%] truncate text-[11px] text-base-content/70 bg-base-100/85 border border-base-content/10 rounded px-2 py-1 pointer-events-none"></div>
      </div>`;
    this.host = workspace.body.querySelector<HTMLElement>('[data-ref="sheet-pane"]')!;
    this.caption = this.host.querySelector<HTMLElement>('[data-ref="sheet-caption"]')!;
    this.pane = new SheetPane(this.host, {
      onPick: deps.onPick,
      onHover: deps.onHover,
    });
    // The pane's room changes without the host laying anything out: the code
    // column sliding open moves its left edge, and the panel column with it.
    if (typeof ResizeObserver !== 'undefined') {
      this.resizes = new ResizeObserver(() => this.onResized());
      this.resizes.observe(this.host);
    }
    workspace.command('fit').onRun(() => this.pane.fit());
    workspace.command('export').onRun(() => deps.onExport());
  }

  static module(deps: SheetWorkspaceDeps): WorkspaceModule<SheetWorkspace> {
    return { mount: context => new SheetWorkspace(context, deps) };
  }

  /** Draw a sheet under `caption` ("Overview — A3 · ISO"), or empty the pane and say `message`. */
  show(sheet: SheetPaneSheet | null, caption: string, message = ''): void {
    this.caption.textContent = caption;
    this.caption.classList.toggle('hidden', caption === '');
    this.clear();
    this.pane.show(sheet, message);
  }

  onShow(): void {
    this.clear();
    this.pane.relayout();
  }

  onLayout(_layout: WorkspaceLayout): void {
    this.clear();
  }

  onResized(): void {
    this.clear();
    this.pane.relayout();
  }

  dispose(): void {
    this.resizes?.disconnect();
    this.resizes = null;
  }

  /** The panel column opened, closed or changed its width: the fit keeps clear of it. */
  panelChanged(): void {
    this.clear();
  }

  /**
   * The pane's fit keeps clear of the panel column, which lies over the
   * pane's left edge (`WorkspaceSpec.keepsPanels`): as far as the column
   * reaches into the pane, with a little air. Nothing while the column is
   * hidden, and where it would take half the pane (a phone): the sheet is
   * then fitted under it, as the model is.
   */
  private clear(): void {
    const pane = this.host.getBoundingClientRect();
    let reach = 0;
    if (pane.width > 0) {
      for (const panel of this.root.parentElement?.querySelectorAll<HTMLElement>('[data-rail-panel]') ?? []) {
        const rect = panel.getBoundingClientRect();
        if (rect.width > 0 && rect.left < pane.right && rect.right > pane.left) {
          reach = Math.max(reach, rect.right - pane.left + PANEL_AIR_PX);
        }
      }
    }
    this.pane.setClearLeft(reach > pane.width / 2 ? 0 : reach);
  }
}
