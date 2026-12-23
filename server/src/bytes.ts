const encoder = new TextEncoder();
// A decoder drops a byte order mark unless told, and a file's is part of its text.
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

const BASE64 = encoder.encode('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/');
/** The value of each base64 character, by its code; the URL alphabet's two beside the plain ones. */
const BASE64_VALUES = new Int8Array(128).fill(-1);
BASE64.forEach((code, value) => {
  BASE64_VALUES[code] = value;
});
BASE64_VALUES['-'.charCodeAt(0)] = 62;
BASE64_VALUES['_'.charCodeAt(0)] = 63;
const PADDING = '='.charCodeAt(0);

/** Bytes and their spellings, for code that runs in a browser too: what Node's `Buffer` does there is not. */
export class Bytes {
  /** `text` as UTF-8. */
  static ofText(text: string): Uint8Array {
    return encoder.encode(text);
  }

  /** The UTF-8 `bytes` as text, a byte order mark kept. */
  static toText(bytes: Uint8Array): string {
    return decoder.decode(bytes);
  }

  /** How many bytes `text` takes as UTF-8. */
  static sizeOfText(text: string): number {
    return encoder.encode(text).length;
  }

  /**
   * The bytes `text` spells in base64. As forgiving as Node: what is no
   * base64 character is skipped, the padding may be missing, and the text
   * ends at the first `=`.
   */
  static ofBase64(text: string): Uint8Array {
    const out = new Uint8Array(Math.ceil(text.length * 3 / 4));
    let length = 0;
    let held = 0;
    let bits = 0;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code === PADDING) {
        break;
      }
      const value = code < 128 ? BASE64_VALUES[code] : -1;
      if (value < 0) {
        continue;
      }
      held = ((held << 6) | value) & 0xffff;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out[length++] = held >> bits;
      }
    }
    return length === out.length ? out : out.slice(0, length);
  }

  static toBase64(bytes: Uint8Array): string {
    const out = new Uint8Array(Math.ceil(bytes.length / 3) * 4).fill(PADDING);
    let length = 0;
    for (let i = 0; i < bytes.length; i += 3) {
      const group = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
      out[length++] = BASE64[group >> 18];
      out[length++] = BASE64[(group >> 12) & 63];
      if (i + 1 < bytes.length) {
        out[length++] = BASE64[(group >> 6) & 63];
      }
      if (i + 2 < bytes.length) {
        out[length++] = BASE64[group & 63];
      }
    }
    return decoder.decode(out);
  }

  static toHex(bytes: Uint8Array): string {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  static concat(chunks: readonly Uint8Array[]): Uint8Array {
    const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let at = 0;
    for (const chunk of chunks) {
      out.set(chunk, at);
      at += chunk.length;
    }
    return out;
  }

  /** The order of two byte strings, byte by byte, the shorter first when it begins the longer. */
  static compare(a: Uint8Array, b: Uint8Array): number {
    const shared = Math.min(a.length, b.length);
    for (let i = 0; i < shared; i++) {
      if (a[i] !== b[i]) {
        return a[i] - b[i];
      }
    }
    return a.length - b.length;
  }
}
