import { describe, expect, it } from 'vitest';
import { decodeSourceUrl, encodeSourceUrl } from '../src/source-url.ts';
import { StackFrames } from '../src/stack-frames.ts';

const read = (stack: string, message?: string) => StackFrames.parse(stack, message)
  .map(({ path, functionName, line, column, async }) => [functionName, path, line, column, async]);

describe('StackFrames', () => {
  // The stacks below were recorded from the browsers `run.mjs` starts.
  it('reads Chromium', () => {
    expect(read([
      'Error: one', '    at at (/project/probe.js:5:23)', '    at eval (/project/My%20Projects/%28a%29.part.js:5:27)', '    at Array.map (<anonymous>)',
      '    at async eval (/project/box.part.js:11:15)', '    at get value (/project/box.part.js:46:43)', '    at <static_initializer> (/project/box.part.js:45:31)',
      '    at new Probe (/project/probe.js:12:5)', '    at async http://localhost:1/worker.js:20:9',
    ].join('\n'), 'one')).toEqual([
      ['at', '/project/probe.js', 5, 23, false], ['eval', '/project/My Projects/(a).part.js', 5, 27, false], ['eval', '/project/box.part.js', 11, 15, true],
      ['get value', '/project/box.part.js', 46, 43, false], ['<static_initializer>', '/project/box.part.js', 45, 31, false],
      ['new Probe', '/project/probe.js', 12, 5, false], ['', 'http://localhost:1/worker.js', 20, 9, true],
    ]);
  });

  it('reads Firefox', () => {
    expect(read([
      'at@/project/probe.js:5:14', '@/project/قطعة%20a%40b.part.js:5:27', 'c<@/project/box.part.js:5:15', 'async*@/project/box.part.js:11:61',
      'get value@/project/box.part.js:46:43', '@http://localhost:1/worker.js line 290 > eval:20:18', '',
    ].join('\n'))).toEqual([
      ['at', '/project/probe.js', 5, 14, false], ['', '/project/قطعة a@b.part.js', 5, 27, false], ['c<', '/project/box.part.js', 5, 15, false],
      ['', '/project/box.part.js', 11, 61, true], ['get value', '/project/box.part.js', 46, 43, false],
      ['', 'http://localhost:1/worker.js line 290 > eval', 20, 18, false],
    ]);
  });

  it('reads WebKit', () => {
    const blob = 'blob:http://localhost:1/1de86a4b-331a-4f34-a753-d682c499ddeb';
    expect(read([
      'cap@http://localhost:1/worker.js:2:24', `@${blob}:3:30`, 'map@[native code]', 'A@', '@', `run@${blob}:14:8`, 'module code@http://localhost:1/f.js:18:97',
    ].join('\n'))).toEqual([
      ['cap', 'http://localhost:1/worker.js', 2, 24, false], ['', blob, 3, 30, false], ['run', blob, 14, 8, false],
      ['module code', 'http://localhost:1/f.js', 18, 97, false],
    ]);
  });

  it('does not take the message of a Chromium error for a frame', () => {
    const message = 'skipped by\n    at copy (/project/other.part.js:9:9)';
    expect(read(`Error: ${message}\n    at eval (/project/box.part.js:2:7)`, message)).toEqual([['eval', '/project/box.part.js', 2, 7, false]]);
  });
});

describe('encodeSourceUrl', () => {
  it('is undone exactly', () => {
    for (const path of ['/a b/100%/c.part.js', '/a%20b/(1)/x@y.part.js', '/قطعة/é.part.js', '/tab\there\u00a0.part.js']) {
      const encoded = encodeSourceUrl(path);
      expect(encoded).not.toMatch(/[\s()@]/);
      expect(decodeSourceUrl(encoded)).toBe(path);
    }
  });
});
