import type { WorkspaceCommand, WorkspaceContext, WorkspaceInstance, WorkspaceLayout, WorkspaceModule, WorkspaceSpec } from '../../workspace/workspace';
import { ICON_ALERT_TRIANGLE } from '../../ui/icons';
import { SheetPane, type SheetPaneEvents, type SheetPaneSheet } from './sheet-pane';

const ICON_UNDO = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 9.5 2.5 6.5l3-3"/><path d="M2.5 6.5h7a3.5 3.5 0 0 1 0 7H8"/></svg>';
const ICON_REDO = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="m10.5 9.5 3-3-3-3"/><path d="M13.5 6.5h-7a3.5 3.5 0 0 0 0 7H8"/></svg>';
const ICON_INSERT_VIEW = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="8" height="7" rx="0.5"/><path d="M12.5 9.5v5M10 12h5"/></svg>';
const ICON_PROJECTED_VIEW = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="5" width="5" height="6" rx="0.5"/><path d="M6.5 8h3" stroke-dasharray="1.2 1.2"/><rect x="9.5" y="5" width="5" height="6" rx="0.5" stroke-dasharray="2 1.4"/></svg>';
const ICON_SECTION_VIEW = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 2.5h13" stroke-dasharray="4 1.5 1 1.5"/><path d="M1.5 2.5v2.2M14.5 2.5v2.2"/><path d="M3 6.5h3.5v3.5h3V6.5H13v7H3z"/><path d="M3.4 12.6 6 10M5.6 13.2l3-3M8.6 13.2 12.8 9M11.4 13.2l1.4-1.4" stroke-width="1" stroke-opacity="0.7"/></svg>';
const ICON_DETAIL_VIEW = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="8" width="6" height="5.5" rx="0.5" stroke-opacity="0.55"/><circle cx="6.3" cy="9" r="1.9"/><path d="m7.8 7.8 1.5-1.4" stroke-dasharray="1.2 1.2"/><circle cx="11.3" cy="5.2" r="3.4"/></svg>';
const ICON_AUXILIARY_VIEW = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 13.5h7v-4l-4-4h-3z" stroke-opacity="0.55"/><path d="M4.5 5.5l4 4" /><path d="m7.6 4.4 3.2-3.2 3.7 3.7-3.2 3.2z" stroke-dasharray="2 1.4"/><path d="m6.9 7.1 1.6-1.6" stroke-dasharray="1.2 1.2"/></svg>';
const ICON_DIMENSION = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 3v7M13.5 3v7M2.5 5.5h11"/><path d="m4.5 4-2 1.5 2 1.5M11.5 4l2 1.5-2 1.5"/><rect x="2.5" y="11" width="11" height="2.5" rx="0.5" stroke-opacity="0.55"/></svg>';
const ICON_CENTERLINE = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="4.5" stroke-opacity="0.55"/><path d="M8 1.5v2.2M8 6.5v3M8 12.3v2.2M1.5 8h2.2M6.5 8h3M12.3 8h2.2"/></svg>';
const ICON_NOTE = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 13.5 6.5 8H9"/><path d="m2 13.5 .6-2.4M2 13.5l2.4-.5"/><path d="M10.5 5.5h4M10.5 8h4M10.5 10.5h2.5"/></svg>';
const ICON_FIT = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>';
const ICON_EXPORT = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M8 2v8M5 5l3-3 3 3M3 10v4h10v-4"/></svg>';

/**
 * What the sheet pane declares to the workspace host: a drawing's sheet in
 * the model's place while a `*.drawing.js` file is the scene (the `drawing`
 * file kind names it, `FileKinds.CORE`). It applies to drawing scenes only,
 * keeps the panel column on screen (the Sheets list and the timeline are a
 * drawing's own), and its buttons — Undo, Redo, Insert view, Projected
 * view, Section view, Detail view, Auxiliary view, Dimension, Centerline, Note, Fit, Export — are all the toolbar
 * shows meanwhile: a drawing has
 * none of the model's tools, and the page's own Undo and Redo are under the
 * workspace's buttons with the rest. Undo and Redo are always there, greyed
 * while the history has no step their way (`SheetWorkspace.setHistory`).
 * Nothing of it is remembered: the drawing's tab opens it.
 */
export const SHEET_WORKSPACE: WorkspaceSpec = {
  id: 'sheet',
  title: 'Sheet',
  slot: 'full',
  scenes: ['drawing'],
  keepsPanels: true,
  remember: false,
  commands: [
    { id: 'undo', title: 'Undo the last edit of the drawing', label: 'Undo', icon: ICON_UNDO, disabled: true },
    { id: 'redo', title: 'Redo the edit undone', label: 'Redo', icon: ICON_REDO, disabled: true },
    { id: 'insert-view', title: 'Insert a view of a part: choose it, then click on the sheet', label: 'Insert view', icon: ICON_INSERT_VIEW, toggle: true, keywords: ['view', 'add'] },
    { id: 'projected-view', title: 'Project a view off the selected one: move to a side of it and click', label: 'Projected view', icon: ICON_PROJECTED_VIEW, toggle: true, keywords: ['view', 'projection'] },
    { id: 'section-view', title: 'Section view: click where the cut goes through a view, then beside the view to place the section', label: 'Section view', icon: ICON_SECTION_VIEW, toggle: true, keywords: ['section', 'cut', 'cutting line', 'hatch', 'view'] },
    { id: 'detail-view', title: 'Detail view: click the centre of the detail on a view, its size, then where it goes', label: 'Detail view', icon: ICON_DETAIL_VIEW, toggle: true, keywords: ['detail', 'enlarge', 'magnify', 'view'] },
    { id: 'auxiliary-view', title: 'Auxiliary view: click a straight edge of a view to look square at it, then the side the view goes on', label: 'Auxiliary view', icon: ICON_AUXILIARY_VIEW, toggle: true, keywords: ['auxiliary', 'true size', 'slanted', 'fold', 'view'] },
    { id: 'dimension', title: 'Dimension: click an edge, a circle or two things of a view, then where its value goes', label: 'Dimension', icon: ICON_DIMENSION, toggle: true, shortcut: 'd', keywords: ['dimension', 'length', 'diameter', 'radius', 'angle', 'measure'] },
    { id: 'centerline', title: 'Center mark of a circle, or a centerline of a cylinder or between two edges', label: 'Centerline', icon: ICON_CENTERLINE, toggle: true, keywords: ['centerline', 'center mark', 'centre', 'axis', 'symmetry'] },
    { id: 'note', title: 'Note: click on the sheet to write one, or first on an edge for a leader', label: 'Note', icon: ICON_NOTE, toggle: true, keywords: ['note', 'text', 'leader', 'annotation'] },
    { id: 'fit', title: 'Fit the sheet to the pane', label: 'Fit', icon: ICON_FIT, keywords: ['zoom'] },
    { id: 'export', title: 'Export the drawing\'s sheets as SVG', label: 'Export', icon: ICON_EXPORT, keywords: ['svg'] },
  ],
};

export type SheetWorkspaceDeps = SheetPaneEvents & {
  /** The Export button. */
  onExport(): void;
  /** The Insert view button. */
  onInsertTool?(): void;
  /** The Projected view button. */
  onProjectedTool?(): void;
  /** The Section view, Detail view and Auxiliary view buttons. */
  onSectionTool?(tool: SheetSectionTool): void;
  /** The Dimension, Centerline and Note buttons. */
  onAnnotationTool?(tool: SheetAnnotationTool): void;
  /** The Undo and Redo buttons: the editor's history, as the page's own buttons step it. */
  onHistory?(action: 'undo' | 'redo'): void;
  /** The count of dangling annotations beside the caption was pressed. */
  onDangling?(): void;
};

/** The section, detail and auxiliary view tools of the sheet's toolbar, by their button's id. */
export type SheetSectionTool = 'section-view' | 'detail-view' | 'auxiliary-view';
const SECTION_TOOLS: readonly SheetSectionTool[] = ['section-view', 'detail-view', 'auxiliary-view'];

/** The annotation tools of the sheet's toolbar, by their button's id. */
export type SheetAnnotationTool = 'dimension' | 'centerline' | 'note';
const ANNOTATION_TOOLS: readonly SheetAnnotationTool[] = ['dimension', 'centerline', 'note'];

/** What the sheet says beside its caption: a count to act on ("2 dangling dimensions"), and the whole of it as a tooltip. */
export type SheetNotice = { text: string; title: string };

/** Ground left between the panel column and the pane, in px. */
const PANEL_AIR_PX = 8;
/** Ground a fit leaves between a banner and the paper, in px, over the fit's own padding. */
const BANNER_AIR_PX = 4;
/** The strip under the pane the sheet's caption lies in, in px. */
const CAPTION_STRIP_PX = 32;
/** A dialog in its dock (`DIALOG_DOCK_CLASS`): a view's properties, top right over the model's area. */
const DOCKED_DIALOG = '.fluidcad-dialog-dock';
/** The page's error banner (`ErrorBanner`), which lies over the top of the model's area. */
const BANNER = '#fluidcad-error-banner';

/**
 * The sheet workspace's code: the {@link SheetPane} in the workspace's
 * body, the sheet's name and paper under it — with, before them, how many
 * of its annotations dangle, while any does — and its buttons.
 * What it shows is the page's to say ({@link show}): the host tells a
 * workspace of a render's rows, not of a drawing's sheets.
 *
 * The pane is not the whole of the body. The docked panel column lies over
 * the body's left (`WorkspaceSpec.keepsPanels`) and the caption along its
 * bottom: the pane starts right of the one and ends above the other, with
 * the same ground between, so the paper is never drawn under either,
 * however it is panned or zoomed, and a fit is a fit into what is left.
 */
export class SheetWorkspace implements WorkspaceInstance {
  readonly pane: SheetPane;
  private readonly caption: HTMLElement;
  private readonly dangling: HTMLButtonElement;
  private readonly root: HTMLElement;
  private readonly host: HTMLElement;
  private readonly ground: HTMLElement;
  /** The banner the pane's fit is watched for, once it is on the page. */
  private banner: HTMLElement | null = null;
  private resizes: ResizeObserver | null = null;
  private readonly commands: Record<'insert-view' | 'projected-view' | SheetSectionTool | SheetAnnotationTool | 'undo' | 'redo', WorkspaceCommand>;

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
      <div data-ref="sheet-ground" class="relative flex-1 min-h-0 min-w-0 flex flex-col bg-base-300">
        <div data-ref="sheet-pane" class="flex-1 min-h-0 min-w-0"></div>
        <div data-ref="sheet-strip" class="absolute right-3 bottom-1 max-w-[60%] flex items-center justify-end gap-1 pointer-events-none">
          <button data-ref="sheet-dangling" type="button" class="hidden pointer-events-auto shrink-0 items-center gap-1 rounded-full border border-error/40 bg-error/10 text-error text-[11px] leading-4 px-2 py-0.5 cursor-pointer hover:bg-error/20 [&>svg]:size-3">${ICON_ALERT_TRIANGLE}<span data-ref="sheet-dangling-text"></span></button>
          <div data-ref="sheet-caption" class="hidden min-w-0 truncate text-[11px] leading-4 text-base-content/70 px-2 py-1"></div>
        </div>
      </div>`;
    this.ground = workspace.body.querySelector<HTMLElement>('[data-ref="sheet-ground"]')!;
    this.host = this.ground.querySelector<HTMLElement>('[data-ref="sheet-pane"]')!;
    this.caption = this.ground.querySelector<HTMLElement>('[data-ref="sheet-caption"]')!;
    this.dangling = this.ground.querySelector<HTMLButtonElement>('[data-ref="sheet-dangling"]')!;
    this.dangling.addEventListener('click', () => deps.onDangling?.());
    this.pane = new SheetPane(this.host, {
      onPick: deps.onPick,
      onHover: deps.onHover,
      onMove: deps.onMove,
      onDelete: deps.onDelete,
      onInsert: deps.onInsert,
      onProject: deps.onProject,
      onToolCancel: deps.onToolCancel,
      onPickMove: deps.onPickMove,
      onPickClick: deps.onPickClick,
      onPickDragStart: deps.onPickDragStart,
      onPickDragCancel: deps.onPickDragCancel,
      onToolNext: deps.onToolNext,
      onLabelMove: deps.onLabelMove,
      onNoteMove: deps.onNoteMove,
      onCutMove: deps.onCutMove,
      onCircleMove: deps.onCircleMove,
      onCutAdd: deps.onCutAdd,
      onRectangleMove: deps.onRectangleMove,
      onCropMove: deps.onCropMove,
      onBreakMove: deps.onBreakMove,
      onToolBack: deps.onToolBack,
    });
    // The pane's room changes without the host laying anything out: the code
    // column sliding open moves its left edge, and the panel column with it.
    if (typeof ResizeObserver !== 'undefined') {
      this.resizes = new ResizeObserver(() => this.onResized());
      this.resizes.observe(this.host);
    }
    workspace.command('fit').onRun(() => {
      // A panel docked over the pane came and went since the room was last measured.
      this.clear();
      this.pane.fit();
    });
    workspace.command('export').onRun(() => deps.onExport());
    workspace.command('insert-view').onRun(() => deps.onInsertTool?.());
    workspace.command('projected-view').onRun(() => deps.onProjectedTool?.());
    for (const tool of SECTION_TOOLS) {
      workspace.command(tool).onRun(() => deps.onSectionTool?.(tool));
    }
    for (const tool of ANNOTATION_TOOLS) {
      workspace.command(tool).onRun(() => deps.onAnnotationTool?.(tool));
    }
    workspace.command('undo').onRun(() => deps.onHistory?.('undo'));
    workspace.command('redo').onRun(() => deps.onHistory?.('redo'));
    this.commands = {
      'insert-view': workspace.command('insert-view'),
      'projected-view': workspace.command('projected-view'),
      'section-view': workspace.command('section-view'),
      'detail-view': workspace.command('detail-view'),
      'auxiliary-view': workspace.command('auxiliary-view'),
      dimension: workspace.command('dimension'),
      centerline: workspace.command('centerline'),
      note: workspace.command('note'),
      undo: workspace.command('undo'),
      redo: workspace.command('redo'),
    };
  }

  /** A tool's button is down (its tool has the pane) or up. */
  setToolPressed(tool: 'insert-view' | 'projected-view' | SheetSectionTool | SheetAnnotationTool, pressed: boolean): void {
    this.commands[tool].setPressed(pressed);
  }

  /**
   * Which way the editor's history can be stepped now: Undo and Redo are
   * always on the bar, each greyed while there is no step of its own to take.
   */
  setHistory(steps: { undo: boolean; redo: boolean }): void {
    this.commands.undo.setEnabled(steps.undo);
    this.commands.redo.setEnabled(steps.redo);
  }

  static module(deps: SheetWorkspaceDeps): WorkspaceModule<SheetWorkspace> {
    return { mount: context => new SheetWorkspace(context, deps) };
  }

  /**
   * Draw a sheet under `caption` ("Overview — A3 · ISO"), or empty the pane
   * and say `message`. `notice`: what the sheet has to be put right, said
   * before the caption for as long as it is so (its dangling annotations).
   */
  show(sheet: SheetPaneSheet | null, caption: string, message = '', notice: SheetNotice | null = null): void {
    this.caption.textContent = caption;
    this.caption.classList.toggle('hidden', caption === '');
    this.dangling.querySelector('[data-ref="sheet-dangling-text"]')!.textContent = notice?.text ?? '';
    this.dangling.title = notice?.title ?? '';
    // One display class at a time: the stylesheet's order, not the list's, says which of two wins.
    const said = notice !== null && caption !== '';
    this.dangling.classList.toggle('hidden', !said);
    this.dangling.classList.toggle('inline-flex', said);
    // The caption has a strip of the ground to itself, which the pane ends above.
    this.host.style.marginBottom = caption === '' ? '' : `${CAPTION_STRIP_PX}px`;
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

  /** The panel column opened, closed or changed its width: the pane keeps clear of it. */
  panelChanged(): void {
    this.clear();
  }

  /**
   * Give the pane what the panel column and the error banner leave of the
   * ground.
   *
   * The column lies over the ground's left edge
   * (`WorkspaceSpec.keepsPanels`): the pane starts where it ends, with a
   * little air, and clips there. Not while the column is hidden, nor where
   * it would take half the ground (a phone, where it is no docked column
   * but a sheet over the page): the pane is then the whole ground under it,
   * as the model is.
   *
   * The banner lies over the top of the pane for as long as the file has an
   * error to tell: the fit keeps the paper under it, unless it is so tall
   * (a compile error with its excerpt) that what is left would be no fit.
   */
  private clear(): void {
    const ground = this.ground.getBoundingClientRect();
    const page = this.root.parentElement;
    let reach = 0;
    if (ground.width > 0) {
      for (const panel of page?.querySelectorAll<HTMLElement>('[data-rail-panel]') ?? []) {
        const rect = panel.getBoundingClientRect();
        if (rect.width > 0 && rect.left < ground.right && rect.right > ground.left) {
          reach = Math.max(reach, rect.right - ground.left + PANEL_AIR_PX);
        }
      }
    }
    const left = reach > ground.width / 2 ? 0 : Math.round(reach);
    const margin = left > 0 ? `${left}px` : '';
    if (this.host.style.marginLeft !== margin) {
      this.host.style.marginLeft = margin;
    }

    const banner = this.banner ?? page?.querySelector<HTMLElement>(BANNER) ?? null;
    if (banner && !this.banner) {
      // It comes and goes, and grows with what it says, without the pane changing its size.
      this.banner = banner;
      this.resizes?.observe(banner);
    }
    const pane = this.host.getBoundingClientRect();
    let cover = 0;
    if (banner && pane.height > 0) {
      const rect = banner.getBoundingClientRect();
      if (rect.height > 0 && rect.left < pane.right && rect.right > pane.left && rect.bottom > pane.top && rect.top < pane.bottom) {
        cover = rect.bottom - pane.top + BANNER_AIR_PX;
      }
    }
    this.pane.setClearTop(cover > pane.height * 0.4 ? 0 : cover);

    // A dialog docked over the pane's right (a view's properties): the next
    // fit asked for keeps the paper beside it. Not one that takes half the
    // pane or more (a phone, where it is a sheet across the bottom).
    let dock = 0;
    if (pane.width > 0) {
      for (const dialog of this.root.ownerDocument.querySelectorAll<HTMLElement>(DOCKED_DIALOG)) {
        const rect = dialog.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && rect.left < pane.right && rect.right > pane.left && rect.bottom > pane.top && rect.top < pane.bottom) {
          dock = Math.max(dock, pane.right - rect.left + PANEL_AIR_PX);
        }
      }
    }
    this.pane.setClearRight(dock > pane.width / 2 ? 0 : dock);
  }
}
