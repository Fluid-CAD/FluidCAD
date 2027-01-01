// Timeline actions (fire-and-forget) and the move of rows into a part.

import { engineFetch } from '../engine-transport/engine-transport';
import type { SourceLocationParam } from './wire';
import { JSON_HEADERS, postAcked, postFireAndForget, postJson } from './internal/http';
import type { SetUnitResult } from './unit';

// ---------------------------------------------------------------------------
// Timeline actions (fire-and-forget)
// ---------------------------------------------------------------------------

export function recompute(): void {
  postFireAndForget('api/recompute');
}

export function rollback(index: number, scope?: 'part'): void {
  postFireAndForget('api/rollback', scope ? { index, scope } : { index });
}

export function addBreakpoint(sourceLocation: SourceLocationParam): void {
  postFireAndForget('api/add-breakpoint', { sourceLocation });
}

/**
 * What the acknowledged edit-feature pause reports: whether the buffer
 * changed (a stop already sat after the statement otherwise — then no
 * render follows) and the render version current when it was acknowledged
 * (the render the change triggers is a newer one — see `RenderVersions`).
 */
export type PauseAfterResult = { changed: boolean; renderVersion: number };

/**
 * `liftActive`: an open edit dialog holds the build on the active stop and
 * this gesture replaces that dialog — take its stop out in the same edit,
 * so the hand-off is one render. The dialog then closes with `handoff`
 * (see `EditSession.end`) instead of lifting the stop itself.
 */
export type PauseAfterOptions = { liftActive?: boolean };

/**
 * Pause the build after the statement at `sourceLocation`, keeping the
 * document's other stops — the edit-feature gesture's breakpoint, as an
 * acknowledged edit. Null when the edit was refused or no host answered;
 * the caller then proceeds as it did without the ack.
 */
export async function pauseAfterStatement(
  sourceLocation: SourceLocationParam,
  options: PauseAfterOptions = {},
): Promise<PauseAfterResult | null> {
  const answer = await postJson<{ success?: boolean; changed?: boolean; renderVersion?: number }>(
    'api/pause-after', { sourceLocation, ...(options.liftActive ? { liftActive: true } : {}) });
  if (!answer || answer.success !== true) {
    return null;
  }
  return { changed: answer.changed === true, renderVersion: answer.renderVersion ?? 0 };
}

/**
 * Which existing `breakpoint();` statements a timeline breakpoint edit takes
 * out: the one the build is paused on (`active`), or every one (`all`).
 */
export type BreakpointRemoval = 'active' | 'all';

/**
 * Move the document's breakpoint before a statement (`before`), or add none
 * and only remove. One acknowledged source edit. A move takes out every
 * other stop — the history bar holds a single breakpoint; several only come
 * from editing a feature — and `before: null` continues to the end of history.
 */
export function moveTimelineBreakpoint(
  filePath: string,
  before: { line: number; column: number } | null,
  remove: BreakpointRemoval = 'all',
): Promise<SetUnitResult> {
  return postAcked('api/timeline-breakpoint', { filePath, before, remove });
}

/**
 * Continue from the breakpoint the build is paused on: lift that one
 * `breakpoint();` — the one a double-click placed, or the user's own — and
 * no other, so the build runs on to the next stop the file holds, or to
 * its tip. A server that can't do the acknowledged edit (an older one, or
 * no edit dispatcher) falls back to clearing every breakpoint, which is
 * what Continue always used to do.
 */
export function continueBreakpoint(): void {
  void postAcked('api/timeline-breakpoint', { before: null, remove: 'active' }).then((result) => {
    if (!result.success) {
      clearBreakpoints();
    }
  });
}

/**
 * Remove the statement at `sourceLocation`. `row`: the assembly-view row
 * the delete comes from (an instance's, occurrence's, mate's or relation's
 * id) — the server refuses an engine-owned one (G8).
 */
export function removeFeature(sourceLocation: SourceLocationParam, row?: string): void {
  postFireAndForget('api/remove-feature', { sourceLocation, ...(row ? { row } : {}) });
}

export type RemoveFeatureDependent = { name: string; line: number };

export type RemoveFeaturePreview = {
  success: boolean;
  reason?: string;
  /** Statements the removal would also delete, in source order. */
  dependents?: RemoveFeatureDependent[];
  /** Connectors of the removed holes that nothing else reads — they go along, without breaking anything. */
  connectors?: RemoveFeatureDependent[];
};

export type RemoveFeatureResult = { success: boolean; reason?: string };

/**
 * Analyze what removing the feature at `sourceLocation` would take along —
 * every later statement that references it, recursively, and the connectors
 * a removed hole leaves without a reader. Nothing is edited.
 */
export async function previewRemoveFeature(sourceLocation: SourceLocationParam): Promise<RemoveFeaturePreview> {
  try {
    const res = await engineFetch('api/remove-feature', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ sourceLocation, dryRun: true }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.success !== true) {
      return { success: false, reason: body?.reason ?? `HTTP ${res.status}` };
    }
    return {
      success: true,
      dependents: Array.isArray(body.dependents) ? body.dependents : [],
      connectors: Array.isArray(body.connectors) ? body.connectors : [],
    };
  } catch (err: any) {
    return { success: false, reason: err?.message || String(err) };
  }
}

/** Remove the feature at `sourceLocation` together with everything that references it and the connectors it orphans. */
export async function removeFeatureCascade(sourceLocation: SourceLocationParam): Promise<RemoveFeatureResult> {
  try {
    const res = await engineFetch('api/remove-feature', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ sourceLocation, cascade: true }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.success !== true) {
      return { success: false, reason: body?.reason ?? `HTTP ${res.status}` };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, reason: err?.message || String(err) };
  }
}

/** A file a rename left references in, because it could not tell whether they are to the renamed thing. */
export type RenameUnresolved = { filePath: string; count: number; lines: number[] };

/**
 * What the server answered a rename. A refusal says why in `reason` and
 * changed nothing it names. A rename that went through may still carry a
 * `notice`: a sentence about the references it could not follow
 * (`unresolved`), which were left as written.
 */
export type RenameResult = { success: boolean; reason?: string; notice?: string; unresolved?: RenameUnresolved[] };

/** POST a rename and keep what the answer says beside its outcome. */
async function postRename(url: string, body: unknown): Promise<RenameResult> {
  try {
    const res = await engineFetch(url, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
    const answer = await res.json().catch(() => null);
    if (!res.ok || answer?.success !== true) {
      return { success: false, reason: answer?.reason ?? answer?.error ?? `HTTP ${res.status}` };
    }
    return {
      success: true,
      ...(typeof answer.notice === 'string' && answer.notice !== '' ? { notice: answer.notice } : {}),
      ...(Array.isArray(answer.unresolved) && answer.unresolved.length > 0 ? { unresolved: answer.unresolved } : {}),
    };
  } catch (err: any) {
    return { success: false, reason: err?.message || String(err) };
  }
}

/**
 * What a rename's answer is to tell the person, as one line for the page's
 * notice; null for a rename that went through with nothing to add. A name
 * the file already holds is not told here: the editor's host refuses that
 * one and says so itself, and the server answers it as a success.
 */
export function renameMessage(result: RenameResult): string | null {
  if (!result.success) {
    return `Can't rename: ${result.reason ?? 'the server refused'}`;
  }
  return result.notice ?? null;
}

/**
 * Set (or, with null/empty, clear) the feature's chained `.name('…')`. The
 * drawings that reference the feature by its name follow in the same
 * action, each file one edit; the answer names what could not be followed
 * ({@link RenameResult}). With no drawing to follow the editor's host
 * renames alone, and the answer is a success before it has.
 */
export function renameFeature(sourceLocation: SourceLocationParam, name: string | null): Promise<RenameResult> {
  return postRename('api/rename-feature', { sourceLocation, name });
}

/**
 * Add (`closed: true`) or remove the `.close()` chain on a sketch statement —
 * the Finish Sketch button and the reopen-for-edit gesture. Acked: the
 * server answers once the editor host has applied the transform, so a
 * caller can place or clear a breakpoint afterwards without the two edits
 * racing on the host's buffer.
 */
export function setSketchClosed(sourceLocation: SourceLocationParam, closed: boolean): Promise<SetUnitResult> {
  return postAcked('api/set-sketch-closed', { sourceLocation, closed });
}

/**
 * The `image()` record the sketch Image tool commits: the path relative to
 * the model file and the options it holds (`width` and/or `height`
 * required; a default-valued `at` / `angle` is left out of the written
 * statement by the server).
 */
export type SketchImageEdit = {
  src: string;
  width?: number;
  height?: number;
  at?: [number, number];
  angle?: number;
  opacity?: number;
};

/**
 * Write a new `image(…)` statement into the body of the sketch at
 * `sketch` — the sketch toolbar's Image tool. Acked like
 * {@link setSketchClosed}: resolves once the host applied the edit, so the
 * tool closes on the re-render that shows the picture from code.
 */
export function addSketchImage(sketch: SourceLocationParam, image: SketchImageEdit): Promise<SetUnitResult> {
  return postAcked('api/sketch-image', { sketch, image });
}

/**
 * Rewrite the `image(…)` statement at `target` — the Image tool re-opened
 * on a picture from its timeline row (the row's own Remove deletes it).
 * Acked like {@link addSketchImage}.
 */
export function setSketchImage(target: SourceLocationParam, image: SketchImageEdit): Promise<SetUnitResult> {
  return postAcked('api/sketch-image', { target, image });
}

/**
 * Set (or, with null, remove) the `.material('id')` chain on the `part(...)`
 * statement at `sourceLocation` — the timeline row menu's Set material….
 * Acked like {@link setSketchClosed}: resolves once the host applied the
 * edit, so the re-render that refreshes the row follows.
 */
export function setPartMaterial(sourceLocation: SourceLocationParam, material: string | null): Promise<SetUnitResult> {
  return postAcked('api/set-part-material', { sourceLocation, material });
}

/**
 * Set (or, with null, remove) the `.appearance('id')` chain on the
 * `part(...)` statement at `sourceLocation` — the timeline row menu's Set
 * appearance…. Acked like {@link setPartMaterial}.
 */
export function setPartAppearance(sourceLocation: SourceLocationParam, appearance: string | null): Promise<SetUnitResult> {
  return postAcked('api/set-part-appearance', { sourceLocation, appearance });
}

/**
 * Rename the `part(...)` statement at `sourceLocation` — the timeline row
 * menu's Rename on a part: the name `part('…', …)` takes, the variable the
 * part is bound to (named after the new name), and every read of it, in the
 * files that import the part too. Acked like {@link setSketchClosed}.
 */
export function renamePart(sourceLocation: SourceLocationParam, name: string): Promise<RenameResult> {
  return postRename('api/rename-part', { sourceLocation, name });
}

export function clearBreakpoints(): void {
  postFireAndForget('api/clear-breakpoints');
}

/**
 * Jump the editor to a source line.
 *
 * `revealEditor: false` marks a passive navigation — a timeline row click or
 * a sketch constraint badge click, which is about the scene, not the code. The in-page editor then moves its
 * caret only when the pane is already visible and stays shut otherwise;
 * hosts whose editor is the whole window jump regardless.
 */
export function gotoSource(
  sourceLocation: SourceLocationParam,
  opts: { revealEditor?: boolean } = {},
): void {
  postFireAndForget('api/code/goto-source', { ...sourceLocation, revealEditor: opts.revealEditor !== false });
}

// ---------------------------------------------------------------------------
// Timeline move-to-part (acked — a dry-run analyzes dependencies against the
// server's copy and answers the companion set without touching the buffer;
// the real call rides the edit dispatcher round trip with the editor)
// ---------------------------------------------------------------------------

export type MoveToPartResult = {
  success: boolean;
  reason?: string;
  /** Statements the move must also include (the "Also moves: …" confirm). */
  needs?: { name: string; line: number }[];
};

export async function moveToPart(
  filePath: string,
  lines: number[],
  part: { line: number; column: number },
  opts: { dryRun?: boolean } = {},
): Promise<MoveToPartResult> {
  try {
    const res = await engineFetch('api/move-to-part', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath, lines, part, ...(opts.dryRun ? { dryRun: true } : {}) }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.success !== true) {
      return {
        success: false,
        reason: body?.reason ?? `HTTP ${res.status}`,
        ...(Array.isArray(body?.needs) ? { needs: body.needs } : {}),
      };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, reason: err?.message || String(err) };
  }
}
