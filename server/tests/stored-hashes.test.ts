// The hashes that are kept, published or compared, each against the value it
// has always had: a pin holds a package's tree hash, and a render, a scratch
// build and an edit are recognised by theirs. A value here never changes.
import { afterEach, describe, expect, it } from 'vitest';
import '../../lib/dist/index.js';
import { sha1, sha256 } from '../../lib/dist/platform/hashing.js';
import { installPlatform } from '../../lib/dist/platform/index.js';
import { nodePlatform } from '../../lib/dist/platform/node.js';
import { PageWriteLedger } from '../src/files/page-write-ledger.ts';
import { ScratchBuildReport } from '../src/fluidcad-server/scratch-build.ts';
import { FluidCadServer } from '../src/fluidcad-server/server.ts';
import { TreeHash } from '../src/packages/tree-hash.ts';
import { RenderInputs } from '../src/render-inputs.ts';
import { TimelineBreakpoint } from '../src/timeline-breakpoint.ts';

const TEXT = 'größe ✓ 🧊\r\n\0end';

/** The server's own keys, made from what it reads of itself for them. */
const server = Object.assign(Object.create(FluidCadServer.prototype), { overridesKey: (file: string) => `overrides of ${file}` });

describe.each([['Node', nodePlatform], ['a browser', { ...nodePlatform, sha1, sha256 }]])('hashes made by %s', (_where, platform) => {
  function hashed<T>(run: () => T): T {
    installPlatform(platform);
    return run();
  }

  afterEach(() => {
    installPlatform(nodePlatform);
  });

  it('of a package tree, its paths in the order of their UTF-8 bytes', () => {
    const utf8 = new TextEncoder();
    // In UTF-16, as strings compare, the ice cube comes before the full-width tilde.
    const files = {
      'parts/🧊.part.js': utf8.encode('ice'),
      'parts/～.part.js': utf8.encode('tilde'),
      'parts/größe.part.js': utf8.encode(TEXT),
      'parts-2.js': utf8.encode('a sibling'),
      'index.js': utf8.encode('export {};\n'),
      'Zed.js': new Uint8Array([0, 255, 128, 13, 10]),
      'empty.js': new Uint8Array(0),
    };
    expect(hashed(() => TreeHash.ofFiles(files))).toBe('sha256-pE7wFKzmSXuK5UU1B/vJ4sGtHKPplT+UUe+gMafaQKA=');
    expect(hashed(() => TreeHash.ofFiles({}))).toBe('sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=');
  });

  it('of a render\'s input, as text and as bytes', () => {
    expect(hashed(() => RenderInputs.hashOf(TEXT))).toBe('136e20174977625d8b65c83d0c273ab405f145ef');
    expect(hashed(() => RenderInputs.hashOf(new TextEncoder().encode(TEXT)))).toBe('136e20174977625d8b65c83d0c273ab405f145ef');
  });

  it('of the code a breakpoint is moved in', () => {
    expect(hashed(() => TimelineBreakpoint.capture(TEXT, null).sourceHash)).toBe('83f0902a3489f7a377e0fb3cff9b2fc3e31021727500f946098cd03091ecd558');
  });

  it('of what a page wrote', () => {
    const digest = hashed(() => (PageWriteLedger as unknown as { digest(content: string): string }).digest(TEXT));
    expect(digest).toBe('136e20174977625d8b65c83d0c273ab405f145ef');
  });

  it('of what a build draws', () => {
    const rows = [
      { visible: false, sceneShapes: [{ shapeType: 'solid', meshKey: 'hidden' }] },
      { sceneShapes: [{ shapeType: 'solid', meshKey: 'größe' }, { shapeType: 'wire', isMetaShape: true, meshes: [{ vertices: [0, 1.5] }] }] },
      {},
    ];
    const assembly = { instances: [{ id: 'a', sourceLocation: { line: 3 } }], mates: [] as unknown[] };
    expect(hashed(() => ScratchBuildReport.geometryOf(rows, null))).toBe('bb450851eec450a032f3380ca25204c260977bfb');
    expect(hashed(() => ScratchBuildReport.geometryOf(rows, assembly))).toBe('29676ff0a3bc0a57991cc0ef0e8abcd12401ab74');
  });

  it('of a render\'s code and overrides, and of a scratch build\'s request', () => {
    expect(hashed(() => server.computeParamsHash('/p/a.part.js', TEXT))).toBe('c59b1df9b7ce4c044dffc1852cbec7d2326ec9a0');
    expect(hashed(() => server.scratchKey('/p/a.part.js', TEXT, { base: 'session', params: { b: 1, a: '✓' }, exportName: 'plate' }))).toBe('3e6b0399446f3ad194af95fc53bca0bf84797fe1');
    expect(hashed(() => server.scratchKey('/p/a.part.js', TEXT, { base: 'literals', configuration: 'M3' }))).toBe('f0cbe145d67d69a89c2183d4bec6ff9630da2940');
  });
});
