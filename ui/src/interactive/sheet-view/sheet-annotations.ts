import type {
  DrawingAnnotationPropertyChanges,
  DrawingAnnotationResult,
  DrawingDimensionKind,
  DrawingDimensionOrientation,
  DrawingPickAnchor,
  DrawingRowLocation,
  InsertDrawingCenterlineRequest,
  InsertDrawingDimensionRequest,
  InsertDrawingNoteRequest,
  ReattachDrawingAnnotationRequest,
  ResolveDrawingPicksRequest,
  ResolveDrawingPicksResult,
} from '../../api';
import { DimensionFrames } from '../../../../lib/drafting/dimension-frame';
import { ViewMapping, type ViewPlacement } from '../../../../lib/drafting/view-mapping';
import { DimensionInference } from '../../../../lib/drafting/dimension-inference';
import type { DimensionStyle } from '../../../../lib/dist/io/drawing/sheet-style';
import { AnnotationRows } from './annotation-rows';
import type { DrawingRow } from './drawing-payload';
import { SheetLabels, type OverlayShape } from './sheet-labels';
import { SheetPicking, type SheetHit } from './sheet-picking';
import type { PaperPoint } from './view-drag';

/** The annotation tools of the sheet's toolbar, by their button. */
export type AnnotationToolId = 'dimension' | 'centerline' | 'note';

/** The server's annotation routes, as the tools call them (`api/drawing-edits.ts`). */
export type AnnotationsApi = {
  resolveDrawingPicks(request: ResolveDrawingPicksRequest): Promise<ResolveDrawingPicksResult>;
  insertDrawingDimension(request: InsertDrawingDimensionRequest): Promise<DrawingAnnotationResult>;
  insertDrawingCenterline(request: InsertDrawingCenterlineRequest): Promise<DrawingAnnotationResult>;
  insertDrawingNote(request: InsertDrawingNoteRequest): Promise<DrawingAnnotationResult>;
  setDrawingAnnotationProperties(location: DrawingRowLocation, set: DrawingAnnotationPropertyChanges): Promise<DrawingAnnotationResult>;
  reattachDrawingAnnotation(request: ReattachDrawingAnnotationRequest): Promise<DrawingAnnotationResult>;
};

/** The drawing on screen, as the tools read it and steer it (`DrawingMode`). */
export type AnnotationsDrawing = {
  readonly active: boolean;
  readonly renders: number;
  readonly rows: readonly DrawingRow[];
  readonly picked: DrawingRow | null;
  readonly sheetRow: DrawingRow | null;
  row(rowId: string): DrawingRow | null;
  /** The references a row's statement is written with, as the render states them; none when it does not. */
  statedReferences(rowId: string): string[];
  keepSelection(line: number, since: number): void;
  pickView(rowId: string | null): void;
};

/** The sheet pane, as the tools use it (`SheetPane`). */
export type AnnotationsPane = {
  readonly armed: 'insert' | 'projected' | 'pick' | null;
  readonly dimensionStyle: DimensionStyle;
  armPick(options: { hint: string; snaps?: boolean }): void;
  setPickHint(hint: string): void;
  setPicked(hits: readonly SheetHit[]): void;
  setPreview(shapes: readonly OverlayShape[]): void;
  placement(viewId: string): ViewPlacement | null;
  disarm(): void;
  focus(): void;
  resetPreview(): void;
};

/** The annotation properties panel (`AnnotationPropertiesPanel`). */
export type AnnotationsPanel = {
  show(row: DrawingRow, viewName: string): void;
  hide(): void;
  setBusy(busy: boolean): void;
  setMessage(text: string | null): void;
};

export type SheetAnnotationsDeps = {
  api: AnnotationsApi;
  drawing: AnnotationsDrawing;
  pane(): AnnotationsPane;
  panel: AnnotationsPanel;
  /** Ask for a note's text at a place of the window; null when it is called off. */
  askNote(at: { clientX: number; clientY: number }): Promise<string | null>;
  /** The existing rename of a row's statement (`.name('…')`). */
  rename(location: NonNullable<DrawingRow['sourceLocation']>, name: string): void;
  /** A refusal, and what an edit did beside what was asked. */
  toast(message: string): void;
  /** A tool's button is down or up. */
  setToolPressed(tool: AnnotationToolId, pressed: boolean): void;
};

/** What the dimension tool has of its picks: what each is in its view, and the view. */
type Resolved = { anchors: DrawingPickAnchor[]; viewId: string; location: DrawingRowLocation };

/** The dimension the cursor carries: what the picks make with the cursor where it is, and where its value would stand. */
export type CarriedDimension = {
  kind: DrawingDimensionKind;
  orientation: DrawingDimensionOrientation | null;
  supplement: boolean;
  value: number;
  labelAt: [number, number];
};

type Tool =
  | { kind: 'dimension'; picks: SheetHit[]; resolved: Resolved | null; carried: CarriedDimension | null; cursor: { at: PaperPoint; snap: boolean } | null }
  | { kind: 'centerline'; picks: SheetHit[] }
  /** `from`: where the leader starts, once the first click landed on geometry. `asking`: the text is being typed. */
  | { kind: 'note'; pick: SheetHit | null; from: PaperPoint | null; asking: boolean }
  /** `index`: which of the statement's `count` references the pick replaces. */
  | { kind: 'reattach'; line: number; filePath: string; name: string; count: number; index: 0 | 1 };

const ORDINALS = ['first', 'second'] as const;

/**
 * The annotation tools of a sheet, between the pane and the server
 * (docs/tech-drawings-plan.md, Phase 3): the one dimension tool, the
 * centerline and center mark tool, the note tool, re-attaching a dangling
 * annotation, a dragged value, and the annotation's properties panel. As
 * with the views (`SheetEdits`) each gesture is one request and one step of
 * the editor's history, and nothing is drawn from here but what the cursor
 * carries: the render that follows the edit shows it.
 *
 * The dimension tool picks below the views ({@link SheetPane.armPick}). A
 * pick is resolved by the server into what it is in its view (its anchor)
 * and whether a reference can be written of it; from the anchors the
 * dimension is inferred here as the cursor moves, by the rule the server
 * writes with (`DimensionInference`): one circle a diameter, an arc a
 * radius, a line its length, two points across, up or along the paper by
 * where the cursor is, two crossing lines the angle of the sector the
 * cursor is in. Its frame is worked out by the build's rules
 * (`DimensionFrames`), so the value under the cursor is where the written
 * `.labelAt()` puts it. A click on the paper — any click once two picks are
 * taken — writes it. Escape takes the last pick back, then puts the tool
 * down; the tool stays armed after each dimension.
 */
export class SheetAnnotations {
  private tool: Tool | null = null;
  /** Counts what the tools ask the server: an answer to an earlier question is dropped. */
  private asked = 0;
  private busy = false;
  /** The render the tool's picks are of. */
  private renders = -1;

  constructor(private readonly deps: SheetAnnotationsDeps) {}

  /** The tool armed, by its kind; null for none. */
  get armed(): Tool['kind'] | null {
    return this.tool?.kind ?? null;
  }

  // --- what is on screen changed -------------------------------------------

  /**
   * A render, another sheet or another row picked (`DrawingModeDeps.changed`):
   * the panel shows the picked annotation, and an armed tool starts over on
   * the curves as they are now.
   */
  changed(): void {
    const { drawing, panel } = this.deps;
    if (!drawing.active) {
      this.cancelTool();
      panel.hide();
      return;
    }
    const tool = this.tool;
    if (tool && drawing.renders !== this.renders) {
      this.renders = drawing.renders;
      this.asked++;
      if (tool.kind === 'reattach') {
        // Healed, or gone: there is nothing left to attach.
        const row = drawing.rows.find(candidate => candidate.sourceLocation?.line === tool.line && AnnotationRows.dangling(candidate));
        if (!row) {
          this.cancelTool();
        }
      } else {
        // The curves are the new render's: a pick of the one before names none of them.
        this.restart(tool);
      }
    }
    this.showPanel();
  }

  private showPanel(): void {
    const { drawing, panel } = this.deps;
    const picked = drawing.picked;
    // While a tool has the pane the sheet is to be clicked on, all of it: the panel is out of the way.
    if (!picked || !AnnotationRows.is(picked) || this.deps.pane().armed !== null) {
      panel.hide();
      return;
    }
    const view = AnnotationRows.viewOf(picked);
    panel.show(picked, (view === null ? null : drawing.row(view)?.name) ?? '');
  }

  // --- the tools' buttons --------------------------------------------------

  /** A tool's button: arm it, or put it down when it is the one armed. */
  toggle(id: AnnotationToolId): void {
    if (this.tool?.kind === id) {
      this.cancelTool();
      return;
    }
    if (!this.deps.drawing.sheetRow) {
      this.deps.toast('This drawing has no sheet to annotate: add one in the Sheets list first.');
      return;
    }
    this.cancelTool();
    this.arm(id === 'dimension' ? { kind: 'dimension', picks: [], resolved: null, carried: null, cursor: null }
      : id === 'centerline' ? { kind: 'centerline', picks: [] }
      : { kind: 'note', pick: null, from: null, asking: false });
    this.deps.setToolPressed(id, true);
  }

  /**
   * Re-attach a dangling annotation (its row's menu, its panel's button):
   * the tool waits for a pick, which is written in place of the reference
   * that names nothing any more — the first of two that the row's reason
   * names, Tab for the other.
   */
  reattach(rowId: string): void {
    const row = this.deps.drawing.row(rowId);
    if (!row?.sourceLocation || !AnnotationRows.dangling(row)) {
      return;
    }
    this.cancelTool();
    const references = this.deps.drawing.statedReferences(rowId);
    const broken = SheetAnnotations.brokenReference(references, row.message ?? '');
    this.deps.drawing.pickView(rowId);
    this.arm({
      kind: 'reattach',
      line: row.sourceLocation.line,
      filePath: row.sourceLocation.filePath,
      name: row.name,
      count: Math.max(1, Math.min(2, references.length)),
      index: broken === 1 ? 1 : 0,
    });
  }

  /**
   * Which of a statement's references its row's reason is about: the first
   * the reason quotes, or whose feature it names; 0 when it tells of none.
   */
  static brokenReference(references: readonly string[], reason: string): number {
    const found = references.findIndex((reference) => {
      if (reason.includes(reference)) {
        return true;
      }
      const feature = /feature\('((?:[^'\\]|\\.)*)'\)/.exec(reference)?.[1];
      return feature !== undefined && (reason.includes(`feature '${feature}'`) || reason.includes(`feature('${feature}')`));
    });
    return found < 0 ? 0 : found;
  }

  private arm(tool: Tool): void {
    this.tool = tool;
    this.renders = this.deps.drawing.renders;
    this.deps.panel.hide();
    const pane = this.deps.pane();
    pane.armPick({ hint: this.hint(), snaps: true });
    pane.focus();
  }

  /** The tool as it was armed: no pick, nothing carried. */
  private restart(tool: Exclude<Tool, { kind: 'reattach' }>): void {
    if (tool.kind === 'dimension') {
      this.tool = { kind: 'dimension', picks: [], resolved: null, carried: null, cursor: tool.cursor };
    } else if (tool.kind === 'centerline') {
      this.tool = { kind: 'centerline', picks: [] };
    } else if (!tool.asking) {
      this.tool = { kind: 'note', pick: null, from: null, asking: false };
    }
    const pane = this.deps.pane();
    pane.setPicked([]);
    pane.setPreview([]);
    pane.setPickHint(this.hint());
  }

  /** No tool has the pane: its button is up, and the picked annotation's panel is back. */
  cancelTool(): void {
    const tool = this.tool;
    if (!tool) {
      return;
    }
    this.tool = null;
    this.asked++;
    this.deps.pane().disarm();
    for (const id of ['dimension', 'centerline', 'note'] as const) {
      this.deps.setToolPressed(id, false);
    }
    if (this.deps.drawing.active) {
      this.showPanel();
    }
  }

  /** Escape with a tool armed: the last pick is taken back; with none, the tool is put down. */
  escape(): void {
    const tool = this.tool;
    if (!tool) {
      return;
    }
    const pane = this.deps.pane();
    if (tool.kind === 'dimension' && tool.picks.length > 0) {
      const picks = tool.picks.slice(0, -1);
      this.restart(tool);
      if (picks.length > 0 && this.tool?.kind === 'dimension') {
        // Back to the one pick: what it is alone is asked again.
        void this.take(this.tool, picks[0]);
      }
      return;
    }
    if (tool.kind === 'centerline' && tool.picks.length > 0) {
      this.restart(tool);
      return;
    }
    if (tool.kind === 'note' && tool.pick && !tool.asking) {
      this.restart(tool);
      return;
    }
    pane.setPreview([]);
    this.cancelTool();
  }

  /** Tab with a tool armed: re-attaching the other of two references. */
  next(): void {
    const tool = this.tool;
    if (tool?.kind === 'reattach' && tool.count > 1) {
      tool.index = tool.index === 0 ? 1 : 0;
      this.deps.pane().setPickHint(this.hint());
    }
  }

  private hint(): string {
    const tool = this.tool;
    if (!tool) {
      return '';
    }
    switch (tool.kind) {
      case 'dimension':
        return tool.picks.length === 0 ? 'Dimension: click an edge, a circle or a point of a view · Esc to finish'
          : tool.picks.length === 1 ? 'Click on the sheet to place the dimension, or pick a second edge or point · Esc to go back'
          : 'Click on the sheet to place the dimension · Esc to go back';
      case 'centerline':
        return tool.picks.length === 0 ? 'Center mark: click a circle · Centerline: click a cylinder\'s outline, or two edges or points · Esc to finish'
          : 'Click the second edge or point the centerline runs between · Esc to go back';
      case 'note':
        return tool.pick ? 'Click where the note goes · Esc to go back'
          : 'Note: click on the sheet to write one, or first on an edge for a note with a leader · Esc to finish';
      case 'reattach':
        return `Re-attach ${tool.name}: click what its ${tool.count > 1 ? `${ORDINALS[tool.index]} reference` : 'reference'} is to name now`
          + `${tool.count > 1 ? ' · Tab for the other one' : ''} · Esc to cancel`;
    }
  }

  // --- the pane's pointer --------------------------------------------------

  /** The pointer moved with a tool armed. */
  pickMove(_hit: SheetHit | null, cursor: PaperPoint, options: { snap: boolean }): void {
    const tool = this.tool;
    if (tool?.kind === 'dimension') {
      tool.cursor = { at: cursor, snap: options.snap };
      this.carry(tool);
    } else if (tool?.kind === 'note' && tool.from && !tool.asking) {
      // The leader to be: from what was picked to where the text would start.
      this.deps.pane().setPreview([{ kind: 'line', a: [tool.from.x, tool.from.y], b: [cursor.x, cursor.y] }]);
    }
  }

  /** A click with a tool armed: on a curve of a view, or on none. */
  async pickClick(hit: SheetHit | null, cursor: PaperPoint, options: { snap: boolean; clientX: number; clientY: number }): Promise<void> {
    const tool = this.tool;
    if (!tool || this.busy) {
      return;
    }
    switch (tool.kind) {
      case 'dimension': {
        tool.cursor = { at: cursor, snap: options.snap };
        const again = hit !== null && tool.picks.some(pick => SheetPicking.same(pick, hit));
        if (hit && tool.picks.length < 2 && !again) {
          if (tool.picks.length === 1 && hit.viewId !== tool.picks[0].viewId) {
            this.deps.toast('Both ends of a dimension are in one view: pick the second in the view of the first.');
            return;
          }
          await this.take(tool, hit);
          return;
        }
        this.carry(tool);
        await this.place(tool);
        return;
      }
      case 'centerline':
        if (hit) {
          await this.centerline(tool, hit);
        }
        return;
      case 'note':
        await this.note(tool, hit, cursor, options);
        return;
      case 'reattach':
        if (hit) {
          await this.attach(tool, hit);
        }
        return;
    }
  }

  // --- the dimension tool --------------------------------------------------

  /** Take `hit` as the tool's next pick, once the server says what the picks are in their view. */
  private async take(tool: Extract<Tool, { kind: 'dimension' }>, hit: SheetHit): Promise<void> {
    const location = this.viewLocation(hit.viewId);
    if (!location) {
      return;
    }
    const picks = [...tool.picks, hit];
    const asked = ++this.asked;
    const answer = await this.deps.api.resolveDrawingPicks({ view: location, picks: picks.map(pick => SheetPicking.pickOf(pick)) });
    if (asked !== this.asked || this.tool?.kind !== 'dimension') {
      return;
    }
    // One reference for two picks is the two outline lines of one cylinder: the engine reads them as the cylinder, and its diameter.
    if (!answer.success || !answer.references || answer.references.length < 1 || answer.references.length > picks.length) {
      this.deps.toast(answer.reason ?? 'That cannot be dimensioned.');
      return;
    }
    const next: Extract<Tool, { kind: 'dimension' }> = {
      kind: 'dimension',
      picks,
      resolved: { anchors: answer.references.map(reference => reference.anchor), viewId: hit.viewId, location },
      carried: null,
      cursor: this.tool.cursor,
    };
    this.tool = next;
    const pane = this.deps.pane();
    pane.setPicked(picks);
    pane.setPickHint(this.hint());
    this.carry(next);
  }

  /**
   * The dimension `anchors` make with the cursor at `cursor`, both in the
   * view's own coordinates: the rule's answer (`DimensionInference`), with
   * the two things the cursor chooses beside the orientation between two
   * points — of two crossing lines, the sector it is in; of one line that
   * is neither level nor upright, whether its length is measured across,
   * up or along, as between its two ends.
   */
  static dimensionAt(anchors: readonly DrawingPickAnchor[], cursor: { x: number; y: number }): Omit<CarriedDimension, 'labelAt'> | { reason: string } {
    const given = [...anchors];
    const [first, second] = given;
    const supplement = second ? DimensionFrames.supplementAt(given, cursor) === true : false;
    const along = !second && first?.kind === 'line' ? DimensionInference.orientation(first.a, first.b, cursor) : 'aligned';
    const inferred = DimensionInference.of(given, cursor, null, along === 'aligned' ? null : along, supplement);
    if ('reason' in inferred) {
      return { reason: inferred.reason };
    }
    return { kind: inferred.kind, orientation: inferred.orientation, supplement: inferred.kind === 'angle' && supplement, value: inferred.value };
  }

  /** Draw the dimension the picks make with the cursor where it is, its value under the cursor. */
  private carry(tool: Extract<Tool, { kind: 'dimension' }>): void {
    const pane = this.deps.pane();
    tool.carried = null;
    const placement = tool.resolved ? pane.placement(tool.resolved.viewId) : null;
    if (!tool.resolved || !tool.cursor || !placement) {
      pane.setPreview([]);
      return;
    }
    const { at, snap } = tool.cursor;
    // Through the view's breaks: the cursor over a broken view is where the engine's rule says, not `(at - origin) / factor`.
    const local = ViewMapping.toDrawing(placement, at);
    const made = SheetAnnotations.dimensionAt(tool.resolved.anchors, local);
    const framed = 'reason' in made ? null : DimensionFrames.of(tool.resolved.anchors, made, placement);
    if ('reason' in made || !framed) {
      pane.setPreview([]);
      return;
    }
    const style = pane.dimensionStyle;
    const text = SheetLabels.valueText(made.kind, made.value, style);
    const labelAt = SheetLabels.written(SheetLabels.coordsForCenter(framed.frame, [at.x, at.y], style, SheetLabels.widthOf(text, style)), snap);
    tool.carried = { ...made, labelAt };
    pane.setPreview(SheetLabels.shapes(framed, labelAt, text, style));
  }

  /** Write the dimension the cursor carries. */
  private async place(tool: Extract<Tool, { kind: 'dimension' }>): Promise<void> {
    const { carried, resolved } = tool;
    if (!carried || !resolved) {
      if (resolved) {
        // One point alone: it waits for a second.
        this.deps.toast('One point measures nothing: pick a second point or an edge.');
      }
      return;
    }
    const done = await this.send(() => this.deps.api.insertDrawingDimension({
      view: resolved.location,
      picks: tool.picks.map(pick => SheetPicking.pickOf(pick)),
      kind: carried.kind,
      ...(carried.kind === 'linear' && carried.orientation ? { orientation: carried.orientation } : {}),
      ...(carried.supplement ? { supplement: true } : {}),
      labelAt: carried.labelAt,
    }), { refusal: 'Can\'t add the dimension' });
    if (done && this.tool?.kind === 'dimension') {
      this.restart(this.tool);
    }
  }

  // --- centerlines and center marks ----------------------------------------

  private async centerline(tool: Extract<Tool, { kind: 'centerline' }>, hit: SheetHit): Promise<void> {
    const location = this.viewLocation(hit.viewId);
    if (!location) {
      return;
    }
    const pane = this.deps.pane();
    const pick = SheetPicking.pickOf(hit);
    if (tool.picks.length === 0) {
      const round = !hit.snap && (hit.curve.kind === 'circle' || hit.curve.kind === 'arc');
      let alone = round;
      if (!round && !hit.snap) {
        // One line is a centerline by itself when it is a cylinder's outline: the server knows.
        const asked = ++this.asked;
        const answer = await this.deps.api.resolveDrawingPicks({ view: location, picks: [pick], kind: 'centerline' });
        if (asked !== this.asked || this.tool !== tool) {
          return;
        }
        alone = answer.success;
      }
      if (!alone) {
        tool.picks = [hit];
        pane.setPicked(tool.picks);
        pane.setPickHint(this.hint());
        return;
      }
      await this.send(() => this.deps.api.insertDrawingCenterline({ view: location, picks: [pick], ...(round ? {} : { kind: 'centerline' }) }),
        { refusal: round ? 'Can\'t add the center mark' : 'Can\'t add the centerline' });
      return;
    }
    const [first] = tool.picks;
    if (SheetPicking.same(first, hit)) {
      return;
    }
    if (hit.viewId !== first.viewId) {
      this.deps.toast('A centerline runs between two picks of one view: pick the second in the view of the first.');
      return;
    }
    const done = await this.send(() => this.deps.api.insertDrawingCenterline({ view: location, picks: [SheetPicking.pickOf(first), pick], kind: 'centerline' }),
      { refusal: 'Can\'t add the centerline' });
    if (done && this.tool?.kind === 'centerline') {
      this.restart(this.tool);
    }
  }

  // --- notes ---------------------------------------------------------------

  private async note(tool: Extract<Tool, { kind: 'note' }>, hit: SheetHit | null, cursor: PaperPoint, at: { clientX: number; clientY: number }): Promise<void> {
    if (tool.asking) {
      return;
    }
    const pane = this.deps.pane();
    if (hit && !tool.pick) {
      // The first click on geometry is what the leader points at; the next says where the text goes.
      tool.pick = hit;
      tool.from = hit.snap?.at ?? cursor;
      pane.setPicked([hit]);
      pane.setPickHint(this.hint());
      return;
    }
    const sheet = this.deps.drawing.sheetRow?.sourceLocation;
    const view = tool.pick ? this.viewLocation(tool.pick.viewId) : null;
    if (!sheet || (tool.pick && !view)) {
      return;
    }
    tool.asking = true;
    const text = await this.deps.askNote(at);
    if (this.tool !== tool) {
      return;
    }
    tool.asking = false;
    if (text === null || text.trim() === '') {
      pane.focus();
      return;
    }
    const where = SheetLabels.written([cursor.x, cursor.y], true);
    const done = await this.send(() => this.deps.api.insertDrawingNote(tool.pick
      ? { view: view!, pick: SheetPicking.pickOf(tool.pick), text, at: where }
      : { sheet: { filePath: sheet.filePath, line: sheet.line }, text, at: where }), { refusal: 'Can\'t add the note' });
    if (this.tool?.kind === 'note') {
      if (done) {
        this.restart(this.tool);
      }
      pane.focus();
    }
  }

  // --- re-attach -----------------------------------------------------------

  private async attach(tool: Extract<Tool, { kind: 'reattach' }>, hit: SheetHit): Promise<void> {
    const view = this.viewLocation(hit.viewId);
    if (!view) {
      return;
    }
    const since = this.deps.drawing.renders;
    const done = await this.send(() => this.deps.api.reattachDrawingAnnotation({
      sourceLocation: { filePath: tool.filePath, line: tool.line },
      index: tool.index,
      view,
      pick: SheetPicking.pickOf(hit),
    }), { refusal: `Can't re-attach ${tool.name}` });
    if (done) {
      this.cancelTool();
      this.deps.drawing.keepSelection(tool.line, since);
    }
  }

  // --- a dragged value, and the panel --------------------------------------

  /** A dimension's value was dropped: it stands at `labelAt` of its own frame now. */
  async moveLabel(rowId: string, labelAt: [number, number]): Promise<void> {
    const location = this.location(rowId);
    if (!location) {
      this.deps.pane().resetPreview();
      return;
    }
    await this.send(() => this.deps.api.setDrawingAnnotationProperties(location, { labelAt }), { select: true, refusal: 'Can\'t move the value' });
  }

  /** A note was dropped: its first line starts at `at` now. */
  async moveNote(rowId: string, at: [number, number]): Promise<void> {
    await this.moveLabel(rowId, at);
  }

  /** The panel changed one property of the picked annotation. */
  async setProperties(changes: DrawingAnnotationPropertyChanges): Promise<void> {
    const picked = this.deps.drawing.picked;
    const location = picked && AnnotationRows.is(picked) ? this.location(picked.id) : null;
    if (location) {
      await this.send(() => this.deps.api.setDrawingAnnotationProperties(location, changes), { select: true, panel: true });
    }
  }

  /** The picked annotation's name, through the rename every row has. */
  renamePicked(name: string): void {
    const picked = this.deps.drawing.picked;
    if (picked?.sourceLocation && AnnotationRows.is(picked)) {
      this.deps.rename(picked.sourceLocation, name);
    }
  }

  /** Re-attach the picked annotation (the panel's button). */
  reattachPicked(): void {
    const picked = this.deps.drawing.picked;
    if (picked) {
      this.reattach(picked.id);
    }
  }

  // -------------------------------------------------------------------------

  private location(rowId: string): DrawingRowLocation | null {
    const location = this.deps.drawing.row(rowId)?.sourceLocation;
    return location ? { filePath: location.filePath, line: location.line } : null;
  }

  private viewLocation(viewId: string): DrawingRowLocation | null {
    const row = this.deps.drawing.row(viewId);
    return row && AnnotationRows.isView(row) ? this.location(viewId) : null;
  }

  /**
   * Send one edit. One at a time: a second while the first is unanswered
   * is dropped. `select`: the statement the answer names is the picked row
   * after the render. A refusal is said under the panel (`panel`), or as
   * the page's notice in the server's words. A feature the edit named in
   * its part's file on the way is told, and one it could not name. Resolves
   * to whether the edit was taken.
   */
  private async send(
    request: () => Promise<DrawingAnnotationResult>,
    options: { select?: boolean; panel?: boolean; refusal?: string },
  ): Promise<boolean> {
    const { drawing, panel } = this.deps;
    if (this.busy) {
      this.deps.pane().resetPreview();
      return false;
    }
    this.busy = true;
    panel.setBusy(true);
    panel.setMessage(null);
    const since = drawing.renders;
    let result: DrawingAnnotationResult;
    try {
      result = await request();
    } finally {
      this.busy = false;
      panel.setBusy(false);
    }
    if (!result.success) {
      this.deps.pane().resetPreview();
      if (options.panel) {
        // The controls show the annotation as it is again, with why it stayed so.
        this.showPanel();
        panel.setMessage(result.reason ?? 'refused');
      } else {
        this.deps.toast(`${options.refusal ?? 'Can\'t edit the drawing'}: ${result.reason}`);
      }
      return false;
    }
    // One notice for all of it: the page shows one at a time.
    const told = [
      ...(result.named ?? []).map(named => `Named the feature “${named.name}” in the part's code, so the drawing keeps finding it.`),
      ...(result.unnamed ?? []).map(unnamed => `“${unnamed.name}” keeps its numbered name: ${unnamed.reason}.`),
    ];
    if (told.length > 0) {
      this.deps.toast(told.join(' '));
    }
    if (options.select && result.line !== undefined) {
      drawing.keepSelection(result.line, since);
    }
    return true;
  }
}
