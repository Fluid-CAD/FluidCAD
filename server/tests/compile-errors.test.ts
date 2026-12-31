import { describe, expect, it } from 'vitest';
import { CompileErrors } from '../src/fluidcad-server/compile-errors.ts';

// A render that threw, as the pages' banner shows it.

// What the parser says of `sheet('B' oops, …)`: the code excerpted twice, once for each place it points at.
const PARSE = [
  'Parse failure: Parse failed with 1 error:',
  'Expected `,` or `)` but found `Identifier`',
  " 8:   view(bracket, 'iso').at(300, 200);",
  ' 9: ',
  "10:   sheet('B' oops, { standard: 'asme' });",
  '                ^',
  "11:   const top = view(bracket, 'top');",
  " 8:   view(bracket, 'iso').at(300, 200);",
  ' 9: ',
  "10:   sheet('B' oops, { standard: 'asme' });",
  '           ^',
  "11:   const top = view(bracket, 'top');",
  'At file: virtual:live-render:/ws/two-sheets.drawing.js:10:12',
].join('\n');

describe('CompileErrors', () => {
  it('shows a syntax error\'s excerpt once, the one that points at the error, and names the file by its path', () => {
    expect(CompileErrors.tidy(PARSE)).toBe([
      'Parse failure: Parse failed with 1 error:',
      'Expected `,` or `)` but found `Identifier`',
      " 8:   view(bracket, 'iso').at(300, 200);",
      ' 9: ',
      "10:   sheet('B' oops, { standard: 'asme' });",
      '                ^',
      "11:   const top = view(bracket, 'top');",
      'At file: /ws/two-sheets.drawing.js:10:12',
    ].join('\n'));
    const described = CompileErrors.describe('virtual:live-render:/ws/two-sheets.drawing.js', new Error(PARSE), []);
    expect(described.message).toBe(CompileErrors.tidy(PARSE));
    expect(described.filePath).toBe('/ws/two-sheets.drawing.js');
  });

  it('keeps excerpts of different lines, and every other message as it is', () => {
    const two = ['Two errors:', '1: a(', '   ^', '2: b', '7: c)', '    ^', '8: d', 'End.'].join('\n');
    expect(CompileErrors.tidy(two)).toBe(two);
    for (const message of ['view(): the first argument is the part to draw — got a number.', 'x is not defined', 'a\n\nb', '']) {
      expect(CompileErrors.tidy(message)).toBe(message);
    }
  });
});
