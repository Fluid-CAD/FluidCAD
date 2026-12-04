// Loft connection specs: staging the sketch exports their points need before the statement renders.

import type { SketchExportRequest } from '../../../lib/dist/selection/sketch-target.js';
import type { LoftConnectionSpec } from './features/loft.ts';
import { SurfaceProfiles } from './features/surface-profile.ts';
import { isSketchProducer } from './producers/predicates.ts';
import { SketchExports } from './sketch-exports.ts';
import type { ApplyFeatureEditSpec } from './spec.ts';

/** Connection lists share one atomic producer staging pass; renderLoftConnections renders them. */
export class LoftConnections {
  static list(spec: ApplyFeatureEditSpec): LoftConnectionSpec[] | undefined {
    return spec.edit ? spec.edit.loft?.connections : spec.loft?.connections;
  }

  /** Whether the loft names a sketch export to stage: a connection's sketch point, or a surface profile's sketch entity. */
  static hasExports(spec: ApplyFeatureEditSpec): boolean {
    const connections = LoftConnections.list(spec);
    return (Array.isArray(connections) && connections.some(connection => connection?.kind === 'points'
      && Array.isArray(connection.points) && connection.points.some(point => point?.kind === 'sketch')))
      || SurfaceProfiles.needsStaging(spec);
  }

  /**
   * Authors every sketch export the loft names in one pass against `code` —
   * its connections' sketch points, then its profiles' sketch entities, all
   * addressed by the lines the dialog read — and hands back the staged
   * buffer and the spec naming each by the expression its export wrote,
   * with its lines followed across the export.
   */
  static async prepare(code: string, spec: ApplyFeatureEditSpec): Promise<
    { code: string; spec: ApplyFeatureEditSpec } | { error: string }
  > {
    if (!LoftConnections.hasExports(spec)) {
      return { code, spec };
    }
    const refs: SketchExportRequest[] = [];
    for (const connection of LoftConnections.list(spec) ?? []) {
      if (connection.kind !== 'points') {
        continue;
      }
      for (const point of connection.points) {
        if (point.kind !== 'sketch') {
          continue;
        }
        if (!isSketchProducer(spec, point.producer)) {
          return { error: 'a connection sketch point needs its sketch producer' };
        }
        const producer = spec.producers[point.producer];
        refs.push({ sketch: { filePath: spec.filePath, line: producer.line, column: producer.column }, target: point.target });
      }
    }
    const entities = SurfaceProfiles.exportRequests(spec);
    if ('error' in entities) {
      return entities;
    }
    const staged = await SketchExports.applyCreates(code, [...refs, ...entities], SketchExports.trackedLines(spec));
    if ('error' in staged) {
      return staged;
    }
    let expression = 0;
    const connections = LoftConnections.list(spec)?.map(connection => connection.kind === 'verbatim' ? connection : {
      ...connection,
      points: connection.points.map(point => point.kind === 'sketch'
        ? { kind: 'expression' as const, expression: staged.expressions[expression++] } : point),
    });
    const relocated = SketchExports.relocated(spec, staged.anchors);
    const connected = connections === undefined ? relocated : relocated.edit
      ? { ...relocated, edit: { ...relocated.edit, loft: { ...relocated.edit.loft!, connections } } }
      : { ...relocated, ...(relocated.loft ? { loft: { ...relocated.loft, connections } } : {}) };
    return { code: staged.code, spec: SurfaceProfiles.named(connected, staged.expressions.slice(refs.length)) };
  }
}
