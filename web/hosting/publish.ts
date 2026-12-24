// Releases the browser version. Without a flag it changes nothing anywhere:
//
//   npm run publish:web                      builds the site, and says what a release would do
//   npm run publish:web -- --local           releases to a copy of the host on this machine, for `npm run serve:hosting`
//   npm run publish:web -- --upload          releases to Cloudflare, by your own login there
//
// and with one of the two:
//
//   --start-page          the start page alone; the version is not touched
//   --no-service-worker   the site without its service worker, which then leaves every browser that has it
//   --versions=0.3.0      the start page names these and no others, for going back to an earlier release
//   --no-build            `web/dist` as it is
//   --untagged            releases a version from a commit that is not its tag's
//
// README.md says when to use which.

import { execFileSync, spawnSync } from 'child_process';
import path from 'path';
import { parseArgs } from 'util';
import { WebBuild } from '../build.ts';
import { EngineBuild } from '../engine-build.ts';
import { EngineVersions } from '../start/engine-versions.ts';
import { CloudflareHost, WranglerBucket, type Host } from './host.ts';
import { LocalHost } from './local-host.ts';
import { Publisher } from './publisher.ts';
import { SiteCheck } from './site-check.ts';
import { SiteStage } from './site-stage.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

class PublishCommand {
  static async run(): Promise<void> {
    const { values } = parseArgs({
      options: {
        upload: { type: 'boolean', default: false }, local: { type: 'boolean', default: false }, 'start-page': { type: 'boolean', default: false },
        'service-worker': { type: 'boolean', default: true }, versions: { type: 'string' }, build: { type: 'boolean', default: true }, untagged: { type: 'boolean', default: false },
      },
      allowNegative: true,
    });
    if (values.upload && values.local) {
      throw new Error('--upload or --local, not both.');
    }
    const version = values['start-page'] ? null : EngineBuild.version;
    const refusal = version === null ? null : PublishCommand.refusal(version, values.untagged);
    if (values.upload && refusal !== null) {
      throw new Error(refusal);
    }
    const local = values.local ? new LocalHost(path.join(SiteStage.OUTPUT, 'local')) : null;
    const host: Host | null = values.upload ? new CloudflareHost() : local;
    try {
      const named = values.versions !== undefined ? EngineVersions.named(values.versions) : host === null ? [] : await Publisher.released(host);
      const stage = new SiteStage(WebBuild.OUTPUT, SiteStage.OUTPUT);
      if (values.build) {
        PublishCommand.build(named, values['service-worker']);
      }
      PublishCommand.mustName(stage, named);
      await (host === null ? PublishCommand.tell(stage, version, refusal) : PublishCommand.release(host, stage, version));
    } finally {
      await local?.close();
    }
  }

  private static async release(host: Host, stage: SiteStage, version: string | null): Promise<void> {
    const url = await new Publisher({
      host, stage, say: (line) => console.log(line),
      check: async (address, versions) => {
        const check = new SiteCheck(address, WebBuild.OUTPUT);
        const problems = await check.run(versions);
        if (problems.length > 0) {
          throw new Error(`${address} is not as it was built. The site was left as it is.\n  ${problems.join('\n  ')}`);
        }
      },
    }).run(version);
    console.log(`Released: ${url}`);
    console.log(host instanceof LocalHost ? 'Look at it with `npm run serve:hosting`.' : 'Now check the site at its own address: `npm run check:web`.');
  }

  /** The dry run. */
  private static async tell(stage: SiteStage, version: string | null, refusal: string | null): Promise<void> {
    await stage.writePages();
    const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
    console.log('\nNothing was uploaded. With --upload this would:');
    if (version !== null) {
      const { record, uploads } = await stage.release(version);
      const files = Object.values(record.files);
      const sum = (sizes: number[]) => megabytes(sizes.reduce((all, size) => all + size, 0));
      console.log(`  put FluidCAD ${version} into the bucket ${WranglerBucket.NAME}: ${files.length} files of ${sum(files.map(({ bytes }) => bytes))}, ${sum(files.map(({ bytes, brotli }) => brotli?.bytes ?? bytes))} as browsers get them, in ${uploads.length} objects`);
    }
    console.log(`  wrangler ${CloudflareHost.deployCommand(path.relative(import.meta.dirname, stage.pages), 'next').join(' ')}`);
    console.log('  check every file and header at the address that gives');
    console.log(`  wrangler ${CloudflareHost.deployCommand(path.relative(import.meta.dirname, stage.pages), 'live').join(' ')}`);
    console.log(`The start page names ${stage.versions.join(', ')}, and with --upload every version released before.`);
    if (refusal !== null) {
      console.log(`From here it would refuse: ${refusal}`);
    }
  }

  private static build(released: string[], hasServiceWorker: boolean): void {
    const { status } = spawnSync('npm', ['run', 'build:web', '--', `--released=${released.join(',')}`, ...hasServiceWorker ? [] : ['--no-service-worker']], { cwd: REPO_ROOT, stdio: 'inherit' });
    if (status !== 0) {
      throw new Error('The build failed.');
    }
  }

  private static mustName(stage: SiteStage, released: string[]): void {
    const expected = new Set([...released, EngineBuild.version]);
    const named = new Set(stage.versions);
    if (expected.symmetricDifference(named).size > 0) {
      throw new Error(`The start page in web/dist names ${[...named].join(', ')} where it has to name ${[...expected].join(', ')}: run this without --no-build.`);
    }
  }

  /** Why this is no commit to release `version` from, null when it is one. What is uploaded as a version stays for good, so it has to be the version as everybody has it. */
  private static refusal(version: string, isUntagged: boolean): string | null {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
    if (git('status', '--porcelain', '--untracked-files=no').length > 0) {
      return 'There are changes that are not committed.';
    }
    return isUntagged || git('tag', '--points-at', 'HEAD').includes(`v${version}`)
      ? null
      : `This is not the commit of the tag v${version}. A version is released once and for good: check the tag out first. --untagged releases it from here all the same.`;
  }
}

await PublishCommand.run().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
