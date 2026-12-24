import fs from 'fs';
import path from 'path';
import type { Host } from './host.ts';
import { Bucket, type ReleaseRecord } from './release-record.ts';
import type { SiteStage } from './site-stage.ts';
import { inTemporaryFolder } from './temporary-folder.ts';

export interface PublisherOptions {
  host: Host;
  stage: SiteStage;
  /** Asks the site at `url` for everything, `versions` too, and throws when something is not as it was built. */
  check(url: string, versions: string[]): Promise<void>;
  say(line: string): void;
}

/**
 * Puts a build on the host. Everything goes there under a name nothing else
 * has, and is looked at there, before the one step that shows it to anybody:
 * the start page, which names the version, comes last. So a run that is cut
 * short leaves the site as it was, and is simply run again.
 */
export class Publisher {
  constructor(private readonly options: PublisherOptions) {}

  /** The versions that were released to `host`. */
  static async released(host: Host): Promise<string[]> {
    const text = await host.read(Bucket.RELEASED);
    return text === null ? [] : (JSON.parse(text) as { versions: string[] }).versions;
  }

  /** @param version The one to release with the start page; null for the start page alone. */
  async run(version: string | null): Promise<string> {
    const { host, stage, check, say } = this.options;
    const { versions } = stage;
    // First, so that a build the host would not take stops everything.
    await stage.writePages();
    if (version !== null) {
      await this.release(version);
    }
    for (const named of versions) {
      if (await host.read(Bucket.recordKey(named)) === null) {
        throw new Error(`The start page names FluidCAD ${named}, which is not on the host.`);
      }
    }
    say('Deploying the start page to an address of its own, to look at it');
    const next = await host.deploy(stage.pages, 'next');
    await check(next, version === null ? [] : [version]);
    const released = await Publisher.released(host);
    const all = [...new Set([...released, ...versions])];
    if (all.length > released.length) {
      await this.putJson(Bucket.RELEASED, { versions: all });
    }
    say('Deploying it to the site');
    return host.deploy(stage.pages, 'live');
  }

  private async release(version: string): Promise<void> {
    const { host, stage, say } = this.options;
    const { record, uploads } = await stage.release(version);
    const there = await host.read(Bucket.recordKey(version));
    if (there !== null) {
      Publisher.mustBeSame(version, JSON.parse(there) as ReleaseRecord, record);
      say(`FluidCAD ${version} is on the host already, as it is here`);
      return;
    }
    say(`Uploading FluidCAD ${version}: ${uploads.length} files`);
    await host.put(uploads);
    await this.putJson(Bucket.recordKey(version), record);
  }

  /** The compressed forms may differ: another Node compresses otherwise, to the same content. */
  private static mustBeSame(version: string, there: ReleaseRecord, here: ReleaseRecord): void {
    const different = [...new Set([...Object.keys(there.files), ...Object.keys(here.files)])].filter((name) => there.files[name]?.hash !== here.files[name]?.hash);
    if (different.length > 0 || there.headers !== here.headers) {
      throw new Error(`FluidCAD ${version} is on the host already, and is another build: ${different.length} files differ (${different.slice(0, 5).join(', ')}). A released version never changes: raise the version, or publish the start page alone with --start-page.`);
    }
  }

  private putJson(key: string, content: unknown): Promise<void> {
    return inTemporaryFolder(async (folder) => {
      const file = path.join(folder, 'content.json');
      fs.writeFileSync(file, JSON.stringify(content));
      await this.options.host.put([{ key, file }]);
    });
  }
}
