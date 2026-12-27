// Viewport frame timings in a real browser: what turning, zooming and
// hovering a model costs per frame, on the built page (ui/dist) behind the
// built server (server/dist).
//
//   npm run build:lib && npm run build:server && npm run build:ui
//   node scripts/perf/viewport-frames.mjs <project> <file> [options]
//
// `project` is a folder the server may write to (it plants its engine link
// and `.fluidcad/` there): measure a copy, not a project that is open in the
// app. `file` is the model to open, relative to the project. For the run the
// project's saved tabs are that one file, so the page opens on it and on
// nothing else; the tabs it had are put back after.
//
// The server renders the file before the page is opened, so the page's times
// are the page's and not the engine's. The page then opens the file again as
// its saved tab, which the server answers from its cache: two scenes arrive,
// the first whole (a first open) and the second by reference to the meshes
// the page already holds (what coming back to a model costs).
//
//   --size 1920x1080     the page, in CSS pixels (default 1920x1080)
//   --dpr 1              device pixel ratio (default 1)
//   --frames 120         frames per gesture leg (default 120)
//   --gl vulkan          vulkan (the machine's GPU, the default) or swiftshader
//   --uncapped           no frame-rate limit: the interval is the frame's cost
//   --census             count every WebGL call (slows the page: no timings)
//   --ui <dir>           serve the page from another build of ui/dist (A/B)
//   --scenarios a,b      orbit, zoom, hover, still (default: all)
//   --json <file>        write the numbers there too
//   --screenshot <file>  a picture of the page once the model is up
//   --profile <file>     a CPU profile of one scenario (open it in DevTools),
//                        and the functions it spent the most time in. Names
//                        read best against an unminified build of the page:
//                        npx vite build --config ui/vite.config.ts --minify false --outDir <dir>
//                        then --ui <dir>
//   --profile-of orbit   the scenario to profile (default orbit)
//
// What a frame's numbers are:
//   js        the page's own work in the frame's animation callbacks: the
//             camera step and three.js walking the scene and issuing the draws
//   sync      js, then waiting for the GPU to have drawn them (a pixel read
//             back): the whole cost of the frame, as nothing else is pending
//   interval  from one frame's start to the next: what the eye gets. Capped
//             at the display rate unless --uncapped.
//   draws     WebGL draw calls; tris / segs the triangles and the fat-line
//             segments they drew
// Each is given as median/95th percentile over the scenario's frames: a turn
// (orbit), a zoom in and back out, the pointer moved across the model with
// no button down (hover: every move picks what is under it, and the pick is
// part of the frame's js), and all but the same picture drawn again and
// again (still). Before them it says what the scene is made of: the objects
// three.js walks every frame, and what building each scene's meshes cost.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(import.meta.dirname, '../..');
const SERVER_ENTRY = path.join(REPO, 'server/dist/index.js');
// Playwright is the browser suites' dependency, not the package's.
const { chromium } = createRequire(path.join(REPO, 'ui/touch-tests/package.json'))('playwright');

const args = process.argv.slice(2);
const positional = [];
const options = {};
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (!arg.startsWith('--')) {
    positional.push(arg);
  } else if (['--uncapped', '--census'].includes(arg)) {
    options[arg.slice(2)] = true;
  } else {
    options[arg.slice(2)] = args[++i];
  }
}
const [projectArg, fileArg] = positional;
if (!projectArg || !fileArg) {
  process.stderr.write('usage: viewport-frames.mjs <project> <file> [--size WxH] [--dpr N] [--frames N] [--gl vulkan|swiftshader] [--uncapped] [--census] [--ui dir] [--scenarios list] [--json file] [--screenshot file] [--profile file [--profile-of scenario]]\n');
  process.exit(2);
}
const PROJECT = path.resolve(projectArg);
const FILE = path.resolve(PROJECT, fileArg);
const [WIDTH, HEIGHT] = (options.size ?? '1920x1080').split('x').map(Number);
const DPR = Number(options.dpr ?? 1);
const FRAMES = Number(options.frames ?? 120);
const GL = options.gl ?? 'vulkan';
const SCENARIOS = (options.scenarios ?? 'orbit,zoom,hover,still').split(',');
const UI_DIR = options.ui ? path.resolve(options.ui) : null;
const PROFILED = options.profile ? options['profile-of'] ?? 'orbit' : null;

const log = (line) => process.stderr.write(`${line}\n`);

async function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/**
 * The page opens the tab its project had active when it was last closed
 * (`.fluidcad/editor-state.json`): make that `FILE` alone for the run.
 * Returns what puts the project's own tabs back.
 */
function openProjectOnFile() {
  const folder = path.join(PROJECT, '.fluidcad');
  const saved = path.join(folder, 'editor-state.json');
  const before = fs.existsSync(saved) ? fs.readFileSync(saved) : null;
  const tab = path.relative(PROJECT, FILE);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(saved, `${JSON.stringify({ openTabs: [tab], activeTab: tab }, null, 2)}\n`);
  return () => {
    if (before) {
      fs.writeFileSync(saved, before);
    } else {
      fs.rmSync(saved, { force: true });
    }
  };
}

/** The built server over `PROJECT`, with preferences of its own. */
async function startServer(scratch) {
  const port = await freePort();
  const logFile = fs.openSync(path.join(scratch, 'server.log'), 'w');
  const child = spawn(process.execPath, ['--enable-source-maps', SERVER_ENTRY], {
    cwd: REPO,
    env: {
      ...process.env,
      XDG_CONFIG_HOME: path.join(scratch, 'xdg'),
      FLUIDCAD_SERVER_PORT: String(port),
      FLUIDCAD_WORKSPACE_PATH: PROJECT,
    },
    stdio: ['ignore', logFile, logFile],
  });
  fs.closeSync(logFile);
  const url = `http://localhost:${port}`;
  const deadline = Date.now() + 120_000;
  for (;;) {
    if (child.exitCode !== null) {
      throw new Error(`The server exited with code ${child.exitCode}; see ${path.join(scratch, 'server.log')}`);
    }
    if (await fetch(url).then((response) => response.ok, () => false)) {
      break;
    }
    if (Date.now() > deadline) {
      throw new Error(`The server did not answer at ${url} within two minutes.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return { url, child };
}

async function stopServer(child) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const gone = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  const killer = setTimeout(() => child.kill('SIGKILL'), 5_000);
  await gone;
  clearTimeout(killer);
}

/**
 * Runs in the page before any of its own code. Every animation callback of a
 * frame goes through one real `requestAnimationFrame`, so a frame's work is
 * timed whole; the draw calls are counted where they are issued.
 */
function probe(census) {
  const state = {
    recording: false,
    everyFrame: false,
    sync: false,
    frames: [],
    calls: {},
    draws: 0,
    tris: 0,
    segs: 0,
    gl: null,
  };
  window.__viewportProbe = state;

  // three.js announces every scene and renderer it makes to its devtools
  // hook: that is how the scene is found here, with nothing asked of the page.
  state.scenes = [];
  const devtools = new EventTarget();
  devtools.addEventListener('observe', (event) => {
    if (event.detail?.isScene) {
      state.scenes.push(event.detail);
    }
  });
  window.__THREE_DEVTOOLS__ = devtools;

  const TRIANGLES = 4;
  const counted = (proto, name, measure) => {
    const original = proto[name];
    if (typeof original !== 'function') {
      return;
    }
    proto[name] = function (...callArgs) {
      state.draws++;
      state.gl = this;
      measure(callArgs);
      return original.apply(this, callArgs);
    };
  };
  for (const proto of [window.WebGL2RenderingContext?.prototype, window.WebGLRenderingContext?.prototype]) {
    if (!proto) {
      continue;
    }
    counted(proto, 'drawElements', ([mode, count]) => { if (mode === TRIANGLES) state.tris += count / 3; });
    counted(proto, 'drawArrays', ([mode, , count]) => { if (mode === TRIANGLES) state.tris += count / 3; });
    counted(proto, 'drawRangeElements', ([mode, , , count]) => { if (mode === TRIANGLES) state.tris += count / 3; });
    // A fat line: the band's own triangles, once per segment.
    counted(proto, 'drawElementsInstanced', ([mode, count, , , instances]) => {
      if (mode === TRIANGLES) state.tris += (count / 3) * instances;
      state.segs += instances;
    });
    counted(proto, 'drawArraysInstanced', ([mode, , count, instances]) => {
      if (mode === TRIANGLES) state.tris += (count / 3) * instances;
      state.segs += instances;
    });
    if (census) {
      for (const name of Object.getOwnPropertyNames(proto)) {
        const descriptor = Object.getOwnPropertyDescriptor(proto, name);
        if (!descriptor || typeof descriptor.value !== 'function' || name.startsWith('draw') || name === 'constructor') {
          continue;
        }
        const original = descriptor.value;
        proto[name] = function (...callArgs) {
          state.calls[name] = (state.calls[name] ?? 0) + 1;
          return original.apply(this, callArgs);
        };
      }
    }
  }

  const pixel = new Uint8Array(4);
  const realRaf = window.requestAnimationFrame.bind(window);
  let queue = new Map();
  let nextId = 1;
  let scheduled = false;
  const frame = (time) => {
    scheduled = false;
    const callbacks = queue;
    queue = new Map();
    const before = { draws: state.draws, tris: state.tris, segs: state.segs };
    // The calls of this frame alone.
    const calls = census ? (state.calls = {}) : undefined;
    const start = performance.now();
    for (const callback of callbacks.values()) {
      try {
        callback(time);
      } catch (error) {
        console.error(error);
      }
    }
    const js = performance.now() - start;
    const draws = state.draws - before.draws;
    let sync = js;
    if (state.sync && draws > 0 && state.gl) {
      // Chromium's finish() only flushes; reading a pixel back waits for the
      // GPU to have drawn everything issued so far.
      state.gl.readPixels(0, 0, 1, 1, state.gl.RGBA, state.gl.UNSIGNED_BYTE, pixel);
      sync = performance.now() - start;
    }
    // A frame that draws nothing is no frame of the view, unless the work
    // being measured is what happens before the draw (a hover's pick).
    if (state.recording && (draws > 0 || state.everyFrame)) {
      state.frames.push({ t: time, js, sync, draws, tris: state.tris - before.tris, segs: state.segs - before.segs, calls });
    }
  };
  window.requestAnimationFrame = (callback) => {
    const id = nextId++;
    queue.set(id, callback);
    if (!scheduled) {
      scheduled = true;
      realRaf(frame);
    }
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    queue.delete(id);
  };
}

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];

function summarize(frames) {
  if (frames.length === 0) {
    return null;
  }
  const of = (pick) => frames.map(pick).sort((a, b) => a - b);
  const stat = (values) => ({
    median: round(percentile(values, 0.5)),
    p95: round(percentile(values, 0.95)),
    max: round(values[values.length - 1]),
  });
  const intervals = [];
  for (let i = 1; i < frames.length; i++) {
    intervals.push(frames[i].t - frames[i - 1].t);
  }
  intervals.sort((a, b) => a - b);
  const span = frames[frames.length - 1].t - frames[0].t;
  return {
    frames: frames.length,
    fps: span > 0 ? round(((frames.length - 1) * 1000) / span) : null,
    js: stat(of((f) => f.js)),
    sync: stat(of((f) => f.sync)),
    interval: intervals.length ? stat(intervals) : null,
    draws: percentile(of((f) => f.draws), 0.5),
    tris: Math.round(percentile(of((f) => f.tris), 0.5)),
    segs: Math.round(percentile(of((f) => f.segs), 0.5)),
  };
}

const round = (value) => Math.round(value * 100) / 100;

/** The functions a CPU profile spent the most time in themselves, as lines to print. */
function hottest(profile, count) {
  const selfTime = new Map();
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  let total = 0;
  profile.samples.forEach((id, i) => {
    const node = nodes.get(id);
    const delta = profile.timeDeltas[i] ?? 0;
    total += delta;
    if (!node) {
      return;
    }
    const { functionName, url, lineNumber } = node.callFrame;
    const key = `${functionName || '(anonymous)'}  ${url.split('/').pop() ?? ''}:${lineNumber + 1}`;
    selfTime.set(key, (selfTime.get(key) ?? 0) + delta);
  });
  return [...selfTime.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([key, micros]) => `  ${(micros / 1000).toFixed(1).padStart(8)} ms ${((micros / total) * 100).toFixed(1).padStart(5)} %  ${key}`);
}

/** One step of a gesture per frame of the page, so every build draws the same sweep. */
async function perFrame(page, steps, step) {
  for (let i = 0; i < steps; i++) {
    await step(i);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
  }
}

/**
 * The frames the page draws while `run` runs — every frame, drawn or not,
 * with `everyFrame`; `profiler`, when given, samples the page's CPU meanwhile.
 */
async function record(page, sync, run, profiler = null, everyFrame = false) {
  await page.evaluate(({ withSync, all }) => {
    const state = window.__viewportProbe;
    state.frames = [];
    state.sync = withSync;
    state.everyFrame = all;
    state.recording = true;
  }, { withSync: sync, all: everyFrame });
  if (profiler) {
    await profiler.send('Profiler.enable');
    await profiler.send('Profiler.setSamplingInterval', { interval: 100 });
    await profiler.send('Profiler.start');
  }
  await run();
  if (profiler) {
    const { profile } = await profiler.send('Profiler.stop');
    fs.writeFileSync(path.resolve(options.profile), JSON.stringify(profile));
    result.hottest = hottest(profile, 30);
  }
  return page.evaluate(() => {
    const state = window.__viewportProbe;
    state.recording = false;
    state.sync = false;
    return state.frames;
  });
}

/** Wait until the page has drawn nothing for `quietMs`. */
async function settle(page, quietMs = 600) {
  await page.evaluate((quiet) => new Promise((resolve) => {
    const state = window.__viewportProbe;
    let last = state.draws;
    let since = performance.now();
    const check = () => {
      if (state.draws !== last) {
        last = state.draws;
        since = performance.now();
      }
      if (performance.now() - since >= quiet) {
        resolve();
      } else {
        setTimeout(check, 50);
      }
    };
    check();
  }), quietMs);
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-viewport-frames-'));
const restoreTabs = openProjectOnFile();
let server = null;
let browser = null;
const result = { project: PROJECT, file: fileArg, size: [WIDTH, HEIGHT], dpr: DPR, gl: GL, uncapped: !!options.uncapped, ui: UI_DIR ?? 'ui/dist' };
try {
  server = await startServer(scratch);
  // Rendered before the page asks: see the note on the two scenes above.
  await fetch(`${server.url}/api/files/open`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: FILE }),
  });

  const glArgs = GL === 'swiftshader'
    ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    : ['--use-angle=vulkan', '--enable-features=Vulkan', '--enable-gpu'];
  const rateArgs = options.uncapped ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : [];
  browser = await chromium.launch({
    headless: true,
    channel: 'chromium',
    args: [...glArgs, ...rateArgs, '--ignore-gpu-blocklist', '--enable-webgl'],
  });
  const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: DPR });
  const page = await context.newPage();
  page.on('pageerror', (error) => log(`page error: ${error.message}`));
  await page.addInitScript(probe, !!options.census);
  if (UI_DIR) {
    // The page's own files from another build; everything else is the server's.
    await page.route((url) => url.origin === server.url, async (route) => {
      const { pathname } = new URL(route.request().url());
      if (route.request().method() !== 'GET' || pathname.startsWith('/api/') || pathname === '/' || pathname === '/index.html') {
        return route.continue();
      }
      const file = path.join(UI_DIR, pathname);
      if (file.startsWith(UI_DIR) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        return route.fulfill({ path: file });
      }
      return route.continue();
    });
    await page.route((url) => url.origin === server.url && (url.pathname === '/' || url.pathname === '/index.html'), (route) => (
      route.fulfill({ path: path.join(UI_DIR, 'index.html'), contentType: 'text/html' })
    ));
  }

  const opened = Date.now();
  await page.goto(server.url);
  // The scene is up once its first frame was timed (scene-timings.ts).
  await page.waitForFunction(() => {
    const timings = window.__fluidcadSceneTimings ?? [];
    return timings.some((record) => !record.skipped && record.frameMs !== undefined && (record.whole + record.refs) > 0);
  }, undefined, { timeout: 300_000 });
  result.loadMs = Date.now() - opened;
  await settle(page, 1500);
  result.scene = await page.evaluate(() => {
    const timings = window.__fluidcadSceneTimings ?? [];
    const gl = window.__viewportProbe.gl;
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return {
      renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null,
      buffer: gl ? [gl.drawingBufferWidth, gl.drawingBufferHeight] : null,
      // Every scene the page was sent on the way: what building its meshes cost (scene-timings.ts).
      scenes: timings.map((record) => ({
        bytes: record.bytes, parseMs: record.parseMs, applyMs: record.applyMs, viewMs: record.viewMs, frameMs: record.frameMs,
        instances: record.instances,
      })),
    };
  });
  // What three.js walks every frame: the objects of the scene with the most of them.
  result.objects = await page.evaluate(() => {
    const scenes = window.__viewportProbe.scenes;
    let best = null;
    for (const scene of scenes) {
      const census = { total: 0, visible: 0, drawn: 0, byType: {} };
      const walk = (object, shown) => {
        const visible = shown && object.visible;
        census.total++;
        if (visible) {
          census.visible++;
          if (object.isMesh || object.isLine || object.isPoints || object.isSprite) {
            census.drawn++;
          }
        }
        const type = object.userData?.isConnector ? 'connector gizmo' : object.type;
        census.byType[type] = (census.byType[type] ?? 0) + 1;
        for (const child of object.children) {
          walk(child, visible);
        }
      };
      walk(scene, true);
      if (!best || census.total > best.total) {
        best = census;
      }
    }
    return best;
  });
  log(`renderer   ${result.scene.renderer}`);
  if (result.objects) {
    const types = Object.entries(result.objects.byType).sort((a, b) => b[1] - a[1]).map(([type, count]) => `${type} ${count}`).join(', ');
    log(`objects    ${result.objects.total} in the scene, ${result.objects.visible} visible, ${result.objects.drawn} of them drawn  (${types})`);
  }
  log(`buffer     ${result.scene.buffer?.join(' x ')}   page loaded and model drawn in ${result.loadMs} ms`);
  for (const record of result.scene.scenes) {
    log(`scene      ${(record.bytes / 1e6).toFixed(1)} MB  parse ${record.parseMs} ms  apply ${record.applyMs} ms (view ${record.viewMs} ms)  first frame ${record.frameMs} ms`
      + (record.instances ? `  instances kept ${record.instances.kept} rebuilt ${record.instances.rebuilt}` : ''));
  }
  if (options.screenshot) {
    await page.screenshot({ path: path.resolve(options.screenshot) });
  }

  // Where the gestures happen: the scene canvas, clear of the panels over it.
  const canvas = await page.evaluate(() => {
    const element = document.querySelector('canvas.fluidcad-scene-canvas');
    const rect = element.getBoundingClientRect();
    const free = (x, y) => document.elementFromPoint(x, y) === element;
    // An empty corner to press for a turn: a press on a part drags the part.
    const inset = 24;
    const corners = [
      [rect.left + inset, rect.bottom - inset], [rect.right - inset, rect.bottom - inset],
      [rect.left + inset, rect.top + rect.height * 0.75], [rect.right - inset, rect.top + rect.height * 0.75],
    ];
    const corner = corners.find(([x, y]) => free(x, y)) ?? corners[0];
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, corner };
  });
  result.canvas = canvas;
  const centre = { x: canvas.left + canvas.width / 2, y: canvas.top + canvas.height / 2 };
  const sync = !options.census;
  const scenarios = {};
  /** A CPU profiler for `scenario` when it is the one to profile, else null. */
  const profilerFor = async (scenario) => (PROFILED === scenario ? context.newCDPSession(page) : null);

  if (SCENARIOS.includes('orbit')) {
    const [x0, y0] = canvas.corner;
    const direction = x0 < centre.x ? 1 : -1;
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    const frames = await record(page, sync, async () => {
      // Out and back: the model turns about a third of the way round, and tilts.
      await perFrame(page, FRAMES, (i) => page.mouse.move(x0 + direction * (i + 1) * 5, y0 - Math.sin((i / FRAMES) * Math.PI) * 120));
      await perFrame(page, FRAMES, (i) => page.mouse.move(x0 + direction * (FRAMES - i - 1) * 5, y0 - Math.sin((i / FRAMES) * Math.PI) * 60));
    }, await profilerFor('orbit'));
    await page.mouse.up();
    scenarios.orbit = summarize(frames);
    await settle(page);
  }

  if (SCENARIOS.includes('zoom')) {
    await page.mouse.move(centre.x, centre.y);
    const half = Math.round(FRAMES / 2);
    const frames = await record(page, sync, async () => {
      // In, and back out to where it started: never past the fitted view,
      // where the zoom's own limit would leave the model somewhere else.
      await perFrame(page, half, () => page.mouse.wheel(0, -40));
      await perFrame(page, half, () => page.mouse.wheel(0, 40));
    }, await profilerFor('zoom'));
    scenarios.zoom = summarize(frames);
    await settle(page);
  }

  if (SCENARIOS.includes('hover')) {
    // Across the model with no button down: each move picks what is under
    // it, in the frame after it, and the frame draws what the pick lit. The
    // pick is inside `js` here; `still` is the same picture without one.
    const frames = await record(page, sync, async () => {
      await perFrame(page, FRAMES, (i) => page.mouse.move(
        canvas.left + canvas.width * (0.2 + (0.6 * i) / FRAMES),
        centre.y + Math.sin((i / FRAMES) * Math.PI * 4) * canvas.height * 0.2,
      ));
    }, await profilerFor('hover'), true);
    scenarios.hover = summarize(frames);
    await page.mouse.move(canvas.corner[0], canvas.corner[1]);
    await settle(page);
  }

  if (SCENARIOS.includes('still')) {
    // All but the same picture again and again, a pixel's turn there and
    // back: what a frame costs when next to nothing changes between two.
    const frames = await record(page, sync, async () => {
      const [x0, y0] = canvas.corner;
      await page.mouse.move(x0, y0);
      await page.mouse.down();
      await perFrame(page, 60, (i) => page.mouse.move(x0 + (i % 2), y0));
      await page.mouse.up();
    }, await profilerFor('still'));
    scenarios.still = summarize(frames);
  }

  result.scenarios = scenarios;
  for (const [name, numbers] of Object.entries(scenarios)) {
    if (!numbers) {
      log(`${name.padEnd(10)} no frames`);
      continue;
    }
    log(`${name.padEnd(10)} ${String(numbers.frames).padStart(4)} frames  ${String(numbers.fps ?? '-').padStart(6)} fps`
      + `   js ${numbers.js.median}/${numbers.js.p95} ms   sync ${numbers.sync.median}/${numbers.sync.p95} ms`
      + `   interval ${numbers.interval?.median ?? '-'}/${numbers.interval?.p95 ?? '-'} ms`
      + `   draws ${numbers.draws}  tris ${numbers.tris}  segs ${numbers.segs}`);
  }

  if (result.hottest) {
    log(`${PROFILED} spent the most time in:`);
    for (const line of result.hottest) {
      log(line);
    }
  }

  if (options.census) {
    // One frame's WebGL calls, by name: the middle frame of a turn.
    const frames = await record(page, false, async () => {
      const [x0, y0] = canvas.corner;
      await page.mouse.move(x0, y0);
      await page.mouse.down();
      await perFrame(page, 20, (i) => page.mouse.move(x0 + (i + 1) * 5, y0));
      await page.mouse.up();
    });
    const middle = frames[Math.floor(frames.length / 2)];
    result.census = middle?.calls ?? null;
    if (middle) {
      const rows = Object.entries(middle.calls).sort((a, b) => b[1] - a[1]).slice(0, 24);
      log(`census of one frame (${middle.draws} draws):`);
      for (const [name, count] of rows) {
        log(`  ${name.padEnd(28)} ${String(count).padStart(8)}`);
      }
    }
  }

  if (options.json) {
    fs.writeFileSync(path.resolve(options.json), `${JSON.stringify(result, null, 2)}\n`);
  }
} finally {
  await browser?.close();
  if (server) {
    await stopServer(server.child);
  }
  restoreTabs();
  fs.rmSync(scratch, { recursive: true, force: true });
}
