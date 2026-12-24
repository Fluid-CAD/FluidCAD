/**
 * A path as the value of a `sourceURL` comment that every engine keeps whole.
 * V8 drops a value with whitespace or a quote in it and Firefox cuts it at
 * the first space; a line break would end the comment and leave the rest of
 * the path to be run. `%` is encoded so that decoding is exact, parentheses
 * and `@` so that no part of a path reads like the stack frame around it.
 * `StackFrames.filePath` decodes it.
 */
export function encodeSourceUrl(path: string): string {
  return path.replace(/[\s%@"'()]/g, (char) => (char < '\u0080' ? `%${char.charCodeAt(0).toString(16).padStart(2, '0')}` : encodeURIComponent(char)));
}
