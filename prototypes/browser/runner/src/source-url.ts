/**
 * A path as a `sourceURL` value every engine keeps whole. V8 drops a value
 * with whitespace in it and Firefox cuts it there. `%` is encoded so that
 * decoding is exact; parentheses and `@` so that no part of a path reads
 * like the frame syntax around it.
 */
export function encodeSourceUrl(path: string): string {
  return path.replace(/[\s%@]/g, encodeURIComponent).replace(/\(/g, '%28').replace(/\)/g, '%29');
}

/** The path {@link encodeSourceUrl} encoded; a text that is not valid percent-encoding is kept as it came. */
export function decodeSourceUrl(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}
