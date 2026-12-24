// What a scene costs in the browser version, from the engine to the screen:
//
//   npm run build:web && (cd web/browser-tests && npm ci)
//   BROWSER=chromium npx tsx web/browser-tests/perf/scene-load.ts
//   … --cases=small,heavy,assembly --opens=2 --edits=3 --site=<another web/dist> --json=<file>
//
// BROWSER is chromium or firefox, and chromium when not said. The desktop's numbers of such an assembly are `scripts/perf/assembly-load.mjs`'s.
// Each case is opened in a new browser, `--opens` times, and edited `--edits`
// times in each: the engine's cache, the page's and the kernel are as a user has them.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { EngineBuild } from '../../engine-build.ts';
import { SiteServer } from '../../serve.ts';
import { EngineVersions } from '../../start/engine-versions.ts';
import { BROWSER, NO_HUB, openBrowser } from '../browser.ts';
import { WebPage } from '../web-page.ts';
import { PerfProjects, type PerfCase } from './perf-projects.ts';
import { probePage, probeWorker, type PageProbe, type SceneTrip } from './probes.ts';

/** What is read of the page's own `SceneTimingRecord` (ui/src/scene/scene-timings.ts). */
type PageTiming = { version?: number; parseMs: number; prepareMs: number; viewMs?: number; applyMs?: number; frameMs?: number; whole: number };

/** One scene's numbers by name, in ms but for the sizes. */
type Sample = Record<string, number>;

const { values: options } = parseArgs({
  options: {
    cases: { type: 'string', default: 'small,heavy,assembly' },
    opens: { type: 'string', default: '2' },
    edits: { type: 'string', default: '3' },
    site: { type: 'string', default: path.join(import.meta.dirname, '../../dist') },
    json: { type: 'string' },
  },
});

/** Chromium with the machine's own graphics, which it leaves alone without a window otherwise, and with what it knows of its memory. */
function openMeasured(): Promise<Browser> {
  return BROWSER === 'chromium' ? chromium.launch({
    args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-features=Vulkan', '--enable-precise-memory-info', '--js-flags=--expose-gc'],
  }) : openBrowser();
}

/** A copy of a built site whose worker starts with the probe. */
class ProbedSite {
  private constructor(private readonly folder: string, readonly editor: string, private readonly stop: () => Promise<void>) {}

  static async serve(built: string): Promise<ProbedSite> {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-perf-'));
    fs.cpSync(built, folder, { recursive: true });
    const version = EngineVersions.folderOf(EngineBuild.version);
    const engine = path.join(folder, version, EngineBuild.FOLDER);
    for (const name of fs.readdirSync(engine).filter((file) => /^worker-.*\.js$/.test(file))) {
      const file = path.join(engine, name);
      // What tsx makes of a function calls this helper of its own.
      fs.writeFileSync(file, `{const __name = (it) => it; (${probeWorker})();}\n${fs.readFileSync(file, 'utf8')}`);
    }
    const { url, close } = await SiteServer.start({ site: folder, hub: NO_HUB });
    return new ProbedSite(folder, `${url}${version}/`, close);
  }

  async close(): Promise<void> {
    await this.stop();
    fs.rmSync(this.folder, { recursive: true });
  }
}

/** The memory of the processes this one started, and theirs. */
class ProcessMemory {
  /** MB: what they have now, shared pages divided, and the sum of the most each ever had. */
  static ofChildren(): { now: number; peak: number } {
    let now = 0;
    let peak = 0;
    for (const pid of ProcessMemory.descendants(process.pid)) {
      now += ProcessMemory.read(`/proc/${pid}/smaps_rollup`, /^Pss:\s+(\d+)/m);
      peak += ProcessMemory.read(`/proc/${pid}/status`, /^VmHWM:\s+(\d+)/m);
    }
    return { now: now / 1024, peak: peak / 1024 };
  }

  private static descendants(pid: number): number[] {
    // A process is the child of the thread that started it.
    const children = ProcessMemory.threads(pid).flatMap((thread) => ProcessMemory.text(`/proc/${pid}/task/${thread}/children`).split(' ').filter(Boolean).map(Number));
    return children.flatMap((child) => [child, ...ProcessMemory.descendants(child)]);
  }

  private static threads(pid: number): string[] {
    try {
      return fs.readdirSync(`/proc/${pid}/task`);
    } catch {
      return [];
    }
  }

  private static read(file: string, line: RegExp): number {
    return Number(line.exec(ProcessMemory.text(file))?.[1] ?? 0);
  }

  private static text(file: string): string {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch {
      return '';
    }
  }
}

/** One project open in a browser of its own. */
class PerfRun {
  private constructor(private readonly page: Page, private readonly perfCase: PerfCase) {}

  static async open(context: BrowserContext, site: ProbedSite, perfCase: PerfCase): Promise<PerfRun> {
    await WebPage.give(context, { name: perfCase.name, files: perfCase.files });
    await context.addInitScript(`{const __name = (it) => it; (${probePage})();}`);
    const page = await context.newPage();
    page.setDefaultTimeout(120_000);
    await page.goto(site.editor);
    return new PerfRun(page, perfCase);
  }

  /** The first scene, from the page's own beginning. */
  async opening(): Promise<Sample> {
    const trip = await this.shown(0);
    const origin = await this.page.evaluate(() => performance.timeOrigin);
    return { total: trip.shown - origin, 'page and kernel': trip.began - origin, ...await this.sample(trip) };
  }

  /** The editor comes after the first scene, and has the engine show it again. */
  async settle(): Promise<void> {
    await this.page.waitForFunction(() => ((globalThis as any).perfProbe as PageProbe).types.includes('editor-capabilities'));
    await this.page.waitForTimeout(1_500);
  }

  async edit(name: string, n: number): Promise<Sample> {
    const before = Math.max(...(await this.trips()).map(({ version }) => version));
    const { path: file, content } = this.perfCase.edits[name](n);
    await this.page.evaluate(() => { ((globalThis as any).perfProbe as PageProbe).takeBlocks(); });
    const asked = await this.page.evaluate(async (body) => {
      const at = performance.timeOrigin + performance.now();
      await ((globalThis as any).perfProbe as PageProbe).ask('POST', 'api/render', body);
      return at;
    }, { filePath: `/projects/${this.perfCase.name}/${file}`, code: content, keepCurrent: true });
    const trip = await this.shown(before);
    return { total: trip.shown - asked, ...await this.sample(trip) };
  }

  /** MB, after what is no longer used is let go of: the page's script, where the browser tells, and all of the browser's processes. */
  async memory(): Promise<Sample> {
    // The kernel's threads are workers as well, and wait where nothing can be asked of them.
    for (const thread of [this.page, ...this.page.workers().filter((worker) => worker.url().includes('/engine/worker-'))]) {
      await thread.evaluate(() => { (globalThis as any).gc?.(); });
    }
    await this.page.waitForTimeout(500);
    const heap = await this.page.evaluate(() => (performance as any).memory?.usedJSHeapSize / 2 ** 20);
    const { now, peak } = ProcessMemory.ofChildren();
    return { ...(heap ? { "page's script": heap } : {}), processes: now, 'processes, most': peak };
  }

  private trips(): Promise<SceneTrip[]> {
    return this.page.evaluate(() => ((globalThis as any).perfProbe as PageProbe).trips);
  }

  /** The first scene after version `before`, once it is on screen. */
  private async shown(before: number): Promise<SceneTrip> {
    await this.page.waitForFunction((version) => ((globalThis as any).perfProbe as PageProbe).trips.some((trip) => trip.version > version && trip.shown && trip.sent), before);
    return (await this.trips()).find(({ version, shown, sent }) => version > before && shown && sent)!;
  }

  private async sample(trip: SceneTrip): Promise<Sample> {
    const { timing, blocks } = await this.page.evaluate((version) => ({
      timing: ((globalThis as any).__fluidcadSceneTimings as PageTiming[]).find((record) => record.version === version)!,
      blocks: ((globalThis as any).perfProbe as PageProbe).takeBlocks(),
    }), trip.version);
    return {
      engine: trip.serialized - trip.serializeMs - trip.began,
      serialize: trip.serializeMs,
      post: trip.postMs,
      cross: trip.arrived - trip.sent,
      read: trip.readMs,
      parse: timing.parseMs,
      meshes: timing.prepareMs,
      view: timing.viewMs ?? 0,
      'other page work': (timing.applyMs ?? 0) - (timing.viewMs ?? 0),
      frame: timing.frameMs ?? 0,
      'longest block': blocks.longest,
      'text kB': trip.text / 1e3,
      'binary kB': trip.binary / 1e3,
      'shapes sent': timing.whole,
    };
  }
}

/** Many samples of the same thing. */
class Samples {
  private readonly rows = new Map<string, Sample[]>();

  add(name: string, sample: Sample): void {
    this.rows.set(name, [...this.rows.get(name) ?? [], sample]);
  }

  /** Median, with the least and the most. */
  print(): void {
    for (const [name, samples] of this.rows) {
      console.log(`\n${name} (${samples.length})`);
      for (const key of Object.keys(samples[0])) {
        const values = samples.map((sample) => sample[key]).sort((a, b) => a - b);
        const middle = (values[Math.floor((values.length - 1) / 2)] + values[Math.ceil((values.length - 1) / 2)]) / 2;
        const digits = middle < 100 ? 1 : 0;
        console.log(`  ${key.padEnd(18)} ${middle.toFixed(digits).padStart(9)}   ${values[0].toFixed(digits)} to ${values.at(-1)!.toFixed(digits)}`);
      }
    }
  }

  toJSON(): object {
    return Object.fromEntries(this.rows);
  }
}

const load = () => os.loadavg()[0].toFixed(1);
console.log(`${BROWSER}, ${options.site}; load ${load()} of ${os.cpus().length}`);
const site = await ProbedSite.serve(options.site);
const samples = new Samples();
try {
  for (const perfCase of PerfProjects.all().filter(({ name }) => options.cases.split(',').includes(name))) {
    for (let open = 0; open < Number(options.opens); open++) {
      const browser = await openMeasured();
      try {
        const run = await PerfRun.open(await browser.newContext(WebPage.CONTEXT), site, perfCase);
        samples.add(`${perfCase.name}: open`, await run.opening());
        await run.settle();
        for (const name of Object.keys(perfCase.edits)) {
          for (let n = 1; n <= Number(options.edits); n++) {
            samples.add(`${perfCase.name}: ${name}`, await run.edit(name, n));
          }
        }
        samples.add(`${perfCase.name}: memory, MB`, await run.memory());
      } finally {
        await browser.close();
      }
    }
  }
} finally {
  await site.close();
}
samples.print();
console.log(`\nload ${load()} at the end`);
if (options.json) {
  fs.writeFileSync(options.json, JSON.stringify(samples, null, 1));
}
