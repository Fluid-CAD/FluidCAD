import { beforeEach, describe, expect, it } from 'vitest';
import '../../lib/dist/index.js';
import { MemoryFiles } from '../../lib/dist/platform/memory-files.js';
import type { RouteReply } from '../../server/src/http/dispatch.ts';
import type { PackageDataChange } from '../../server/src/packages/package-data-watcher.ts';
import { MemoryTable } from '../../server/tests/fixtures/memory-table.ts';
import { UserPackageData, type PackageDataRecord } from '../worker/user-package-data.ts';

function save(files: MemoryFiles, name: string, text: string): void {
  const file = `/user/data/${name}`;
  files.makeDirectory(file.slice(0, file.lastIndexOf('/')));
  files.write(file, text);
}

const REPLY: RouteReply = { status: 200, headers: {}, body: null };

/** Tabs of one browser: what one says, the others hear. */
class Tabs {
  private readonly channels: { onmessage: ((event: MessageEvent) => void) | null }[] = [];

  channel() {
    const own = {
      onmessage: null as ((event: MessageEvent) => void) | null,
      postMessage: (data: unknown) => this.channels.filter((other) => other !== own).forEach((other) => other.onmessage?.({ data } as MessageEvent)),
      close: () => {},
    };
    this.channels.push(own);
    return own;
  }
}

describe('what packages keep for the user', () => {
  let table: MemoryTable<PackageDataRecord>;
  let tabs: Tabs;

  beforeEach(() => {
    table = new MemoryTable();
    tabs = new Tabs();
  });

  async function open() {
    const files = new MemoryFiles();
    const data = await UserPackageData.open(files, table, tabs.channel());
    const told: PackageDataChange[] = [];
    await data.watch((change) => told.push(change)).watch(['@acme/nest']);
    return { files, data, told };
  }

  it('is there at once when the engine starts again, and stays in the database alone', async () => {
    const first = await open();
    save(first.files, '@acme/nest/rates/oak.json', '9');
    save(first.files, '@acme/nest/old.json', 'x');
    expect(await first.data.keep(REPLY)).toBe(REPLY);
    first.files.removeFile('/user/data/@acme/nest/old.json');
    await first.data.keep(REPLY);

    const again = await open();
    expect(again.files.readText('/user/data/@acme/nest/rates/oak.json')).toBe('9');
    expect(again.files.exists('/user/data/@acme/nest/old.json')).toBe(false);
    expect((await table.all()).map(({ id }) => id)).toEqual(['@acme/nest/rates/oak.json']);
  });

  it('reaches the other tabs, and tells of the packages asked about', async () => {
    const [one, other] = [await open(), await open()];
    save(one.files, '@acme/nest/a.json', '1');
    save(one.files, '@acme/unwatched/a.json', '1');
    await one.data.keep(REPLY);
    await expect.poll(() => other.told).toEqual([{ package: '@acme/nest', scope: 'user', paths: ['a.json'] }]);
    expect(other.files.readText('/user/data/@acme/nest/a.json')).toBe('1');
    await expect.poll(() => one.told).toEqual(other.told);
    // It is not taken for a change of the other's own.
    table.update = async () => { throw new Error('written again'); };
    expect(await other.data.keep(REPLY)).toBe(REPLY);
  });

  it('is refused, and as it was, when the browser does not keep it', async () => {
    const { files, data } = await open();
    save(files, '@acme/nest/a.json', '1');
    await data.keep(REPLY);
    table.update = async () => { throw new DOMException('full', 'QuotaExceededError'); };
    save(files, '@acme/nest/a.json', '2');
    save(files, '@acme/nest/b.json', '2');
    const reply = await data.keep(REPLY);
    expect(reply.status).toBe(507);
    expect(JSON.parse(reply.body as string).error).toBe('This browser has no room left for the file, so it was not kept.');
    expect(files.readText('/user/data/@acme/nest/a.json')).toBe('1');
    expect(files.exists('/user/data/@acme/nest/b.json')).toBe(false);
  });

  it('is nothing where the browser keeps nothing', async () => {
    table.all = async () => { throw new DOMException('no', 'InvalidStateError'); };
    expect((await open()).files.list('/user/data')).toEqual([]);
  });

  it("tells of a project's own data too", async () => {
    const { data, told } = await open();
    data.noteProjectFile({ type: 'change', path: 'data/@acme/nest/jobs/1.json' } as never);
    data.noteProjectFile({ type: 'change', path: 'plate.part.js' } as never);
    expect(told).toEqual([{ package: '@acme/nest', scope: 'project', paths: ['jobs/1.json'] }]);
  });
});
