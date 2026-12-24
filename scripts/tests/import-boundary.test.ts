import { describe, expect, it } from 'vitest';
import { ImportBoundary } from '../import-boundary.ts';

const uses = (source: string, file = 'server/src/routes/some-route.ts') => ImportBoundary.violationsOf(file, source);

describe('the import boundary of the code a browser build shares', () => {
  const found = ImportBoundary.scan();

  it('is crossed nowhere new: read files, fonts and the environment through `lib/platform`, and keep Node to the Node layer', () => {
    expect(ImportBoundary.missingFrom(ImportBoundary.allowed(), found)).toEqual({});
  });

  it('allows nothing that is no longer needed: run `npx tsx scripts/import-boundary.ts --shrink`', () => {
    expect(ImportBoundary.missingFrom(found, ImportBoundary.allowed())).toEqual({});
  });

  it('names only files of the Node layer that exist', () => {
    expect(ImportBoundary.missingNodeFiles()).toEqual([]);
  });
});

describe('what crosses it', () => {
  it('is a Node module, however it is imported, but not `path`', () => {
    expect(uses(`import fs from 'fs'; fs.existsSync('a');`)).toEqual(['fs']);
    expect(uses(`import { readFile } from 'node:fs/promises'; readFile('a');`)).toEqual(['fs/promises']);
    expect(uses(`export { join } from 'os';`)).toEqual(['os']);
    expect(uses(`const load = () => import('node:crypto');`)).toEqual(['crypto']);
    expect(uses(`import 'fs';`)).toEqual(['fs']);
    expect(uses(`import path from 'path'; import { join } from 'node:path'; join(path.sep);`)).toEqual([]);
  });

  it('is a package that needs Node', () => {
    expect(uses(`import express, { Router } from 'express'; Router(); express();`)).toEqual(['express']);
    expect(uses(`import JSZip from 'jszip'; import { parse } from '@scope/kit/deep'; parse(new JSZip());`)).toEqual([]);
  });

  it('is a global only Node has', () => {
    expect(uses(`export const pid = () => process.pid;`)).toEqual(['process']);
    expect(uses(`export const has = typeof process !== 'undefined' && globalThis.Buffer;`)).toEqual(['Buffer', 'process']);
    expect(uses(`setImmediate(() => {}); __dirname; import.meta.dirname; import.meta.url;`)).toEqual(['__dirname', 'import.meta.dirname', 'setImmediate']);
    expect(uses(`export const a = { process: 1, b: kernel.process(), 'c': "Buffer" }; // process.env`)).toEqual([]);
  });

  it('is a file of the Node layer, `lib` named as the server imports it', () => {
    expect(uses(`import { index } from '../index.ts'; index();`)).toEqual(['server/src/index.ts']);
    expect(uses(`import { nodePlatform } from '../../../lib/dist/platform/node.js'; nodePlatform.env('A');`)).toEqual(['lib/platform/node.ts']);
    expect(uses(`import { nodePlatform } from './node.js'; nodePlatform.env('A');`, 'lib/platform/index.ts')).toEqual(['lib/platform/node.ts']);
    expect(uses(`import './default.js'; export { platform } from './platform.js';`, 'lib/platform/index.ts')).toEqual([]);
  });

  it('is never a type', () => {
    expect(uses(`import type { Stats } from 'fs'; import { type Dirent } from 'fs'; export type A = Stats | Dirent;`)).toEqual([]);
    expect(uses(`import fs from 'fs'; export function sizeOf(stats: fs.Stats, bytes: Buffer): number { return stats.size + bytes.length; }`)).toEqual([]);
  });
});
