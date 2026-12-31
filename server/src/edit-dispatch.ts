import type { RouteResponse } from './http/router.ts';
import type { FluidCadServer } from './fluidcad-server/index.ts';
import { EditAckRegistry } from './edit-acks.ts';
import { applyFeatureEdit, type ApplyFeatureEditSpec, type FeatureCalleeSource } from './apply-feature-edit/index.ts';
import { PackageEditGuard } from './packages/package-edit-guard.ts';
import { detectKind } from './file-kind.ts';
import type { RowTarget } from './generated-rows.ts';
import type { GlobalParamCatalog } from './global-params/catalog.ts';

/** How long the editor has to say what became of an edit. */
export const EDIT_ACK_TIMEOUT_MS = 5000;

/** Why a dispatch's {@link FeatureEditDispatcher.dispatch} `beforeSend` step refused the edit. */
export type DispatchRefusal = { status: number; reason: string; code?: string };

export type EditDispatcherOptions = {
  /**
   * Dry-run every outgoing edit spec against the server's copy of the file
   * before dispatching it to the editor (default true). Tests that relay
   * synthetic specs turn this off.
   */
  preflight?: boolean;
  /** How long to wait for the editor's transform round-trip (default 5000ms). */
  ackTimeoutMs?: number;
  /** The project's custom features, for the preflight's producer gates (the feature catalog). */
  callees?: FeatureCalleeSource;
  /**
   * Refuses an edit aimed at an installed package's file (K8), or at a row
   * the engine owns (G8), before anything is sent. Omitted (tests), nothing
   * is refused.
   */
  packages?: PackageEditGuard;
  /**
   * The global-parameters catalog the editor's round trip applies edits
   * with (`/code/apply-feature` writes a params file's import for a global
   * an expression names) — so {@link FeatureEditDispatcher.applyInMemory}
   * computes the same text. Omitted, no such import is written.
   */
  globals?: GlobalParamCatalog;
};

/**
 * Hands an edit spec to the editor host and answers the waiting request with
 * the transform's true outcome, closing the old fire-and-forget gap where a
 * refusal died in the editor's log while the dialog reported success.
 *
 * Two layers: a preflight dry-runs the transform against the server's copy of
 * the file (fast, synchronous refusals — stale lines, unbindable producers),
 * then the editor's round-trip through `/code/apply-feature` acks the real
 * transform against the live buffer (catches drift the preflight can't see).
 * A host that never round-trips within the timeout reports failure instead of
 * silent success; a send with no host process at all (standalone server,
 * tests) keeps the legacy immediate success.
 *
 * One instance is shared by every router that writes source, because the ack
 * correlation only works if the router that dispatched and the endpoint the
 * host round-trips through look at the same pending set.
 */
export class FeatureEditDispatcher {
  private readonly acks: EditAckRegistry;
  private readonly preflightEnabled: boolean;
  private readonly ackTimeoutMs: number;
  private readonly callees: FeatureCalleeSource | undefined;
  private readonly packages: PackageEditGuard | undefined;
  private readonly globals: GlobalParamCatalog | undefined;

  constructor(
    private readonly fluidCadServer: FluidCadServer,
    private readonly sendToExtension: (msg: any) => boolean | void,
    options: EditDispatcherOptions = {},
  ) {
    this.preflightEnabled = options.preflight !== false;
    this.ackTimeoutMs = options.ackTimeoutMs ?? EDIT_ACK_TIMEOUT_MS;
    this.callees = options.callees;
    this.packages = options.packages;
    this.globals = options.globals;
    this.acks = new EditAckRegistry(this.ackTimeoutMs);
  }

  /**
   * The code `spec` makes of the current file, applied in memory to the
   * server's copy (the editor's buffer) exactly as the editor's round trip
   * through `/code/apply-feature` applies it — the same feature callees and
   * global imports — with **nothing sent and nothing written**: what an
   * assembly preview renders (G4), so Apply writes what the preview showed.
   * Refused first as {@link dispatch} refuses (an installed package's file,
   * K8; an engine-owned row, G8), then as the transform refuses; a spec for
   * another file than the current one is refused too (a preview is the
   * current file's scene).
   */
  async applyInMemory(spec: ApplyFeatureEditSpec): Promise<{ code: string; base: string } | DispatchRefusal> {
    const readOnly = this.packages?.specRefusal(spec);
    if (readOnly) {
      return PackageEditGuard.answerOf(readOnly);
    }
    const wrongKind = FeatureEditDispatcher.kindRefusal(spec);
    if (wrongKind) {
      return wrongKind;
    }
    if (spec.filePath !== this.fluidCadServer.getCurrentFileName()) {
      return { status: 422, reason: `${spec.filePath} is not the file on screen — open it to preview an edit of it.` };
    }
    const base = this.fluidCadServer.getCurrentCode();
    if (base === null) {
      return { status: 404, reason: 'No live code buffer for the file on screen.' };
    }
    const edited = await applyFeatureEdit(base, spec, {
      ...(this.callees ? { callees: this.callees } : {}),
      ...(this.globals ? { globals: this.globals } : {}),
    });
    if (edited.error) {
      return { status: 422, reason: edited.error };
    }
    return { code: edited.newCode, base };
  }

  /**
   * Why `spec` may not be applied to the file it names, by the file's
   * kind: a drawing file (`*.drawing.js`) holds sheets and views, so it
   * takes the drawing edits (`drawingEdit`), a breakpoint, and the rename
   * of something it reads following through it (`usageEdit` with
   * `action: 'rename'` — the part it imports, the feature a view
   * references) and no statement of a part or an assembly; and a drawing
   * edit goes to a drawing file only. Null when it may.
   */
  static kindRefusal(spec: ApplyFeatureEditSpec): DispatchRefusal | null {
    const drawing = typeof spec.filePath === 'string' && detectKind(spec.filePath.replace(/^virtual:live-render:/, '')) === 'drawing';
    const name = String(spec.filePath ?? '').split(/[\\/]/).pop() ?? '';
    if (drawing && !spec.drawingEdit && !spec.timelineBreakpoint && !spec.pauseAfter && spec.usageEdit?.action !== 'rename') {
      return {
        status: 422,
        code: FeatureEditDispatcher.DRAWING_FILE,
        reason: `${name} is a drawing: it holds sheets and views, and takes no part or assembly feature — edit its views on the sheet, or in its code.`,
      };
    }
    if (!drawing && spec.drawingEdit) {
      return {
        status: 422,
        code: FeatureEditDispatcher.NOT_A_DRAWING,
        reason: `${name || 'The file'} is not a drawing — sheets and views are edited in a *.drawing.js file.`,
      };
    }
    return null;
  }

  /** The `code` of a refusal of a part or assembly edit aimed at a drawing file. */
  static readonly DRAWING_FILE = 'drawing-file';
  /** The `code` of a refusal of a drawing edit aimed at a file that is no drawing. */
  static readonly NOT_A_DRAWING = 'not-a-drawing';

  /**
   * Whether `file` belongs to an installed package (K8) — a file no edit
   * may be sent to. For a route that writes somewhere else instead of
   * refusing: a mate's connector on a package's part is declared in the
   * assembly file.
   */
  isReadOnly(file: string | null | undefined): boolean {
    return (this.packages?.ownerOf(file) ?? null) !== null;
  }

  /**
   * Answer 403 when one of `files` belongs to an installed package (K8),
   * for a route that must refuse before its first side effect; true when
   * it did. Every dispatch checks its own spec anyway.
   */
  refuseReadOnly(res: RouteResponse, ...files: (string | null | undefined)[]): boolean {
    return this.packages?.refuse(res, ...files) ?? false;
  }

  /**
   * Answer 403 when `target` — the statement a row write addresses, and the
   * row it comes from — is a row the engine owns (G8, `GeneratedRows`), for
   * a route that must refuse before its first side effect; true when it
   * did. Every dispatch checks its own spec anyway.
   */
  refuseRow(res: RouteResponse, target: RowTarget): boolean {
    return this.packages?.refuseRow(res, target) ?? false;
  }

  /** A request body's `row` (the assembly-view row a write comes from), when it is a non-empty string. */
  static rowOf(body: unknown): string | undefined {
    const row = (body as { row?: unknown } | null | undefined)?.row;
    return typeof row === 'string' && row !== '' ? row : undefined;
  }

  /**
   * Preflight `spec`, hand it to the editor, and answer `res` with the
   * editor's outcome. `options.beforeSend` runs once the preflight has
   * accepted the edit and before the editor writes it — a write the edit
   * depends on, such as the pin a library package's statement needs
   * (`PackageAdoption`), so the ack answers for both; a refusal it returns
   * answers the request and nothing is sent.
   */
  async dispatch(
    res: RouteResponse,
    spec: ApplyFeatureEditSpec,
    successBody: Record<string, unknown>,
    options: { beforeSend?: () => Promise<DispatchRefusal | null> } = {},
  ): Promise<void> {
    if (this.packages?.refuseSpec(res, spec)) {
      return;
    }
    const wrongKind = FeatureEditDispatcher.kindRefusal(spec);
    if (wrongKind) {
      res.status(wrongKind.status).json({ success: false, reason: wrongKind.reason, code: wrongKind.code });
      return;
    }
    if (this.preflightEnabled && spec.filePath === this.fluidCadServer.getCurrentFileName()) {
      const code = this.fluidCadServer.getCurrentCode();
      if (code !== null) {
        try {
          const dryRun = await applyFeatureEdit(code, spec, { callees: this.callees });
          if (dryRun.error) {
            res.status(422).json({ success: false, reason: dryRun.error });
            return;
          }
        } catch {
          // A preflight crash is not a verdict — the editor round-trip decides.
        }
      }
    }
    if (options.beforeSend) {
      const refusal = await options.beforeSend();
      if (refusal) {
        res.status(refusal.status).json({ success: false, reason: refusal.reason, ...(refusal.code ? { code: refusal.code } : {}) });
        return;
      }
    }
    const { editId, result } = this.acks.register();
    const delivered = this.sendToExtension({ type: 'apply-feature-edit', spec: { ...spec, editId } }) === true;
    if (!delivered) {
      this.acks.cancel(editId);
      res.json(successBody);
      return;
    }
    const ack = await result;
    if (ack === null) {
      res.status(504).json({
        success: false,
        reason: `the editor did not apply the edit within ${this.ackTimeoutMs}ms — check the editor for errors`,
      });
    } else if (ack.error) {
      res.status(422).json({ success: false, reason: ack.error });
    } else {
      res.json(successBody);
    }
  }

  /**
   * Dispatch a spec WITHOUT answering an HTTP response — the first stage of a
   * two-file edit sequence (a cross-file exposure created before the consumer
   * statement lands in the current buffer). Same preflight/ack semantics as
   * {@link dispatch}; the caller folds the returned error into its own
   * response. A send with no host process keeps the legacy immediate success.
   * `changed` reports whether the host's buffer was rewritten (a render
   * follows) when the host says; absent otherwise.
   */
  async send(spec: ApplyFeatureEditSpec): Promise<{ error?: string; changed?: boolean }> {
    const readOnly = this.packages?.specRefusal(spec);
    if (readOnly) {
      return { error: readOnly.message };
    }
    const wrongKind = FeatureEditDispatcher.kindRefusal(spec);
    if (wrongKind) {
      return { error: wrongKind.reason };
    }
    if (this.preflightEnabled && spec.filePath === this.fluidCadServer.getCurrentFileName()) {
      const code = this.fluidCadServer.getCurrentCode();
      if (code !== null) {
        try {
          const dryRun = await applyFeatureEdit(code, spec, { callees: this.callees });
          if (dryRun.error) {
            return { error: dryRun.error };
          }
        } catch {
          // A preflight crash is not a verdict — the editor round-trip decides.
        }
      }
    }
    const { editId, result } = this.acks.register();
    const delivered = this.sendToExtension({ type: 'apply-feature-edit', spec: { ...spec, editId } }) === true;
    if (!delivered) {
      this.acks.cancel(editId);
      return {};
    }
    const ack = await result;
    if (ack === null) {
      return { error: `the editor did not apply the edit within ${this.ackTimeoutMs}ms — check the editor for errors` };
    }
    if (ack.error) {
      return { error: ack.error };
    }
    // Whether the host's buffer changed (and a render follows) — absent from
    // a host that predates the field.
    return ack.changed === undefined ? {} : { changed: ack.changed };
  }

  /**
   * Dispatch a plain editor action (undo/redo) and answer the waiting request
   * with the host's IPC `edit-ack`. Unlike {@link dispatch} there is no
   * transform to preflight and no HTTP round-trip to carry the ack, and a
   * send with no host process is an honest failure rather than legacy
   * success — without an editor there is no history to step.
   */
  async dispatchAction(
    res: RouteResponse,
    buildMessage: (editId: string) => Record<string, unknown>,
  ): Promise<void> {
    if (this.packages && this.refuseReadOnly(res, ...this.packages.targetsOf(buildMessage('')))) {
      return;
    }
    const { editId, result } = this.acks.register();
    const delivered = this.sendToExtension(buildMessage(editId)) === true;
    if (!delivered) {
      this.acks.cancel(editId);
      res.status(503).json({ success: false, reason: 'no editor is attached to this server' });
      return;
    }
    const ack = await result;
    if (ack === null) {
      res.status(504).json({
        success: false,
        reason: `the editor did not answer within ${this.ackTimeoutMs}ms — check the editor for errors`,
      });
    } else if (ack.error) {
      res.status(422).json({ success: false, reason: ack.error });
    } else {
      res.json({ success: true });
    }
  }

  /**
   * The host round-tripped a dispatched spec — settle the waiting request.
   * `changed` says whether the transform rewrote the buffer (see
   * {@link EditAck.changed}).
   */
  settle(editId: string, error: string | undefined, changed?: boolean): void {
    this.acks.resolve(editId, error, changed);
  }
}
