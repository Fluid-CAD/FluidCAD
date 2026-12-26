import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { statOf } from '../../src/files/stat-of.ts';

let root: string;

beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-stat-of-')));
  fs.writeFileSync(path.join(root, 'plate.part.js'), '12345');
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** What Node says about a path it cannot find. */
function nodeError(file: string): { code: string; message: string } {
  try {
    fs.statSync(file);
  } catch (err) {
    return { code: (err as NodeJS.ErrnoException).code!, message: (err as Error).message };
  }
  throw new Error(`${file} is there`);
}

describe('statOf', () => {
  it('answers what is there', () => {
    expect(statOf(path.join(root, 'plate.part.js'))).toMatchObject({ kind: 'file', size: 5 });
    expect(statOf(root).kind).toBe('directory');
  });

  it('throws what Node does where nothing is', () => {
    for (const missing of ['gone.part.js', 'gone/plate.part.js', 'plate.part.js/under', 'plate.part.js/under/deeper']) {
      const file = path.join(root, missing);
      expect(() => statOf(file), missing).toThrow(expect.objectContaining(nodeError(file)));
    }
  });
});
