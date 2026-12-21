import { describe, it, expect } from 'vitest';
import { removeStatementWithAssemblySweep } from '../src/assembly-delete-sweep.ts';
import { PartImplicitConnectors } from '../src/implicit-connectors.ts';
import { applyFeatureEdit, type ApplyFeatureEditSpec } from '../src/apply-feature-edit/index.ts';

// The connectors a mate dialog made go with the last statement that reads
// them: a declaration in the assembly file through the file's own delete
// sweep, a statement in a part's file through a project-wide read check.

describe('a mate dialog\'s declaration goes with its last reader', () => {
  const ASSEMBLY = [
    `import { insert, mate, connector, select } from 'fluidcad/core';`,           // 1
    `import { face } from 'fluidcad/filters';`,                                   // 2
    `import { bearing } from '@acme/bearings';`,                                  // 3
    `import { shaft } from './shaft.part.js';`,                                   // 4
    ``,                                                                           // 5
    `connector(bearing, 'c1', () => select(face().planar()).center()).implicit();`, // 6
    `connector(bearing, 'seat', () => select(face().cylinder()).center());`,      // 7
    `const b1 = insert(bearing);`,                                                // 8
    `const b2 = insert(bearing);`,                                                // 9
    `const s1 = insert(shaft).grounded();`,                                       // 10
    `mate('fastened', s1.connectors.end, b1.connectors.c1);`,                     // 11
    `mate('fastened', s1.connectors.tip, b2.connectors.c1);`,                     // 12
    ``,
  ].join('\n');

  it('stays while another mate reads it', async () => {
    const { newCode } = await removeStatementWithAssemblySweep(ASSEMBLY, 11);
    expect(newCode).not.toContain(`b1.connectors.c1`);
    expect(newCode).toContain(`connector(bearing, 'c1'`);
  });

  it('goes with the last mate that reads it', async () => {
    const first = await removeStatementWithAssemblySweep(ASSEMBLY, 11);
    const { newCode } = await removeStatementWithAssemblySweep(first.newCode, 11);
    expect(newCode).not.toContain(`mate(`);
    expect(newCode).not.toContain(`connector(bearing, 'c1'`);
    // A declaration the user wrote, without the mark, is theirs to keep.
    expect(newCode).toContain(`connector(bearing, 'seat'`);
    expect(newCode).toContain(`const b1 = insert(bearing);`);
  });

  it('goes when deleting the instances takes its mates', async () => {
    const first = await removeStatementWithAssemblySweep(ASSEMBLY, 9);
    expect(first.newCode).toContain(`connector(bearing, 'c1'`);
    const { newCode } = await removeStatementWithAssemblySweep(first.newCode, 8);
    expect(newCode).not.toContain(`connector(bearing, 'c1'`);
    expect(newCode).not.toContain(`mate(`);
  });

  it('is not counted read by an instance of another part with a connector of the same name', async () => {
    const code = ASSEMBLY.replace(
      `mate('fastened', s1.connectors.tip, b2.connectors.c1);`,
      `mate('fastened', s1.connectors.c1, b2.connectors.seat);`,
    );
    const { newCode } = await removeStatementWithAssemblySweep(code, 11);
    expect(newCode).toContain(`s1.connectors.c1`);
    expect(newCode).not.toContain(`connector(bearing, 'c1'`);
  });

  it('stays when a holder it cannot trace reads the name', async () => {
    const code = ASSEMBLY.replace(
      `mate('fastened', s1.connectors.tip, b2.connectors.c1);`,
      `mate('fastened', s1.connectors.tip, rig.parts.inner.connectors.c1);`,
    );
    const { newCode } = await removeStatementWithAssemblySweep(code, 11);
    expect(newCode).toContain(`connector(bearing, 'c1'`);
  });

  it('leaves a part file alone', async () => {
    const part = [
      `export const arm = part('Arm', () => {`,
      `  const e = extrude(10)`,
      `  connector('c1', e.endFaces(0).center()).implicit()`,
      `  fillet(2)`,
      `})`,
    ].join('\n');
    const { newCode } = await removeStatementWithAssemblySweep(part, 4);
    expect(newCode).toContain(`connector('c1', e.endFaces(0).center()).implicit()`);
    expect(newCode).not.toContain('fillet');
  });
});

describe('a mate dialog\'s connector in a part file goes with its last reader', () => {
  const PART_FILE = '/ws/arm.part.js';
  const RIG_FILE = '/ws/rig.assembly.js';
  const OTHER_FILE = '/ws/other.assembly.js';

  const PART = [
    `import { part, extrude, connector } from 'fluidcad/core';`,   // 1
    ``,                                                             // 2
    `export const arm = part('Arm', () => {`,                       // 3
    `  const e = extrude(10)`,                                      // 4
    `  connector('hinge', e.startFaces(0).center())`,               // 5
    `  connector('c1', e.endFaces(0).center()).implicit()`,         // 6
    `  connector('c2', e.sideFaces(0).center()).offset(0, 0, 2).implicit()`, // 7
    `})`,
    ``,
  ].join('\n');
  const rig = (mates: string[]) => [
    `import { insert, mate } from 'fluidcad/core';`,
    `import { arm } from './arm.part.js';`,
    `import { base } from './base.part.js';`,
    `const arm1 = insert(arm);`,
    `const base1 = insert(base).grounded();`,
    ...mates,
    ``,
  ].join('\n');

  function harness(files: Record<string, string>) {
    const sent: ApplyFeatureEditSpec[] = [];
    const scripts = {
      read: async (filePath: string) => files[filePath] ?? null,
      others: async (filePath: string) => Object.entries(files)
        .filter(([path]) => path !== filePath)
        .map(([path, code]) => ({ filePath: path, code })),
    };
    const sender = {
      send: async (spec: ApplyFeatureEditSpec) => {
        sent.push(spec);
        const result = await applyFeatureEdit(files[spec.filePath], spec);
        if (result.error) {
          return { error: result.error };
        }
        files[spec.filePath] = result.newCode;
        return {};
      },
      isReadOnly: (file: string | null | undefined) => file === '/lib/pkg/gear.part.js',
    };
    return { sweep: new PartImplicitConnectors(scripts as any, sender), sent, files };
  }

  const SITES = [
    { name: 'c1', filePath: PART_FILE, line: 6 },
    { name: 'c2', filePath: PART_FILE, line: 7 },
  ];

  it('removes the connectors no script reads, and leaves the part\'s own', async () => {
    const { sweep, files } = harness({ [PART_FILE]: PART, [RIG_FILE]: rig([`mate('fastened', arm1.connectors.c1, base1.connectors.top);`]) });
    // The mate is gone from the file as the removal leaves it.
    const removed = await sweep.sweep(SITES, RIG_FILE, rig([]));
    expect(removed).toEqual([`c2 in ${PART_FILE}`, `c1 in ${PART_FILE}`]);
    expect(files[PART_FILE]).not.toContain(`connector('c1'`);
    expect(files[PART_FILE]).not.toContain(`connector('c2'`);
    expect(files[PART_FILE]).toContain(`connector('hinge', e.startFaces(0).center())`);
  });

  it('keeps a connector the file still reads after the removal', async () => {
    const { sweep, files } = harness({ [PART_FILE]: PART, [RIG_FILE]: rig([]) });
    const after = rig([`mate('revolute', arm1.connectors.c1, base1.connectors.top);`]);
    const removed = await sweep.sweep(SITES, RIG_FILE, after);
    expect(removed).toEqual([`c2 in ${PART_FILE}`]);
    expect(files[PART_FILE]).toContain(`connector('c1', e.endFaces(0).center()).implicit()`);
  });

  it('keeps a connector another assembly of the project reads', async () => {
    const { sweep, files } = harness({
      [PART_FILE]: PART,
      [RIG_FILE]: rig([]),
      [OTHER_FILE]: rig([`mate('slider', arm1.connectors.c2, base1.connectors.rail);`]),
    });
    const removed = await sweep.sweep(SITES, RIG_FILE, rig([]));
    expect(removed).toEqual([`c1 in ${PART_FILE}`]);
    expect(files[PART_FILE]).toContain(`connector('c2'`);
  });

  it('leaves a statement that is no longer the implicit connector it was', async () => {
    const edited = PART.replace(`connector('c1', e.endFaces(0).center()).implicit()`, `connector('c1', e.endFaces(0).center())`);
    const { sweep, sent } = harness({ [PART_FILE]: edited, [RIG_FILE]: rig([]) });
    const removed = await sweep.sweep([{ name: 'c1', filePath: PART_FILE, line: 6 }], RIG_FILE, rig([]));
    expect(removed).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('leaves a connector bound to a variable, one in the file being edited, and one in a package', async () => {
    const bound = PART.replace(`  connector('c1',`, `  const c1 = connector('c1',`);
    const { sweep, sent } = harness({ [PART_FILE]: bound, [RIG_FILE]: rig([]), '/lib/pkg/gear.part.js': PART });
    const removed = await sweep.sweep([
      { name: 'c1', filePath: PART_FILE, line: 6 },
      { name: 'c1', filePath: RIG_FILE, line: 4 },
      { name: 'c1', filePath: '/lib/pkg/gear.part.js', line: 6 },
    ], RIG_FILE, rig([]));
    expect(removed).toEqual([]);
    expect(sent).toEqual([]);
  });
});
