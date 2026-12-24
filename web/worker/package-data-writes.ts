import type { RouteCall, RouteReply } from '../../server/src/http/dispatch.ts';
import { PackageData } from '../../server/src/packages/package-data.ts';
import type { EngineProject } from './engine-project.ts';
import type { UserPackageData } from './user-package-data.ts';

/**
 * A workspace is told that a file of its package is written, or deleted, once
 * that is so where the file is kept, as on the desktop: what was answered
 * outlives the tab. Every other request is answered as the engine has it.
 */
export class PackageDataWrites {
  private static readonly ROUTE = /^\/api\/package-data\/(write|delete)$/;

  constructor(private readonly project: Pick<EngineProject, 'whyNotStored'>, private readonly userData: Pick<UserPackageData, 'keep'>) {}

  async answer(call: RouteCall, dispatch: () => Promise<RouteReply>): Promise<RouteReply> {
    const asked = PackageDataWrites.read(call);
    if (asked === null) {
      return dispatch();
    }
    return asked.scope === 'user' ? this.userData.keep(dispatch) : this.store(asked.package, await dispatch());
  }

  private async store(packageName: string, reply: RouteReply): Promise<RouteReply> {
    if (reply.status !== 200) {
      return reply;
    }
    const { path } = JSON.parse(reply.body as string);
    const why = await this.project.whyNotStored(`${PackageData.DIR}/${packageName}/${path}`);
    return why === null ? reply : PackageDataWrites.refusal(`The change to “${path}” is not saved with the project yet: ${why}`);
  }

  static refusal(error: string): RouteReply {
    return { status: 507, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ error, code: 'full' }) };
  }

  /** What a request to write or delete is about; null for any other, and for one the route refuses. */
  private static read({ method, url, body }: RouteCall): { scope: unknown; package: string } | null {
    if (method !== 'POST' || !PackageDataWrites.ROUTE.test(url.split('?')[0]) || !body) {
      return null;
    }
    try {
      return JSON.parse(typeof body === 'string' ? body : new TextDecoder().decode(body));
    } catch {
      return null;
    }
  }
}
