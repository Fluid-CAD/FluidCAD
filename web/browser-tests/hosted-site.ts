import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalHost } from '../hosting/local-host.ts';
import { Bucket } from '../hosting/release-record.ts';
import { SiteStage } from '../hosting/site-stage.ts';
import { SiteHeaders } from '../site-headers.ts';
import { EngineVersions } from '../start/engine-versions.ts';
import type { ServedSite } from './browser.ts';

/** A built site as Cloudflare would serve it, on this machine: the versions in a bucket, and the code that hands them out in Cloudflare's own runtime. */
export class HostedSite implements ServedSite {
  private worker = '';
  url = '';

  private constructor(private readonly folder: string, private readonly hub: string, private readonly own: string, private readonly host: LocalHost, private readonly stage: SiteStage) {}

  static async start(folder: string, hub: string): Promise<HostedSite> {
    const own = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-hosted-'));
    // To compress well takes a minute, and is no other for a browser.
    const site = new HostedSite(folder, hub, own, new LocalHost(path.join(own, 'host')), new SiteStage(path.join(own, 'site'), path.join(own, 'stage'), 4));
    site.worker = await SiteStage.worker();
    for (const version of fs.readdirSync(folder).map(EngineVersions.versionOf).filter((name) => name !== null)) {
      await site.add(version);
    }
    site.refresh();
    site.url = await site.host.serve('live', 0, site.stage.pages);
    return site;
  }

  async add(version: string): Promise<void> {
    this.copy();
    const { record, uploads } = await this.stage.release(version);
    const file = path.join(this.own, 'record.json');
    fs.writeFileSync(file, JSON.stringify(record));
    await this.host.put([...uploads, { key: Bucket.recordKey(version), file }]);
  }

  refresh(): void {
    this.copy();
    this.stage.putPages(this.worker);
  }

  close = async (): Promise<void> => {
    await this.host.close();
    fs.rmSync(this.own, { recursive: true, force: true });
  };

  /** The site with another hub in the usual one's place, as `web/serve.ts` puts it there. */
  private copy(): void {
    const site = path.join(this.own, 'site');
    fs.rmSync(site, { recursive: true, force: true });
    fs.cpSync(this.folder, site, { recursive: true });
    for (const name of SiteStage.filesOf(site).filter((file) => file.endsWith('.html') || path.basename(file) === SiteHeaders.VERSION_FILE)) {
      const file = path.join(site, name);
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll(SiteHeaders.HUB, this.hub));
    }
  }
}
