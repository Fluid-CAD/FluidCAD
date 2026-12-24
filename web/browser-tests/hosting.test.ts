import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebBuild } from '../build.ts';
import { EngineBuild } from '../engine-build.ts';
import { LocalHost } from '../hosting/local-host.ts';
import { Publisher } from '../hosting/publisher.ts';
import { SiteCheck } from '../hosting/site-check.ts';
import { SiteStage } from '../hosting/site-stage.ts';
import { ServiceWorkerBuild } from '../service-worker-build.ts';
import { SERVICE_WORKER } from '../service-worker/site-files.ts';
import { EngineVersions } from '../start/engine-versions.ts';

const CURRENT = EngineBuild.version;
const NEXT = '99.0.0';

// No browser here: every file of the real build, asked for by address, with
// `SITE_HOST=cloudflare` as the other files are run on the copy of the host.
describe.skipIf(process.env.SITE_HOST !== 'cloudflare')('the build as it is released to a copy of the host', () => {
  let folder: string;
  let host: LocalHost;
  /** The site as each release was built. */
  const siteOf = (name: string) => path.join(folder, name);
  const publish = (name: string, version: string | null) => new Publisher({
    host, stage: new SiteStage(siteOf(name), path.join(folder, `out-${name}`), 4), say: () => {},
    check: async (url, versions) => expect(await new SiteCheck(url, siteOf(name)).run(versions)).toEqual([]),
  }).run(version);
  const status = async (url: string) => (await fetch(url)).status;
  const named = async (url: string) => (await (await fetch(`${url}${EngineVersions.FILE}`)).json()).versions;

  beforeAll(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-released-'));
    host = new LocalHost(path.join(folder, 'host'));
    fs.cpSync(WebBuild.OUTPUT, siteOf('first'), { recursive: true });
    const second = siteOf('second');
    fs.cpSync(siteOf('first'), second, { recursive: true });
    fs.renameSync(path.join(second, EngineVersions.folderOf(CURRENT)), path.join(second, EngineVersions.folderOf(NEXT)));
    fs.appendFileSync(path.join(second, EngineVersions.folderOf(NEXT), 'theme.js'), '\n// the next one');
    fs.writeFileSync(path.join(second, EngineVersions.FILE), JSON.stringify({ versions: [CURRENT, NEXT] }));
  });
  afterAll(async () => {
    await host?.close();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it('has every file and header the build says, for a version and for the next beside it', async () => {
    await publish('first', CURRENT);
    const url = await publish('second', NEXT);
    expect(await named(url)).toEqual([CURRENT, NEXT]);
    expect(await new SiteCheck(url, siteOf('second')).run([NEXT])).toEqual([]);
    // The first one is not in the second's build, and is as it was.
    fs.copyFileSync(path.join(siteOf('second'), EngineVersions.FILE), path.join(siteOf('first'), EngineVersions.FILE));
    expect(await new SiteCheck(url, siteOf('first')).run([CURRENT])).toEqual([]);
    fs.writeFileSync(path.join(siteOf('first'), EngineVersions.FILE), JSON.stringify({ versions: [CURRENT] }));
  }, 180_000);

  it('goes back to the start page of the first, and every version stays', async () => {
    const url = await publish('first', null);
    expect(await named(url)).toEqual([CURRENT]);
    expect([await status(`${url}v${CURRENT}/`), await status(`${url}v${NEXT}/`)]).toEqual([200, 200]);
    expect(await named(await publish('second', null))).toEqual([CURRENT, NEXT]);
  }, 180_000);

  it('takes no other build of a version', async () => {
    const theme = path.join(siteOf('second'), EngineVersions.folderOf(NEXT), 'theme.js');
    const before = fs.readFileSync(theme);
    fs.appendFileSync(theme, '\n// another');
    await expect(publish('second', NEXT)).rejects.toThrow(`FluidCAD ${NEXT} is on the host already, and is another build`);
    fs.writeFileSync(theme, before);
    await publish('second', NEXT);
  }, 180_000);

  it('is rid of its service worker by a start page without one', async () => {
    await ServiceWorkerBuild.write(siteOf('second'), true);
    ServiceWorkerBuild.list(siteOf('second'), [SERVICE_WORKER, `${EngineVersions.folderOf(NEXT)}/`]);
    const url = await publish('second', null);
    const answer = await fetch(url + SERVICE_WORKER);
    expect(await answer.text()).toContain('unregister');
    expect(answer.headers.get('cache-control')).toBe('no-cache');
  }, 180_000);
});
