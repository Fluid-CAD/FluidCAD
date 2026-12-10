import { applyFlatPattern, type FlatPatternView } from '../../api';
import type { EngineClient } from '../../engine-client';
import type { LiveHighlight, LiveHighlightEntry } from '../../scene/live-highlight';
import type { SubSelection } from '../../types';
import type { FlatRegion } from './flat-svg';
import { FlatViewPane } from './flat-view-pane';

/** The menu cell the pane is toggled from. */
export interface FlatViewCell {
  onClick?: () => void;
  setActive(active: boolean): void;
}

/** What the service needs of the page around it. */
export type FlatViewHost = {
  /** The full-size element the scene and its chrome are in (`#fluidcad-viewer`). */
  container: HTMLElement;
  /** The element the 3D scene renders into (`#fluidcad-scene`). */
  scene: HTMLElement;
  client: EngineClient;
  /** The model's own highlight, drawn again after every render. */
  highlight: LiveHighlight;
  /** Whether the scene on screen is a part file (an assembly has no flat pane). */
  isPartScene: () => boolean;
  /** The workspace root the layout is remembered for; null when unknown. */
  workspaceKey: () => Promise<string | null>;
  /** The flat pane's Export: the export dialog on Flat pattern, for this part. */
  onExport: (view: FlatPatternView | null) => void;
  /** Told when the Set pick arms or ends, so other tools step aside. */
  onPickingChange?: () => void;
  /** Writes the face on the bench (`flatPattern(face)`); the server's apply route by default. */
  writeFixedFace?: typeof applyFlatPattern;
  /**
   * Frames the model in the scene again, as Fit to view does, clear of the
   * `coverLeft` px of the scene's left edge a side panel lies over: the pane
   * opened, closed or was resized.
   */
  refitModel?: (coverLeft: number) => void;
};

/** What is remembered per workspace. */
type FlatViewMemory = { open: boolean; ratio: number; stackedRatio: number; extents: boolean; collapsed: boolean };

const MEMORY_PREFIX = 'fluidcad.flatView:';
/** Air a refit leaves between the side panel and the model, in px. */
const SIDE_PANEL_AIR_PX = 12;

/** Narrower than this the panes stack: the model on top, the flat below. */
export const STACK_BELOW_PX = 1100;
/** The splitter's thickness. */
const SPLITTER_PX = 6;
/** The model's share of the width side by side, and of the height stacked. */
const DEFAULTS: FlatViewMemory = { open: false, ratio: 0.55, stackedRatio: 0.58, extents: true, collapsed: false };
/** How far the splitter goes either way: neither pane gets less than this share. */
const MIN_SHARE = 0.22;

/** The colours the model is lit in from the flat. */
const LIT = '#4DA5DF';
const ERROR = '#e5484d';

/**
 * The split view of a sheet metal part (step 15): the model on the left, its
 * flat pattern on the right, seen from above with the fixed face on the
 * bench, the bend table docked under the flat. On a window narrower than
 * {@link STACK_BELOW_PX} the flat goes under the model, the table beside it.
 * The splitter between them is dragged; where it sits, whether the pane is
 * open, the extents and the table's fold are remembered per workspace.
 *
 * Everything shown comes from the engine (`GET /api/flat-pattern`), asked
 * again after every render. A wall or bend under the pointer in the flat or
 * in the table lights its faces in the model, and a face under the pointer
 * in the model lights its wall or bend in the flat. A part that cannot be
 * unfolded shows why, the faces in the way lit in the model.
 *
 * "Set" arms a pick: the face clicked in the model lies on the bench and its
 * wall stays fixed — the server writes `flatPattern(<face>)` at the end of the
 * part (replacing the part's statement when it has one).
 */
export class FlatViewService {
  readonly pane: FlatViewPane;
  private readonly splitter: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private open = false;
  private armed = false;
  private views: FlatPatternView[] = [];
  private shapeId: string | null = null;
  private memory: FlatViewMemory = { ...DEFAULTS };
  private memoryKey: string | null = null;
  private fetchAbort: AbortController | null = null;
  private modelRegion: FlatRegion | null = null;
  private flatRegion: FlatRegion | null = null;
  private stacked = false;
  private dragging: { pointer: number; moved: boolean } | null = null;
  private refitFrame = 0;
  private readonly onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && this.armed) {
      event.preventDefault();
      event.stopPropagation();
      this.cancelPick();
    }
  };

  constructor(private readonly cell: FlatViewCell, private readonly host: FlatViewHost) {
    this.pane = new FlatViewPane(host.container, {
      onClose: () => this.setOpen(false),
      onSet: () => (this.armed ? this.cancelPick() : this.armPick()),
      onCancelSet: () => this.cancelPick(),
      onExport: () => host.onExport(this.pane.current),
      onToggleExtents: (on) => this.remember({ extents: on }),
      onHover: (region) => this.hoverFlat(region),
      onSelectPart: (shapeId) => {
        this.shapeId = shapeId;
        this.pane.setData(this.views, shapeId);
        this.drawModelHighlight();
      },
      onTableCollapsed: (collapsed) => this.remember({ collapsed }),
    });
    this.splitter = document.createElement('div');
    this.splitter.dataset.ref = 'flat-splitter';
    this.splitter.className = 'absolute z-[91] hidden bg-base-content/10 hover:bg-primary/40 transition-colors';
    this.splitter.title = 'Drag to share the room between the model and the flat';
    host.container.appendChild(this.splitter);
    this.hint = document.createElement('div');
    this.hint.dataset.ref = 'flat-pick-hint';
    this.hint.className = 'absolute top-[calc(var(--fluidcad-chrome-top,104px)+12px)] z-[150] hidden -translate-x-1/2 '
      + 'panel-bg border border-primary/40 rounded-full px-4 py-1.5 text-xs text-base-content/85 shadow pointer-events-none';
    this.hint.textContent = 'Click the face that lies on the bench · Esc to cancel';
    host.container.appendChild(this.hint);
    this.bindSplitter();
    cell.onClick = () => this.setOpen(!this.open);
    window.addEventListener('resize', () => this.layout());
    void this.restore();
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** The Set pick owns the viewport's clicks while armed. */
  get isPicking(): boolean {
    return this.armed;
  }

  setOpen(open: boolean): void {
    if (open === this.open) {
      return;
    }
    if (open && !this.host.isPartScene()) {
      return;
    }
    this.open = open;
    this.cell.setActive(open);
    if (!open) {
      this.cancelPick();
      this.pane.hide();
      this.splitter.classList.add('hidden');
      this.host.highlight.draw([]);
      this.modelRegion = null;
      this.flatRegion = null;
    } else {
      this.pane.setExtents(this.memory.extents);
      this.pane.setTableCollapsed(this.memory.collapsed);
      this.pane.show();
      this.splitter.classList.remove('hidden');
      void this.refresh();
    }
    this.layout();
    this.refitModel();
    this.remember({ open });
  }

  /** After every render: ask again for what the pane shows, and light the model again (the render dropped it). */
  handleSceneRendered(): void {
    if (!this.host.isPartScene()) {
      if (this.open) {
        this.setOpen(false);
      }
      return;
    }
    if (this.open) {
      void this.refresh();
    } else if (this.memory.open && this.memoryKey !== null) {
      // Left open in this workspace: it opens again with the first part on screen.
      this.setOpen(true);
    }
  }

  /** A face under the pointer in the model: its wall or bend lit in the flat. */
  handleModelHover(shapeId: string | null, sub: SubSelection | null): void {
    if (!this.open) {
      return;
    }
    const view = this.pane.current;
    let region: FlatRegion | null = null;
    if (view && shapeId === view.shapeId && sub?.type === 'face') {
      region = FlatViewService.regionOfFace(view, sub.index);
    }
    this.modelRegion = region;
    this.pane.setHighlight(this.flatRegion ?? region);
  }

  /**
   * A click while the Set pick is armed: a face of a wall of a sheet metal
   * part is written as the face on the bench; a bend's face, a face on the
   * thickness or one of another body says why and stays armed.
   */
  handleClick(shapeId: string | null, sub: SubSelection | null): void {
    if (!this.armed) {
      return;
    }
    if (!shapeId || sub?.type !== 'face') {
      this.pane.setMessage('Click a face: the face of a wall that lies on the bench.');
      return;
    }
    const view = this.views.find(candidate => candidate.shapeId === shapeId);
    if (!view) {
      this.pane.setMessage('That face is not on a sheet metal part.');
      return;
    }
    const region = FlatViewService.regionOfFace(view, sub.index);
    if (region?.kind === 'bend') {
      this.pane.setMessage('That face is a bend, not a flat wall: pick a flat face of a wall.');
      return;
    }
    if (!region && !view.error) {
      this.pane.setMessage('That face is on the thickness of the sheet: pick one of the two faces of a wall.');
      return;
    }
    void this.writeFixedFace(view, sub.index);
  }

  /** The wall or bend a face of the folded part belongs to; null for a face on the thickness. */
  static regionOfFace(view: FlatPatternView, index: number): FlatRegion | null {
    const wall = view.walls.find(candidate => candidate.faces.includes(index));
    if (wall) {
      return { kind: 'wall', id: wall.id };
    }
    const bend = view.bends.find(candidate => candidate.faces.includes(index));
    return bend ? { kind: 'bend', id: bend.id } : null;
  }

  /** The faces of the folded part a region of the flat is. */
  static facesOf(view: FlatPatternView, region: FlatRegion): number[] {
    const found = region.kind === 'wall'
      ? view.walls.find(wall => wall.id === region.id)
      : view.bends.find(bend => bend.id === region.id);
    return found?.faces ?? [];
  }

  // -------------------------------------------------------------------------

  private armPick(): void {
    if (this.armed) {
      return;
    }
    this.armed = true;
    this.pane.setArmed(true);
    this.pane.setMessage(null);
    this.hint.classList.remove('hidden');
    this.positionHint();
    window.addEventListener('keydown', this.onKey, true);
    this.host.onPickingChange?.();
  }

  private cancelPick(): void {
    if (!this.armed) {
      return;
    }
    this.armed = false;
    this.pane.setArmed(false);
    this.hint.classList.add('hidden');
    window.removeEventListener('keydown', this.onKey, true);
    this.host.onPickingChange?.();
  }

  private async writeFixedFace(view: FlatPatternView, index: number): Promise<void> {
    const statement = view.fixed.explicit ? view.fixed.statement : null;
    this.cancelPick();
    this.pane.setMessage(null);
    try {
      const response = await (this.host.writeFixedFace ?? applyFlatPattern)({
        face: { shapeId: view.shapeId, sub: { type: 'face', index } },
        replace: statement ? { line: statement.line, column: statement.column } : null,
      });
      if (!response.success) {
        this.pane.setMessage(response.reason ?? 'The fixed face could not be written.');
      }
    } catch (err: any) {
      this.pane.setMessage(err?.message ?? String(err));
    }
  }

  private async refresh(): Promise<void> {
    const client = this.host.client;
    if (!client.getFlatPatterns) {
      this.views = [];
      this.pane.setData([], null);
      return;
    }
    this.fetchAbort?.abort();
    const abort = new AbortController();
    this.fetchAbort = abort;
    const views = await client.getFlatPatterns(abort.signal);
    if (abort.signal.aborted || !this.open) {
      return;
    }
    this.fetchAbort = null;
    this.views = views ?? [];
    if (!this.views.some(view => view.shapeId === this.shapeId)) {
      // The part on screen was rebuilt under a new id: keep the same part by its label.
      const before = this.pane.current;
      this.shapeId = this.views.find(view => before && view.label === before.label)?.shapeId ?? this.views[0]?.shapeId ?? null;
    }
    this.pane.setData(this.views, this.shapeId);
    // A render drops the model's hover without saying so: nothing stays lit
    // until the pointer moves again, in either pane.
    this.modelRegion = null;
    this.flatRegion = null;
    this.pane.setHighlight(null);
    this.drawModelHighlight();
  }

  private hoverFlat(region: FlatRegion | null): void {
    this.flatRegion = region;
    this.pane.setHighlight(region ?? this.modelRegion);
    this.drawModelHighlight();
  }

  /** The model's light: the region hovered in the flat, else a part's error faces. */
  private drawModelHighlight(): void {
    const view = this.pane.current;
    if (!this.open || !view) {
      this.host.highlight.draw([]);
      return;
    }
    let entries: LiveHighlightEntry[] = [];
    if (view.error) {
      entries = view.error.faces.map(index => ({ shapeId: view.shapeId, kind: 'face' as const, index, color: ERROR }));
    } else if (this.flatRegion) {
      entries = FlatViewService.facesOf(view, this.flatRegion).map(index => ({ shapeId: view.shapeId, kind: 'face' as const, index, color: LIT }));
    }
    this.host.highlight.draw(entries);
  }

  // -------------------------------------------------------------------------
  // Layout

  /**
   * Seat the panes: side by side, the flat taking what the model leaves of
   * the width right of the scene's left gutter; stacked under a narrow
   * window, the flat taking the bottom of the height. The scene shrinks by
   * `--fluidcad-scene-right` / `--fluidcad-scene-bottom`, which the scene and
   * the chrome hung on its right and bottom edges read.
   */
  layout(): void {
    const style = this.host.container.style;
    if (!this.open) {
      style.removeProperty('--fluidcad-scene-right');
      style.removeProperty('--fluidcad-scene-bottom');
      return;
    }
    const containerRect = this.host.container.getBoundingClientRect();
    const sceneRect = this.host.scene.getBoundingClientRect();
    const left = Math.max(0, sceneRect.left - containerRect.left);
    const top = Math.max(0, sceneRect.top - containerRect.top);
    const width = containerRect.width;
    const height = containerRect.height;
    this.stacked = width < STACK_BELOW_PX;
    this.pane.setStacked(this.stacked);
    const pane = this.pane.root.style;
    const splitter = this.splitter.style;
    if (!this.stacked) {
      const room = Math.max(0, width - left);
      const paneWidth = Math.round(room * (1 - this.memory.ratio));
      style.setProperty('--fluidcad-scene-right', `${paneWidth + SPLITTER_PX}px`);
      style.removeProperty('--fluidcad-scene-bottom');
      Object.assign(pane, { top: `${top}px`, right: '0px', bottom: '0px', left: '', width: `${paneWidth}px`, height: '' });
      Object.assign(splitter, { top: `${top}px`, bottom: '0px', right: `${paneWidth}px`, left: '', width: `${SPLITTER_PX}px`, height: '', cursor: 'col-resize' });
      this.pane.root.classList.add('border-l');
      this.pane.root.classList.remove('border-t');
    } else {
      const room = Math.max(0, height - top);
      const paneHeight = Math.round(room * (1 - this.memory.stackedRatio));
      style.setProperty('--fluidcad-scene-bottom', `${paneHeight + SPLITTER_PX}px`);
      style.removeProperty('--fluidcad-scene-right');
      Object.assign(pane, { top: '', right: '0px', bottom: '0px', left: `${left}px`, width: '', height: `${paneHeight}px` });
      Object.assign(splitter, { top: '', bottom: `${paneHeight}px`, right: '0px', left: `${left}px`, width: '', height: `${SPLITTER_PX}px`, cursor: 'row-resize' });
      this.pane.root.classList.add('border-t');
      this.pane.root.classList.remove('border-l');
    }
    this.positionHint();
    // The scene's size changes with the variables; the pane draws once it has its own.
    requestAnimationFrame(() => this.pane.relayout());
  }

  /**
   * Frame the model in the room the pane leaves it, two frames on: the scene
   * takes its new size from the layout's variables and the canvas follows it
   * a frame later, and a fit solved before that would frame the old size.
   * Only on the edges — the pane opening or closing, the splitter let go —
   * never on a render.
   */
  private refitModel(): void {
    if (!this.host.refitModel) {
      return;
    }
    cancelAnimationFrame(this.refitFrame);
    this.refitFrame = requestAnimationFrame(() => {
      this.refitFrame = requestAnimationFrame(() => {
        this.refitFrame = 0;
        this.host.refitModel?.(this.sidePanelCover());
      });
    });
  }

  /**
   * How far into the scene, from its left edge, the History (or Parts) panel
   * reaches, with a little air: the room a refit leaves it. 0 when none shows.
   */
  sidePanelCover(): number {
    const sceneRect = this.host.scene.getBoundingClientRect();
    let cover = 0;
    for (const panel of this.host.container.querySelectorAll<HTMLElement>('[data-rail-panel]')) {
      if (panel.classList.contains('hidden') || panel.getClientRects().length === 0) {
        continue;
      }
      cover = Math.max(cover, panel.getBoundingClientRect().right - sceneRect.left + SIDE_PANEL_AIR_PX);
    }
    return Math.max(0, Math.round(cover));
  }

  private positionHint(): void {
    const containerRect = this.host.container.getBoundingClientRect();
    const sceneRect = this.host.scene.getBoundingClientRect();
    this.hint.style.left = `${sceneRect.left - containerRect.left + sceneRect.width / 2}px`;
  }

  private bindSplitter(): void {
    this.splitter.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      this.dragging = { pointer: event.pointerId, moved: false };
      this.splitter.setPointerCapture?.(event.pointerId);
    });
    this.splitter.addEventListener('pointermove', (event) => {
      if (!this.dragging) {
        return;
      }
      const containerRect = this.host.container.getBoundingClientRect();
      const sceneRect = this.host.scene.getBoundingClientRect();
      if (!this.stacked) {
        const left = sceneRect.left;
        const room = containerRect.right - left;
        const ratio = (event.clientX - left) / room;
        this.memory.ratio = Math.min(1 - MIN_SHARE, Math.max(MIN_SHARE, ratio));
      } else {
        const top = sceneRect.top;
        const room = containerRect.bottom - top;
        const ratio = (event.clientY - top) / room;
        this.memory.stackedRatio = Math.min(1 - MIN_SHARE, Math.max(MIN_SHARE, ratio));
      }
      this.dragging.moved = true;
      this.layout();
    });
    const release = (event: PointerEvent) => {
      if (this.dragging?.pointer === event.pointerId) {
        this.splitter.releasePointerCapture?.(event.pointerId);
        const moved = this.dragging.moved;
        this.dragging = null;
        this.remember({});
        if (moved) {
          this.refitModel();
        }
      }
    };
    this.splitter.addEventListener('pointerup', release);
    this.splitter.addEventListener('pointercancel', release);
  }

  // -------------------------------------------------------------------------
  // Memory

  private async restore(): Promise<void> {
    const key = await this.host.workspaceKey().catch(() => null);
    this.memoryKey = MEMORY_PREFIX + (key ?? 'default');
    try {
      const raw = globalThis.localStorage?.getItem(this.memoryKey);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<FlatViewMemory>;
        this.memory = {
          open: saved.open === true,
          ratio: FlatViewService.share(saved.ratio, DEFAULTS.ratio),
          stackedRatio: FlatViewService.share(saved.stackedRatio, DEFAULTS.stackedRatio),
          extents: saved.extents !== false,
          collapsed: saved.collapsed === true,
        };
      }
    } catch {
      this.memory = { ...DEFAULTS };
    }
    this.pane.setExtents(this.memory.extents);
    this.pane.setTableCollapsed(this.memory.collapsed);
    if (this.memory.open && !this.open && this.host.isPartScene()) {
      this.setOpen(true);
    }
  }

  private remember(change: Partial<FlatViewMemory>): void {
    this.memory = { ...this.memory, ...change };
    if (!this.memoryKey) {
      return;
    }
    try {
      globalThis.localStorage?.setItem(this.memoryKey, JSON.stringify(this.memory));
    } catch {
      // A browser that keeps nothing: the layout is not remembered.
    }
  }

  private static share(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(1 - MIN_SHARE, Math.max(MIN_SHARE, value)) : fallback;
  }
}
