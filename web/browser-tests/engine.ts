import { isDeepStrictEqual } from 'node:util';

/** A project's files, by path from its root: text, or bytes. */
export type Files = Record<string, string | Uint8Array>;

export interface Reply {
  status: number;
  headers: Record<string, string>;
  /** The body's bytes as they are, one character each. */
  body: string;
}

/** An engine over a project, wherever it runs: what the tests ask of the page's and of the desktop's alike. */
export interface Engine {
  ask(method: string, url: string, body?: unknown): Promise<Reply>;
  /** Shows the model at `path` and resolves with the last `scene-rendered` of its render. */
  render(path: string): Promise<any>;
}

export async function json(engine: Engine, method: string, url: string, body?: unknown): Promise<any> {
  return JSON.parse(Buffer.from((await engine.ask(method, url, body)).body, 'latin1').toString());
}

/** The meshes a page was sent: a scene names one it sent before by its key alone (`meshRef`). */
export class SentMeshes {
  private readonly byKey = new Map<string, unknown>();

  /** Puts each mesh of `message` in its place, whether it was sent now or earlier. */
  fill(message: any): any {
    if (Array.isArray(message)) {
      message.forEach((item) => this.fill(item));
    } else if (message !== null && typeof message === 'object') {
      if (message.meshKey) {
        this.byKey.set(message.meshKey, { meshes: message.meshes, vertices: message.vertices, faceVertices: message.faceVertices });
        delete message.meshKey;
      } else if (message.meshRef) {
        Object.assign(message, this.byKey.get(message.meshRef));
        delete message.meshRef;
      }
      Object.values(message).forEach((value) => this.fill(value));
    }
    return message;
  }
}

/** What a mesh is of, however its triangles were chosen: they go by the last digits of its corners. */
class MeshMeasure {
  private static readonly TRIANGLES = ['vertices', 'normals', 'indices', 'faceMapping', 'faceSides', 'count'];

  static isMesh(value: any): boolean {
    return Array.isArray(value?.vertices) && Array.isArray(value.indices);
  }

  static of(mesh: any): object {
    const corners = mesh.indices.map((index: number) => mesh.vertices.slice(3 * index, 3 * index + 3));
    const edges = mesh.normals?.length === 0;
    let size = 0;
    for (let n = 0; n < corners.length; n += edges ? 2 : 3) {
      const [a, b, c] = corners.slice(n, n + 3);
      size += edges ? Math.hypot(...MeshMeasure.from(a, b)) : MeshMeasure.area(MeshMeasure.from(a, b), MeshMeasure.from(a, c));
    }
    const along = (axis: number): number[] => mesh.vertices.filter((_: number, n: number) => n % 3 === axis);
    const others = Object.fromEntries(Object.entries(mesh).filter(([key]) => !MeshMeasure.TRIANGLES.includes(key)));
    return {
      ...others,
      measured: [size, ...[0, 1, 2].flatMap((axis) => [along(axis).reduce((a, b) => Math.min(a, b), 0), along(axis).reduce((a, b) => Math.max(a, b), 0)])],
      faces: new Set(mesh.faceMapping).size,
    };
  }

  private static from(a: number[], b: number[]): number[] {
    return b.map((at, axis) => at - a[axis]);
  }

  private static area([ax, ay, az]: number[], [bx, by, bz]: number[]): number {
    return Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2;
  }
}

/** Answers of two engines, told apart by nothing but what is meant to differ. */
export class Comparison {
  /** How long something took, when, and how many renders came before it. */
  private static readonly TIMES = /(durationMs|buildMs|startedAt|mtimeMs|sceneVersion)$/i;
  private static readonly ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

  /** `answer` with the project's folder left out of its paths, its ids numbered as they come and its meshes measured. */
  static plain(answer: unknown, root: string): any {
    const ids = new Map<string, string>();
    const text = JSON.stringify(answer ?? null, (key, value) => {
      if (Comparison.TIMES.test(key)) {
        return undefined;
      }
      return MeshMeasure.isMesh(value) ? MeshMeasure.of(value) : value;
    });
    return JSON.parse(text.replaceAll(root, '').replaceAll(encodeURIComponent(root), '').replace(Comparison.ID, (id) => {
      ids.set(id, ids.get(id) ?? `id-${ids.size}`);
      return ids.get(id)!;
    }));
  }

  /** Where two plain answers differ: up to `limit` places, each with both values. */
  static differences(got: any, wanted: any, limit = 5, at = ''): string[] {
    if (isDeepStrictEqual(got, wanted) || Comparison.near(got, wanted, at.includes('/measured/') ? 1e-2 : 1e-6)) {
      return [];
    }
    if (got === null || wanted === null || typeof got !== 'object' || typeof wanted !== 'object' || Array.isArray(got) !== Array.isArray(wanted)) {
      return [`${at}: ${Comparison.short(got)}, not ${Comparison.short(wanted)}`];
    }
    const found: string[] = [];
    for (const key of new Set([...Object.keys(wanted), ...Object.keys(got)])) {
      found.push(...Comparison.differences(got[key], wanted[key], limit - found.length, `${at}/${key}`));
      if (found.length >= limit) {
        break;
      }
    }
    return found;
  }

  /** The last digits of a sine are each browser's own. */
  private static near(a: unknown, b: unknown, precision: number): boolean {
    return typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= precision * Math.max(1, Math.abs(a));
  }

  private static short(value: unknown): string {
    return (JSON.stringify(value) ?? 'nothing').slice(0, 200);
  }
}
