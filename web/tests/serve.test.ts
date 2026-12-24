import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SiteServer } from '../serve.ts';
import { SiteHeaders } from '../site-headers.ts';

const OTHER = 'http://localhost:8787';

describe('the site served with another hub', () => {
  let folder: string;
  let site: Awaited<ReturnType<typeof SiteServer.start>>;

  beforeEach(async () => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-serve-'));
    const page = `<meta name="fluidcad-hub" content="${SiteHeaders.HUB}">`;
    fs.mkdirSync(path.join(folder, 'v0.3.0/engine'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'index.html'), 'start');
    fs.writeFileSync(path.join(folder, 'v0.3.0/index.html'), page);
    fs.writeFileSync(path.join(folder, 'v0.3.0/engine/worker-ABC.js'), `"${SiteHeaders.HUB}"`);
    fs.writeFileSync(path.join(folder, SiteHeaders.FILE), SiteHeaders.file('/', { 'v0.3.0': SiteHeaders.text(SiteHeaders.VERSION) }));
    site = await SiteServer.start({ site: folder, hub: OTHER });
  });

  afterEach(async () => {
    await site.close();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  const get = async (file: string) => {
    const reply = await fetch(new URL(file, site.url));
    return { text: await reply.text(), policy: reply.headers.get('content-security-policy')! };
  };

  it('names it in the editor\'s page and in the policy of that page, in the usual one\'s place', async () => {
    const { text, policy } = await get('v0.3.0/');
    expect(text).toBe(`<meta name="fluidcad-hub" content="${OTHER}">`);
    expect(policy).toContain(`; connect-src 'self' ${OTHER} ${SiteHeaders.USAGE};`);
    expect(policy).not.toContain(SiteHeaders.HUB);
  });

  it('lets neither the start page nor the engine\'s worker ask it, and leaves every script as it was built', async () => {
    expect((await get('')).policy).not.toContain(OTHER);
    const { text, policy } = await get('v0.3.0/engine/worker-ABC.js');
    expect(text).toBe(`"${SiteHeaders.HUB}"`);
    expect(policy).not.toContain(OTHER);
  });
});
