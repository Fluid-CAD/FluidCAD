import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BROWSER, serveSite, type Site } from './browser.ts';
import { json } from './engine.ts';
import { EngineBuild } from '../engine-build.ts';
import { PickedFolder } from './picked-folder.ts';
import { PLATE } from './plate.ts';
import { POLL, ProjectTab } from './project-tab.ts';

// A project in a folder of the user's disk, beside git and another editor.
// Only Chromium lets a page write to one. Each test goes on from the one
// before.

const MODEL = 'plate.part.js';
const AS_LEFT = { 'read me.txt': '\uFEFFfrom elsewhere\r\n', 'parts/old.part.js': '// no newline at the end' };

describe.skipIf(BROWSER !== 'chromium')('a project in a folder of the disk', () => {
  let picked: PickedFolder;
  let folder: string;
  let site: Site;
  let tab: ProjectTab;

  const at = (file: string) => path.join(folder, file);
  const onDisk = (file: string) => readFileSync(at(file), 'utf8');
  const git = (...args: string[]) => execFileSync('git', ['-C', folder, '-c', 'user.name=Test', '-c', 'user.email=test@localhost', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' });

  beforeAll(async () => {
    picked = new PickedFolder();
    folder = picked.make('Bench');
    for (const [file, content] of Object.entries({
      ...PLATE, ...AS_LEFT, '.gitignore': '.fluidcad/\n',
      // One without a pin is given it as it is opened, as on the desktop.
      'fluidcad.json': `{ "unit": "mm", "engine": "${EngineBuild.version}" }`,
    })) {
      mkdirSync(path.dirname(at(file)), { recursive: true });
      writeFileSync(at(file), content);
    }
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'start');
    site = await serveSite();
    tab = await ProjectTab.open(await picked.start(new URL(site.url).origin, [folder]), site);
  });

  afterAll(async () => {
    await picked.stop();
    await site?.close();
  });

  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail') {
      await tab.page.screenshot({ path: `${import.meta.dirname}/out/${BROWSER}-${task.name.replace(/\W+/g, '-')}.png` }).catch(() => {});
    }
  });

  it('opens as it is, and git sees nothing of it', async () => {
    await PickedFolder.pickNext(tab.page, folder);
    await tab.button('Open Project').click();
    await tab.ready();
    expect(await tab.page.title()).toBe('Bench - FluidCAD');
    await tab.saved();
    await expect.poll(async () => (await json(tab.web, 'GET', 'api/files/tree')).files?.length ?? 1, POLL).toBeGreaterThan(0);
    expect(git('status', '--porcelain')).toBe('');
  });

  it('writes what the user changes, and nothing else', async () => {
    await tab.button('Finish sketch').click();
    await tab.button('Global Parameters').click();
    const width = tab.page.locator('[data-global-params] input').first();
    await width.fill('70');
    await width.press('Enter');
    await expect.poll(() => onDisk('sizes.params.js'), POLL).toBe(PLATE['sizes.params.js'].replace('60', '70'));
    await expect.poll(async () => (await tab.size())?.[0], POLL).toBe(70);
    await tab.saved();
    await expect.poll(() => git('status', '--porcelain'), POLL).toBe(` M ${MODEL}\n M sizes.params.js\n`);
    expect(git('diff', '--unified=0').split('\n').filter((line) => /^[-+](?![-+])/.test(line))).toEqual([
      '-  });', '+  }).close();', "-export const width = param('Width', 60);", "+export const width = param('Width', 70);",
    ]);
  });

  it('follows another editor, and git, as the desktop does', async () => {
    writeFileSync(at(MODEL), onDisk(MODEL).replace('extrude(10)', 'extrude(16)'));
    await expect.poll(async () => (await tab.size())?.[2], POLL).toBe(16);
    await tab.showCode();
    await expect.poll(() => tab.code(), POLL).toContain('extrude(16)');
    mkdirSync(at('later'));
    writeFileSync(at('later/new.part.js'), '// new');
    await expect.poll(() => tab.read('later/new.part.js'), POLL).toBe('// new');
    git('checkout', '-q', '.');
    await expect.poll(() => tab.size(), POLL).toEqual([60, 40, 10]);
    rmSync(at('later'), { recursive: true });
    await expect.poll(() => tab.read('later/new.part.js'), POLL).toBeUndefined();
    expect(git('status', '--porcelain')).toBe('');
    await tab.saved();
  });

  it('leaves an unsaved text alone when its file changes, and asks', async () => {
    await tab.type(PLATE[MODEL].replaceAll('\n', ' ').replace('extrude(10)', 'extrude(20)'));
    await expect.poll(async () => (await tab.size())?.[2], POLL).toBe(20);
    writeFileSync(at(MODEL), PLATE[MODEL].replace('extrude(10)', 'extrude(11)'));
    await tab.notice.getByText(`${MODEL} changed on disk, and you have unsaved changes to it.`).waitFor();
    expect(await tab.code()).toContain('extrude(20)');
    await tab.save();
    await tab.page.getByRole('dialog', { name: MODEL }).getByRole('button', { name: 'Use the one on disk' }).click();
    await expect.poll(async () => (await tab.size())?.[2], POLL).toBe(11);
    expect(onDisk(MODEL)).toBe(PLATE[MODEL].replace('extrude(10)', 'extrude(11)'));
    git('checkout', '-q', '.');
    await expect.poll(async () => (await tab.size())?.[2], POLL).toBe(10);
  });

  it('never replaces what another program wrote at the same moment', async () => {
    const [mine, theirs] = ['80', '90'].map((width) => PLATE['sizes.params.js'].replace('60', width));
    for (const [button, kept] of [['Use the one on disk', theirs], ['Keep mine', mine]] as const) {
      writeFileSync(at('sizes.params.js'), PLATE['sizes.params.js']);
      await expect.poll(() => tab.read('sizes.params.js'), POLL).toBe(PLATE['sizes.params.js']);
      await tab.page.waitForTimeout(500);
      const written = tab.write('sizes.params.js', mine);
      writeFileSync(at('sizes.params.js'), theirs);
      await written;
      await tab.notice.getByText('sizes.params.js: another program changed it').waitFor();
      expect(onDisk('sizes.params.js')).toBe(theirs);
      await tab.notice.getByRole('button', { name: 'Compare' }).click();
      const dialog = tab.page.getByRole('dialog', { name: 'sizes.params.js' });
      await dialog.getByText("param('Width', 80)").waitFor();
      await dialog.getByText("param('Width', 90)").waitFor();
      await dialog.getByRole('button', { name: button }).click();
      await expect.poll(() => onDisk('sizes.params.js'), POLL).toBe(kept);
      await expect.poll(() => tab.read('sizes.params.js'), POLL).toBe(kept);
      await tab.saved();
    }
    git('checkout', '-q', '.');
    await expect.poll(async () => (await tab.size())?.[0], POLL).toBe(60);
  });

  it('finds what was changed while it was away, where the browser tells nothing of it', async () => {
    const address = tab.page.url();
    await tab.page.close();
    tab = await ProjectTab.open(picked.context!, site, 'about:blank');
    await tab.page.addInitScript(() => { delete (window as any).FileSystemObserver; });
    await tab.page.goto(address);
    await tab.web.ready();
    writeFileSync(at(MODEL), PLATE[MODEL].replace('extrude(10)', 'extrude(13)'));
    await tab.page.waitForTimeout(1_500);
    expect((await tab.size())?.[2]).toBe(10);
    await tab.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(async () => (await tab.size())?.[2], POLL).toBe(13);
    git('checkout', '-q', '.');
    await tab.page.close();
    tab = await ProjectTab.open(picked.context!, site, address);
    await tab.web.ready();
  });

  it('says that the folder is gone, and stores all once it is back', async () => {
    renameSync(folder, `${folder}-moved`);
    await tab.write('made.params.js', '// while it was gone');
    await tab.notice.getByText('The folder “Bench” is not there.').waitFor();
    expect(await tab.status.textContent()).toContain('Not saved');
    renameSync(`${folder}-moved`, folder);
    await tab.notice.getByRole('button', { name: 'Look again' }).click();
    await tab.saved();
    expect(onDisk('made.params.js')).toBe('// while it was gone');
    expect(git('status', '--porcelain')).toBe('?? made.params.js\n');
    rmSync(at('made.params.js'));
    await expect.poll(() => tab.read('made.params.js'), POLL).toBeUndefined();
  });

  it('asks for permission again with one button, in the middle of the work and when it opens', async () => {
    const lapse = () => {
      const page = window as any;
      const { getFileHandle, getDirectoryHandle } = FileSystemDirectoryHandle.prototype;
      const handles = FileSystemHandle.prototype as any;
      const { queryPermission } = handles;
      page.isLapsed = true;
      const guarded = (method: any) => function (this: unknown, ...args: unknown[]) {
        return page.isLapsed ? Promise.reject(new DOMException('No longer', 'NotAllowedError')) : method.apply(this, args);
      };
      FileSystemDirectoryHandle.prototype.getFileHandle = guarded(getFileHandle);
      FileSystemDirectoryHandle.prototype.getDirectoryHandle = guarded(getDirectoryHandle);
      handles.queryPermission = function (options: unknown) { return page.isLapsed ? Promise.resolve('prompt') : queryPermission.call(this, options); };
      handles.requestPermission = async () => {
        page.askedOnClick = navigator.userActivation.isActive;
        page.isLapsed = false;
        return 'granted';
      };
    };
    await tab.page.evaluate(lapse);
    await tab.write('made.params.js', '// without permission');
    await tab.notice.getByText('The browser no longer lets this page save to the folder “Bench”.').waitFor();
    expect(existsSync(at('made.params.js'))).toBe(false);
    await tab.notice.getByRole('button', { name: 'Allow again' }).click();
    await tab.saved();
    expect(onDisk('made.params.js')).toBe('// without permission');
    expect(await tab.page.evaluate(() => (window as any).askedOnClick)).toBe(true);
    rmSync(at('made.params.js'));

    await tab.page.addInitScript(lapse);
    await tab.page.reload();
    await tab.message.getByText('Allow access to “Bench”').waitFor();
    await tab.message.getByRole('button', { name: 'Allow access' }).click();
    await tab.web.ready();
    expect(await tab.message.count()).toBe(0);
    expect(await tab.page.evaluate(() => (window as any).askedOnClick)).toBe(true);
  });

  it('leaves the folder as git has it, and goes back to the start page', async () => {
    await tab.saved();
    expect(git('status', '--porcelain')).toBe('');
    expect(Object.fromEntries(Object.keys(AS_LEFT).map((file) => [file, onDisk(file)]))).toEqual(AS_LEFT);
    await tab.toStart();
    await tab.card('Bench').waitFor();
    expect(tab.web.troubles).toEqual([]);
  });
});
