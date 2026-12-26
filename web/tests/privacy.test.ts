import fs from 'fs';
import os from 'os';
import path from 'path';
import { expect, it } from 'vitest';
import { USAGE_COLLECTOR } from '../usage/usage-address.ts';
import { PrivacyPage } from '../privacy/privacy-page.ts';

it('the page on privacy names the viewer the Share dialog opens, who keeps the analytics, and the switch for them', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-privacy-'));
  try {
    PrivacyPage.write(folder);
    const [, viewer] = /VIEWER_URL = '(.*)'/.exec(fs.readFileSync(path.join(import.meta.dirname, '../../ui/src/ui/share-dialog.ts'), 'utf8'))!;
    const page = fs.readFileSync(path.join(folder, 'privacy/index.html'), 'utf8');
    expect(page).toContain(`href="${viewer}"`);
    expect([USAGE_COLLECTOR.endsWith('.posthog.com'), page.includes('PostHog, in the United States')]).toEqual([true, true]);
    const settings = fs.readFileSync(path.join(import.meta.dirname, '../../ui/src/ui/settings/advanced-tab.ts'), 'utf8');
    const [, label] = /toggleRow\('([^',]*)/.exec(settings)!;
    expect(page).toContain(`Settings, Advanced, “${label}”`);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
