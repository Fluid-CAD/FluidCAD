import fs from 'fs';
import os from 'os';
import path from 'path';
import { expect, it } from 'vitest';
import { PrivacyPage } from '../privacy/privacy-page.ts';

it('the page on privacy names the viewer the Share dialog opens', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-privacy-'));
  try {
    PrivacyPage.write(folder);
    const [, viewer] = /VIEWER_URL = '(.*)'/.exec(fs.readFileSync(path.join(import.meta.dirname, '../../ui/src/ui/share-dialog.ts'), 'utf8'))!;
    expect(fs.readFileSync(path.join(folder, 'privacy/index.html'), 'utf8')).toContain(`href="${viewer}"`);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
