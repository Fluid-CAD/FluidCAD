import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installPlatform } from '../../../lib/dist/platform/index.js';
import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { nodePlatform } from '../../../lib/dist/platform/node.js';
import { EngineProject } from '../../worker/engine-project.ts';
import type { PageToWorker, WorkerToPage } from '../../worker/messages.ts';
import { ProjectMirror } from '../project-mirror.ts';

const ROOT = '/projects/demo';

/** The page's files and an engine's copy of them, with what each tells the other under way until it is let through. */
class Pair {
  readonly page = new MemoryFiles();
  engine: MemoryFiles;
  project: EngineProject;
  readonly crossed: string[] = [];
  readonly events: string[] = [];
  readonly mirror: ProjectMirror;
  private toEngine: PageToWorker[] = [];
  private toPage: Extract<WorkerToPage, { type: 'changes' }>[] = [];

  constructor(files: Record<string, string>) {
    installPlatform({ ...nodePlatform, files: this.page });
    this.page.makeDirectory(ROOT);
    Object.entries(files).forEach(([path, content]) => {
      this.page.makeDirectory(`${ROOT}/${path}`.replace(/\/[^/]*$/, ''));
      this.page.write(`${ROOT}/${path}`, content);
    });
    this.mirror = new ProjectMirror(this.page, ROOT, (path) => this.crossed.push(path));
    this.startEngine();
  }

  startEngine(): void {
    this.toEngine = [];
    this.toPage = [];
    this.engine = new MemoryFiles();
    this.project = new EngineProject(structuredClone(this.mirror.copyFor((message) => this.toEngine.push(message))), this.engine, (message) => { this.toPage.push(structuredClone(message) as Extract<WorkerToPage, { type: 'changes' }>); });
    this.project.onFileEvent(({ type, path }) => this.events.push(`${type} ${path}`));
  }

  /** As the store does it when it found what another program made of a file. */
  outside(path: string, content: string | null): void {
    if (content === null) {
      this.page.unload(`${ROOT}/${path}`);
    } else {
      this.page.load(`${ROOT}/${path}`, content);
    }
    this.mirror.adopted(path);
  }

  engineHears(): void {
    for (const message of this.toEngine.splice(0)) {
      if (message.type === 'adopted') {
        this.project.adopt(message);
      } else if (message.type === 'tell') {
        this.project.tellAll(message.path);
      }
    }
  }

  pageHears(): void {
    this.toPage.splice(0).forEach((message) => this.mirror.follow(message));
  }

  static contents(files: MemoryFiles, directory = ROOT): Record<string, string> {
    return Object.assign({}, ...files.list(directory).map(({ name, kind }) => {
      const path = `${directory}/${name}`;
      return kind === 'directory' ? { [`${path.slice(ROOT.length + 1)}/`]: '', ...Pair.contents(files, path) } : { [path.slice(ROOT.length + 1)]: files.readText(path) };
    }));
  }
}

describe('the page\'s project and the engine\'s copy', () => {
  let pair: Pair;

  beforeEach(() => { pair = new Pair({ 'a.js': 'a', 'parts/b.js': 'b' }); });
  afterEach(() => installPlatform(nodePlatform));

  const alike = () => {
    expect(Pair.contents(pair.engine)).toEqual(Pair.contents(pair.page));
    return Pair.contents(pair.page);
  };

  it('are alike from the start, and after whatever the engine does', () => {
    pair.engine.makeDirectory(`${ROOT}/empty`);
    pair.engine.write(`${ROOT}/a.js`, 'more');
    pair.engine.move(`${ROOT}/parts`, `${ROOT}/pieces`);
    pair.engine.write(`${ROOT}/pieces/c.js`, 'c');
    pair.engine.removeFile(`${ROOT}/pieces/b.js`);
    pair.pageHears();
    expect(alike()).toEqual({ 'a.js': 'more', 'empty/': '', 'pieces/': '', 'pieces/c.js': 'c' });
    expect(pair.page.stat(`${ROOT}/a.js`)?.mtimeMs).toBe(pair.engine.stat(`${ROOT}/a.js`)?.mtimeMs);
  });

  it('are alike after what another program does, of which the engine tells nothing back', () => {
    pair.outside('a.js', 'theirs');
    pair.outside('parts/b.js', null);
    pair.engineHears();
    pair.pageHears();
    expect(alike()).toEqual({ 'a.js': 'theirs', 'parts/': '' });
    expect(pair.crossed).toEqual([]);
  });

  it('do not lose a change of either that crossed one of the other', () => {
    pair.engine.write(`${ROOT}/a.js`, 'the engine\'s');
    pair.outside('a.js', 'theirs');
    pair.outside('parts/b.js', 'their b');
    pair.engineHears();
    pair.pageHears();
    // The page's store was told to distrust the change before it was made there, and asks the user.
    expect(pair.crossed).toEqual(['a.js']);
    expect(alike()).toEqual({ 'a.js': 'the engine\'s', 'parts/': '', 'parts/b.js': 'their b' });
    pair.engine.write(`${ROOT}/a.js`, 'and on');
    pair.pageHears();
    expect(pair.crossed).toEqual(['a.js']);
  });

  it('keep a folder the engine renamed while another program removed it', () => {
    pair.engine.move(`${ROOT}/parts`, `${ROOT}/pieces`);
    pair.outside('parts/b.js', null);
    pair.page.unload(`${ROOT}/parts`);
    pair.mirror.adopted('parts');
    pair.pageHears();
    pair.engineHears();
    pair.pageHears();
    expect(alike()).toMatchObject({ 'pieces/': '', 'pieces/b.js': 'b' });
  });

  it('are alike again with a new engine, whatever the last one was in the middle of', () => {
    pair.engine.write(`${ROOT}/a.js`, 'told');
    pair.pageHears();
    pair.outside('b.js', 'theirs');
    pair.startEngine();
    expect(alike()).toEqual({ 'a.js': 'told', 'b.js': 'theirs', 'parts/': '', 'parts/b.js': 'b' });
    pair.engine.write(`${ROOT}/b.js`, 'on');
    pair.pageHears();
    expect(alike()).toMatchObject({ 'b.js': 'on' });
    expect(pair.crossed).toEqual([]);
  });
});
