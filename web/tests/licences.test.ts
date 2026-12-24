import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LicencesPage } from '../licences/licences-page.ts';
import { PrivacyPage } from '../licences/privacy-page.ts';
import { ThirdPartyPackages } from '../licences/third-party.ts';

const INSTALLED = path.join(import.meta.dirname, '../../node_modules');

describe('the pages of licences and privacy', () => {
  let folder: string;
  const put = (file: string, content: string | object) => {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), typeof content === 'string' ? content : JSON.stringify(content));
    return path.join(folder, file);
  };
  const read = (file: string) => fs.readFileSync(path.join(folder, file), 'utf8');

  beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-licences-')); });
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  it('finds the packages of a bundle by its files, with their licences and without anybody\'s address', () => {
    put('node_modules/@a/one/package.json', { name: '@a/one', version: '1.0.0', license: 'MIT', author: 'Someone <someone@example.com>', repository: { url: 'git+ssh://git@github.com/a/one.git' } });
    put('node_modules/@a/one/LICENSE', 'MIT <text>');
    // Only says how the files beside it are written.
    put('node_modules/@a/one/esm/package.json', { type: 'module' });
    put('node_modules/two/package.json', { name: 'two', version: '2.0.0', license: { type: 'ISC' }, homepage: 'https://two.example' });
    const packages = new ThirdPartyPackages();
    [put('node_modules/@a/one/esm/index.js', ''), '\0virtual:thing', put('src/ours.ts', ''), `${put('node_modules/two/a.js', '')}?commonjs`].forEach((file) => packages.add(file));
    expect(packages.all).toEqual([
      { name: '@a/one', version: '1.0.0', licence: 'MIT', url: 'https://github.com/a/one', texts: [{ name: 'LICENSE', text: 'MIT <text>' }] },
      { name: 'two', version: '2.0.0', licence: 'ISC', url: 'https://two.example', texts: [] },
    ]);
  });

  it('finds what a package that comes bundled has in it, and what a style sheet takes in', () => {
    put('node_modules/zip/package.json', { name: 'zip', version: '3.0.0', dependencies: { deflate: '1' } });
    put('node_modules/deflate/package.json', { name: 'deflate', version: '1.0.0' });
    put('node_modules/paint/package.json', { name: 'paint', version: '4.0.0' });
    put('node_modules/@type/mono/package.json', { name: '@type/mono', version: '5.0.0' });
    const packages = new ThirdPartyPackages();
    packages.add(put('node_modules/zip/dist/zip.min.js', ''));
    packages.addStyle(put('src/styles.css', '@import "paint";\n@import "./own.css";\n@import "@type/mono/wght.css";\n'));
    expect(packages.all.map(({ name }) => name)).toEqual(['@type/mono', 'deflate', 'paint', 'zip']);
  });

  it('has the kernel first, by its version, with its source and both texts of its licence', () => {
    const { version } = JSON.parse(fs.readFileSync(path.join(INSTALLED, 'ocjs-fluidcad/package.json'), 'utf8'));
    LicencesPage.writeForVersion(folder, '0.3.0', []);
    const page = read('licences/index.html');
    const { repository, commit } = LicencesPage.sourceOf(version);
    expect(page.indexOf('Open CASCADE Technology')).toBeLessThan(page.indexOf('FreeType'));
    expect(page).toContain(`ocjs-fluidcad ${version}`);
    expect(page).toContain(`${repository}/tree/${commit}`);
    expect(page).toContain('GNU LESSER GENERAL PUBLIC LICENSE');
    expect(page).toMatch(/Open CASCADE exception/i);
    expect(page).toContain('SIL OPEN FONT LICENSE');
    expect(page).not.toContain('undefined');
  });

  it('are not written for a kernel whose source nobody noted', () => {
    expect(() => LicencesPage.sourceOf('0.0.1')).toThrow('kernel-sources.json');
  });

  it('lead from the start page to every version\'s', () => {
    LicencesPage.writeForSite(folder, [{ version: '0.2.0', folder: 'v0.2.0' }, { version: '0.3.0', folder: 'v0.3.0' }], [
      { name: 'x', version: '1', licence: 'MIT', url: null, texts: [{ name: 'LICENSE', text: 'a <b> & c' }] },
    ]);
    const page = read('licences/index.html');
    expect(page).toContain('href="../v0.2.0/licences/"');
    expect(page).toContain('href="../v0.3.0/licences/"');
    expect(page).toContain('a &lt;b&gt; &amp; c');
  });

  it('name the viewer the Share dialog opens', () => {
    PrivacyPage.write(folder);
    const [, viewer] = /VIEWER_URL = '(.*)'/.exec(fs.readFileSync(path.join(import.meta.dirname, '../../ui/src/ui/share-dialog.ts'), 'utf8'))!;
    expect(read('privacy/index.html')).toContain(`href="${viewer}"`);
  });
});
