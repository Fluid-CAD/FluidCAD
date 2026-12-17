import { describe, it, expect } from 'vitest';
import { Command } from 'commander';
import {
  EXIT_CLEAR,
  EXIT_COMMAND_FAILED,
  EXIT_INTERFERENCE,
  exitCodeForReport,
  formatBodyLabel,
  formatInterferenceReport,
  formatVolume,
  isInterferenceReport,
  parseInterfereOptions,
} from '../lib/interfere.js';
import { registerInterfereCommand } from '../commands/interfere.js';

// `fluidcad interfere`: the flags and the request body they become, the
// report as the terminal shows it in each verdict, the exit code a report
// maps to, and the command's own surface.

const lid = { shapeId: 's1', sceneObjectId: 'o1', sceneObjectName: 'Extrude 1', part: 'Lid', instanceId: 'lid-1' };
const base = { shapeId: 's2', sceneObjectId: 'o2', sceneObjectName: 'Extrude 2', part: 'Base', instanceId: 'base-1' };
const pin = { shapeId: 's3', sceneObjectId: 'o3', sceneObjectName: 'Revolve 1', part: 'Pin', instanceId: 'pin-1' };

function report(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    bodies: 3,
    units: 3,
    checked: 2,
    rejectedByBounds: 1,
    clashes: [],
    intraPart: [],
    failed: [],
    tolerance: 1,
    unit: 'mm',
    ...overrides,
  };
}

describe('parseInterfereOptions', () => {
  it('sends an empty body when no flag narrows the check', () => {
    expect(parseInterfereOptions({})).toEqual({ body: {}, json: false });
    expect(parseInterfereOptions({ timeout: '60', project: '.', entry: 'a.assembly.js', port: '3100' }).body).toEqual({});
  });

  it('reads --tolerance as a volume of 0 or more', () => {
    expect(parseInterfereOptions({ tolerance: '0.01' }).body).toEqual({ tolerance: 0.01 });
    expect(parseInterfereOptions({ tolerance: '0' }).body).toEqual({ tolerance: 0 });
    expect(parseInterfereOptions({ tolerance: '1e-3' }).body).toEqual({ tolerance: 0.001 });
  });

  it('refuses a --tolerance that is not a finite number of 0 or more', () => {
    expect(() => parseInterfereOptions({ tolerance: 'tight' })).toThrow('Invalid --tolerance "tight": expected a number.');
    expect(() => parseInterfereOptions({ tolerance: '-1' })).toThrow('Invalid --tolerance "-1": expected a number of at least 0.');
    expect(() => parseInterfereOptions({ tolerance: 'Infinity' })).toThrow(/Invalid --tolerance "Infinity"/);
    expect(() => parseInterfereOptions({ tolerance: '' })).toThrow(/Invalid --tolerance ""/);
    expect(() => parseInterfereOptions({ tolerance: '  ' })).toThrow(/Invalid --tolerance/);
  });

  it('takes ids space separated, comma separated, or both', () => {
    expect(parseInterfereOptions({ instances: ['lid-1', 'base-1'] }).body).toEqual({ instanceIds: ['lid-1', 'base-1'] });
    expect(parseInterfereOptions({ instances: ['lid-1,base-1'] }).body).toEqual({ instanceIds: ['lid-1', 'base-1'] });
    expect(parseInterfereOptions({ shapes: ['s1, s2', 's3'] }).body).toEqual({ shapeIds: ['s1', 's2', 's3'] });
    expect(parseInterfereOptions({ instances: ['lid-1'], shapes: ['s1,s2'] }).body)
      .toEqual({ instanceIds: ['lid-1'], shapeIds: ['s1', 's2'] });
  });

  it('sends an id once however often it is listed', () => {
    expect(parseInterfereOptions({ instances: ['lid-1,lid-1', 'lid-1'] }).body).toEqual({ instanceIds: ['lid-1'] });
  });

  it('refuses an id list with no id in it', () => {
    expect(() => parseInterfereOptions({ instances: [','] })).toThrow('Invalid --instances: expected at least one id.');
    expect(() => parseInterfereOptions({ shapes: [' '] })).toThrow('Invalid --shapes: expected at least one id.');
  });

  it('turns --json on only when it is given', () => {
    expect(parseInterfereOptions({ json: true }).json).toBe(true);
    expect(parseInterfereOptions({ json: undefined }).json).toBe(false);
  });
});

describe('formatBodyLabel', () => {
  it('names an assembly instance by its part and instance id', () => {
    expect(formatBodyLabel(lid)).toBe('Lid (lid-1)');
    expect(formatBodyLabel({ ...lid, part: null })).toBe('Extrude 1 (lid-1)');
  });

  it('names a body of a part by the part and the feature that made it', () => {
    expect(formatBodyLabel({ ...lid, instanceId: undefined })).toBe('Lid / Extrude 1');
    expect(formatBodyLabel({ ...lid, instanceId: undefined, sceneObjectName: 'Lid' })).toBe('Lid');
  });

  it('names a body outside any part by its feature and shape id', () => {
    expect(formatBodyLabel({ ...lid, instanceId: undefined, part: null })).toBe('Extrude 1 (s1)');
  });
});

describe('formatVolume', () => {
  it('keeps six significant digits and drops the float noise past them', () => {
    expect(formatVolume(12.500000000000002)).toBe('12.5');
    expect(formatVolume(1234.56789)).toBe('1234.57');
    expect(formatVolume(0.000123456789)).toBe('0.000123457');
    expect(formatVolume(1)).toBe('1');
  });
});

describe('formatInterferenceReport', () => {
  it('a clean pass: the counts and the tolerance applied', () => {
    expect(formatInterferenceReport(report()))
      .toBe('No interference (3 bodies in 3 parts or instances, 2 pairs checked, tolerance 1 mm³).');
    expect(formatInterferenceReport(report({ bodies: 2, units: 2, checked: 1, tolerance: 0.0000610237, unit: 'in' })))
      .toBe('No interference (2 bodies in 2 parts or instances, 1 pair checked, tolerance 0.0000610237 in³).');
  });

  it('clashes: the pairs by descending shared volume, each with its unit', () => {
    const text = formatInterferenceReport(report({
      ok: false,
      clashes: [
        { a: lid, b: pin, volume: 2.25 },
        { a: lid, b: base, volume: 40.000000000000004 },
      ],
    }));
    expect(text.split('\n')).toEqual([
      'Interference: 2 clashes (3 bodies in 3 parts or instances, 2 pairs checked, tolerance 1 mm³).',
      '  Lid (lid-1) <-> Base (base-1): 40 mm³',
      '  Lid (lid-1) <-> Pin (pin-1): 2.25 mm³',
    ]);
  });

  it('one clash is singular, and the report\'s own order is left alone', () => {
    const clashes = [{ a: lid, b: pin, volume: 1.5 }, { a: lid, b: base, volume: 3 }];
    expect(formatInterferenceReport(report({ ok: false, clashes: [clashes[0]] })).split('\n')[0])
      .toMatch(/^Interference: 1 clash \(/);
    formatInterferenceReport(report({ ok: false, clashes }));
    expect(clashes.map((c) => c.volume)).toEqual([1.5, 3]);
  });

  it('failed checks: each pair with the kernel\'s message', () => {
    const text = formatInterferenceReport(report({
      ok: false,
      failed: [{ a: lid, b: base, message: 'boolean operation failed' }],
    }));
    expect(text.split('\n')).toEqual([
      'Check failed: 1 pair could not be compared.',
      '  Lid (lid-1) <-> Base (base-1): boolean operation failed',
    ]);
  });

  it('an inconclusive check says why, and is not a pass', () => {
    const text = formatInterferenceReport(report({
      ok: false,
      bodies: 1,
      units: 1,
      checked: 0,
      inconclusive: 'only one rendered solid; interference needs at least two bodies',
    }));
    expect(text).toBe('Inconclusive: only one rendered solid; interference needs at least two bodies.');
    expect(text).not.toContain('No interference');
  });

  it('clashes and failed pairs are both listed when a check has both', () => {
    const text = formatInterferenceReport(report({
      ok: false,
      clashes: [{ a: lid, b: base, volume: 4 }],
      failed: [{ a: lid, b: pin, message: 'boolean operation failed' }],
    }));
    expect(text).toContain('Interference: 1 clash');
    expect(text).toContain('Check failed: 1 pair could not be compared.');
  });

  it('overlaps inside one part are information, on a pass and on a clash alike', () => {
    const plate = { shapeId: 's4', sceneObjectId: 'o4', sceneObjectName: 'Extrude 1', part: 'Bracket' };
    const rib = { shapeId: 's5', sceneObjectId: 'o5', sceneObjectName: 'Extrude 2', part: 'Bracket' };
    const boss = { shapeId: 's6', sceneObjectId: 'o6', sceneObjectName: 'Extrude 3', part: 'Bracket' };
    const intraPart = [{ a: plate, b: rib, volume: 3 }, { a: plate, b: boss, volume: 8 }];

    expect(formatInterferenceReport(report({ intraPart })).split('\n')).toEqual([
      'No interference (3 bodies in 3 parts or instances, 2 pairs checked, tolerance 1 mm³).',
      'Overlaps inside one part: 2 (information, not counted as clashes).',
      '  Bracket / Extrude 1 <-> Bracket / Extrude 3: 8 mm³',
      '  Bracket / Extrude 1 <-> Bracket / Extrude 2: 3 mm³',
    ]);

    const clashing = formatInterferenceReport(report({ ok: false, clashes: [{ a: lid, b: base, volume: 4 }], intraPart }));
    expect(clashing.split('\n')[0]).toMatch(/^Interference: 1 clash/);
    expect(clashing).toContain('Overlaps inside one part: 2');
  });

  it('a report that failed without saying how is still not a pass', () => {
    expect(formatInterferenceReport(report({ ok: false })))
      .toBe('The check did not pass (3 bodies in 3 parts or instances, 2 pairs checked, tolerance 1 mm³).');
  });
});

describe('isInterferenceReport', () => {
  it('accepts a report and refuses anything else a server could send', () => {
    expect(isInterferenceReport(report())).toBe(true);
    expect(isInterferenceReport(null)).toBe(false);
    expect(isInterferenceReport('ok')).toBe(false);
    expect(isInterferenceReport({ error: 'no scene', code: 'no-scene' })).toBe(false);
    expect(isInterferenceReport({ ok: true })).toBe(false);
  });
});

describe('exit codes', () => {
  it('0 for a pass, 1 for anything a report calls not ok, 2 kept for a failed command', () => {
    expect([EXIT_CLEAR, EXIT_INTERFERENCE, EXIT_COMMAND_FAILED]).toEqual([0, 1, 2]);
    expect(exitCodeForReport(report())).toBe(0);
    expect(exitCodeForReport(report({ intraPart: [{ a: lid, b: base, volume: 2 }] }))).toBe(0);
    expect(exitCodeForReport(report({ ok: false, clashes: [{ a: lid, b: base, volume: 2 }] }))).toBe(1);
    expect(exitCodeForReport(report({ ok: false, failed: [{ a: lid, b: base, message: 'failed' }] }))).toBe(1);
    expect(exitCodeForReport(report({ ok: false, inconclusive: 'no rendered solid to compare' }))).toBe(1);
  });
});

describe('fluidcad interfere — the command', () => {
  function command(): Command {
    const program = new Command();
    registerInterfereCommand(program);
    return program.commands.find((c) => c.name() === 'interfere')!;
  }

  it('is registered with the project flags and its own', () => {
    const flags = command().options.map((o) => o.long);
    expect(flags).toEqual([
      '--project', '--workspace', '--entry', '--port', '--timeout', '--tolerance', '--instances', '--shapes', '--json',
    ]);
    expect(command().options.map((o) => o.short).filter(Boolean)).toEqual(['-w', '-e', '-p']);
  });

  it('has no --configuration flag', () => {
    expect(command().options.map((o) => o.long)).not.toContain('--configuration');
  });

  it('reads --instances and --shapes as lists and --timeout with its default', () => {
    const cmd = command();
    const parsed = cmd.parseOptions(['--instances', 'lid-1', 'base-1', '--shapes', 's1,s2', '--json']);
    expect(parsed.unknown).toEqual([]);
    expect(cmd.opts()).toMatchObject({ instances: ['lid-1', 'base-1'], shapes: ['s1,s2'], json: true, timeout: '60' });
    expect(parseInterfereOptions(cmd.opts())).toEqual({
      body: { instanceIds: ['lid-1', 'base-1'], shapeIds: ['s1', 's2'] },
      json: true,
    });
  });

  it('documents the three exit codes in its help', () => {
    let help = '';
    const cmd = command();
    cmd.configureOutput({ writeOut: (text) => { help += text; } });
    cmd.outputHelp();
    expect(help).toContain('Exit codes:');
    expect(help).toMatch(/^  0  no clash/m);
    expect(help).toMatch(/^  1  clashes were found/m);
    expect(help).toMatch(/^  2  the command failed/m);
    expect(help).toContain('fluidcad interfere --instances inst-0,inst-1');
  });
});
