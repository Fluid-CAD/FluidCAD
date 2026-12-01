import { ParsedScopeChain } from '../../api';
import { SceneObjectRender, SourceLocation } from '../../types';
import { findActivePart, findEnclosingPartRow } from '../../helpers/scene-utils';
import { collectSolidTargets, SolidTargetOption } from './solid-targets';
import { TargetList } from './target-list';

/**
 * The solid statements a scope picker may offer, honoring variable scoping:
 * with a part location, only solids inside that part (their bound variables
 * are visible from the statement being written there); without one, only
 * top-level solids — a top-level statement cannot reference a const declared
 * inside a part() body. A part location that no longer resolves offers
 * nothing rather than leaking the whole scene.
 */
export function partScopedSolidTargets(
  sceneObjects: SceneObjectRender[],
  partLoc: SourceLocation | null,
): SolidTargetOption[] {
  const all = collectSolidTargets(sceneObjects);
  const inPart = (option: SolidTargetOption): SceneObjectRender | undefined => {
    const row = sceneObjects.find(o => o.sourceLocation?.filePath === option.filePath
      && o.sourceLocation?.line === option.line);
    return row ? findEnclosingPartRow(row, sceneObjects) : undefined;
  };
  if (partLoc === null) {
    return all.filter(option => inPart(option) === undefined);
  }
  const part = sceneObjects.find(o => o.type === 'part' && !o.parentId
    && o.sourceLocation?.filePath === partLoc.filePath && o.sourceLocation?.line === partLoc.line);
  if (!part) {
    return [];
  }
  return all.filter(option => inPart(option)?.id === part.id);
}

/**
 * The part() enclosing the statement at `loc`, resolved through its rendered
 * rows, or null for a top-level statement. Feeds the scope picker's part
 * restriction: a statement inside a part can only scope that part's solids.
 */
export function enclosingPartLocOf(
  loc: { filePath: string; line: number },
  sceneObjects: SceneObjectRender[],
): SourceLocation | null {
  const row = sceneObjects.find(o => o.sourceLocation?.filePath === loc.filePath
    && o.sourceLocation?.line === loc.line);
  if (!row) {
    return null;
  }
  return findEnclosingPartRow(row, sceneObjects)?.sourceLocation ?? null;
}

/**
 * The part whose solids a CREATE dialog may scope to — the part the new
 * statement lands in, mirroring the server's insertion rule. A primary input
 * inside a part pins the statement to that part. A top-level one (a sketch
 * drawn before any part) pins nothing: the statement goes to the timeline's
 * active part when that part is declared after the input, and stays at the
 * top level otherwise. Without a primary input, the active part. Null means
 * top level (scope offers only top-level solids).
 */
export function scopePartLocation(
  primary: { filePath: string; line: number } | null,
  sceneObjects: SceneObjectRender[],
): SourceLocation | null {
  const enclosing = primary ? enclosingPartLocOf(primary, sceneObjects) : null;
  if (enclosing) {
    return enclosing;
  }
  const active = findActivePart(sceneObjects)?.sourceLocation ?? null;
  if (!primary || !active) {
    return active;
  }
  return active.filePath === primary.filePath && active.line > primary.line ? active : null;
}

/**
 * The `.scope(…)` target list every scope-picking dialog shares (rib,
 * extrude, sweep, loft, revolve): a {@link TargetList} offering the solids
 * of the part the statement lands in ({@link partScopedSolidTargets}),
 * seeded from the statement's `.scope(…)` chain. The owning service routes
 * picks in and repaints from the projections — this class holds no DOM and
 * calls no API.
 */
export class ScopeTargetList extends TargetList {
  /**
   * Rebuild the offered solids from a fresh scene and re-match the chosen
   * targets ({@link TargetList.offer}); with `resolveKeeps` — the edit
   * session's rollback boundary, where the offered options ARE the
   * statement's world — a keep that named a statement turns into its solid.
   */
  setScene(
    sceneObjects: SceneObjectRender[],
    partLoc: SourceLocation | null,
    opts: { resolveKeeps?: boolean } = {},
  ): void {
    this.offer(partScopedSolidTargets(sceneObjects, partLoc), opts);
  }

  /**
   * Seed the list from an edited statement's parsed `.scope(…)` chain: one
   * kept chip per argument, each re-picked and toggled like create mode.
   */
  seedKeeps(parsed: ParsedScopeChain, targetFilePath: string): void {
    this.seedArguments(parsed.scopeTexts, parsed.scopeRefs, targetFilePath);
  }
}
