// Questions 1 and 2: the store and the project file on browser storage.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { fixture } from './fixtures.mjs';
import { DIST } from './paths.mjs';
import { inEachEngine } from './profiles.mjs';
import { load, report } from './results.mjs';
import { serveSite } from './server.mjs';

export async function opfsTimes(fixtureName) {
  const server = await serveSite();
  const results = await inEachEngine(async ({ page }) => {
    await page.goto(server.origin);
    const before = load();
    const value = await page.evaluate(async (name) => {
      const store = await P.opfs(name);
      return { seed: await P.seed(store, name), ...(await P.measureStore(store)) };
    }, fixtureName);
    return { load: `${before} to ${load()}`, ...value };
  });
  await server.close();
  report(`opfs-${fixtureName}`, results);
}

/** Unzips with the system tool and compares with the folder the project was made from. */
function compareWithUnzip(id, source) {
  const target = `${DIST}/unzipped/${id}`;
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  try {
    execFileSync('unzip', ['-v'], { stdio: 'ignore' });
  } catch {
    return 'no unzip here; the archive stays in dist/uploads';
  }
  execFileSync('unzip', ['-q', `${DIST}/uploads/${id}.fluidproj`, '-d', target]);
  try {
    execFileSync('diff', ['-r', source, target]);
    return 'no difference';
  } catch (error) {
    return String(error.stdout).slice(0, 500);
  }
}

export async function projectFile(fixtureName) {
  const server = await serveSite();
  const results = await inEachEngine(async ({ page, engine }) => {
    await page.goto(server.origin);
    const id = `${engine}-${fixtureName}`;
    // Every write in a normal Firefox profile waits for the disk: 300 files take half a minute.
    const rounds = engine === 'firefox' && fixtureName === 'packages' ? 1 : 3;
    const before = load();
    const value = await page.evaluate(([projectId, name, times]) => P.measurePack(projectId, name, times), [id, fixtureName, rounds]);
    return { load: `${before} to ${load()}`, ...value, unzip: compareWithUnzip(id, fixture(fixtureName)) };
  });
  await server.close();
  report(`project-file-${fixtureName}`, results);
}
