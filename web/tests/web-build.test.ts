import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebBuild } from '../build.ts';
import { SiteHeaders } from '../site-headers.ts';

describe('a build into a site that has released versions', () => {
  let site: string;
  const put = (file: string) => {
    fs.mkdirSync(path.dirname(path.join(site, file)), { recursive: true });
    fs.writeFileSync(path.join(site, file), file);
  };

  beforeEach(() => { site = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-site-')); });
  afterEach(() => fs.rmSync(site, { recursive: true, force: true }));

  it('replaces the start page and its own version, and leaves the others', () => {
    ['index.html', '_headers', 'assets/a.js', 'vendor/x.js', 'v0.2.0/index.html', 'v0.3.0/index.html', 'v0.3.0-beta.1/index.html'].forEach(put);
    WebBuild.clear(site, '0.3.0');
    expect(fs.readdirSync(site).sort()).toEqual(['v0.2.0', 'v0.3.0-beta.1']);
  });

  it('knows the versions that are whole, and makes the site when there is none', () => {
    fs.rmSync(site, { recursive: true });
    WebBuild.clear(site, '0.3.0');
    [`v0.2.0/${SiteHeaders.VERSION_FILE}`, `v0.10.0/${SiteHeaders.VERSION_FILE}`, 'v0.9.0/index.html', `assets/${SiteHeaders.VERSION_FILE}`].forEach(put);
    expect(WebBuild.versionsIn(site).sort()).toEqual(['0.10.0', '0.2.0']);
  });
});
