import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { SAMPLES, SampleAddresses } from '../samples/catalog.ts';
import { SampleFiles } from '../samples/sample-files.ts';

const imports = (text: string) => [...text.matchAll(/from '([^']+)'/g)].map(([, name]) => name);

describe('the samples of the start page', () => {
  it('are the projects there are', () => {
    expect(fs.readdirSync(path.join(import.meta.dirname, '../samples/projects')).sort()).toEqual(SAMPLES.map(({ id }) => id).sort());
  });

  it.each(SAMPLES)('“$title” has the file it opens on, and needs nothing that is not in it', ({ id, main }) => {
    const files = SampleFiles.of(id);
    expect(files).toHaveProperty([main]);
    for (const name of Object.values(files).flatMap(imports).filter((name) => !name.startsWith('fluidcad/'))) {
      expect(files).toHaveProperty([name.replace(/^\.\//, '')]);
    }
  });

  it('are put where the page asks for them', () => {
    const site = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-samples-'));
    try {
      SampleFiles.write(site);
      for (const { id } of SAMPLES) {
        expect(JSON.parse(fs.readFileSync(path.join(site, SampleAddresses.filesOf(id)), 'utf8'))).toEqual(SampleFiles.of(id));
        expect(fs.statSync(path.join(site, SampleAddresses.pictureOf(id))).size).toBeGreaterThan(0);
      }
    } finally {
      fs.rmSync(site, { recursive: true, force: true });
    }
  });
});
