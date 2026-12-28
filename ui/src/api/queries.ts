// Queries (async with response).

import type { VariableInfo } from '../ui/expression-input';
import type { SourceLocation } from '../types';
import type {
  EdgeProperties,
  FaceProperties,
  MeasureEntityRef,
  MeasureResult,
  PartProperties,
  ShapeProperties,
} from './common-types';
import { getJson, postJson } from './internal/http';
import { currentActivePart } from './internal/apply-feature-request';

export async function getPointExpression(
  sourceLine: number,
  pointIndex?: number,
): Promise<{ x: string; y: string } | null> {
  const result = await postJson('api/point-expression', {
    sourceLine,
    pointIndex: pointIndex ?? 0,
  }) as { point: { x: string; y: string } | null };
  return result.point;
}

export async function getDimensionExpression(
  sourceLine: number,
  dimensionOffset?: number,
  dimensionCall?: string | null,
): Promise<{ expression: string | null }> {
  return (await postJson('api/dimension-expression', {
    sourceLine,
    dimensionOffset: dimensionOffset ?? 0,
    dimensionCall: dimensionCall ?? null,
  })) ?? { expression: null };
}

/**
 * Variables in scope at `sketchSourceLine`. A null line is the feature
 * dialogs' create mode: the statement lands in the timeline's active part
 * (attached here from the provider the apply payloads read), so the scope is
 * that part's body — its `param()`s included, never another part's — or the
 * whole file when no part is active. Explicit assembly scope uses the catalog
 * insertion point inside the assembly body, ignoring the active part.
 */
export async function getScopeVariables(
  sketchSourceLine: number | null,
  scope?: 'assembly',
  explicitPart?: SourceLocation | null,
): Promise<VariableInfo[]> {
  // A dialog that lets the user choose the part (the Properties editor's Part
  // dropdown) names it outright; the feature dialogs follow the active part.
  const part = sketchSourceLine === null && scope !== 'assembly'
    ? (explicitPart ?? currentActivePart())
    : null;
  const data = await postJson<{ variables: VariableInfo[] }>(
    'api/scope-variables',
    scope === 'assembly' ? { sketchSourceLine, assembly: true } : part ? { sketchSourceLine, part } : { sketchSourceLine },
  );
  return data?.variables ?? [];
}

export function getFaceProperties(
  shapeId: string,
  faceIndex: number,
  signal?: AbortSignal,
): Promise<FaceProperties | null> {
  return getJson('api/face-properties', { shapeId, faceIndex }, signal);
}

export function getEdgeProperties(
  shapeId: string,
  edgeIndex: number,
  signal?: AbortSignal,
): Promise<EdgeProperties | null> {
  return getJson('api/edge-properties', { shapeId, edgeIndex }, signal);
}

/** A feature whose buckets hold a picked face or edge: the hole whose wall it is, the extrude whose end face. */
export type ShapeOwner = { id: string; type: string; uniqueType: string; name: string };

/**
 * The features that made a face or an edge of a rendered solid, oldest
 * first — what a feature picker takes a click on geometry as. Null when the
 * server can't say (no scene, an engine that predates the query).
 */
export async function fetchShapeOwners(
  shapeId: string,
  sub: { type: 'face' | 'edge'; index: number },
  signal?: AbortSignal,
): Promise<ShapeOwner[] | null> {
  const body = await getJson<{ owners?: unknown }>('api/shape-owners', { shapeId, kind: sub.type, index: sub.index }, signal);
  return Array.isArray(body?.owners) ? body!.owners as ShapeOwner[] : null;
}

export function getShapeProperties(shapeId: string): Promise<ShapeProperties | null> {
  return getJson('api/shape-properties', { shapeId });
}

/** The aggregate of a part row's final solids — `partId` is the part row's scene id. */
export function getPartProperties(partId: string): Promise<PartProperties | null> {
  return getJson('api/part-properties', { partId });
}

export function measureEntities(
  entities: MeasureEntityRef[],
  signal?: AbortSignal,
): Promise<MeasureResult | null> {
  return postJson('api/measure', { entities }, signal);
}
