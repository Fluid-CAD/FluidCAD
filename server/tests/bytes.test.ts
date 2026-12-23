import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Bytes } from '../src/bytes.ts';

const TEXTS = ['', 'plain', 'größe ✓ 🧊', '\uFEFFmarked', 'broken \uD83E pair', 'a\0b'];

describe('Bytes, held to what Buffer answers', () => {
  it('spells text as UTF-8 and back, a byte order mark kept', () => {
    for (const text of TEXTS) {
      const bytes = Buffer.from(text);
      expect(Buffer.from(Bytes.ofText(text)).equals(bytes)).toBe(true);
      expect(Bytes.sizeOfText(text)).toBe(Buffer.byteLength(text));
      expect(Bytes.toText(bytes)).toBe(bytes.toString('utf8'));
    }
    const invalid = new Uint8Array([0x67, 0xf6, 0xe2, 0x9c, 0x20, 0xff]);
    expect(Bytes.toText(invalid)).toBe(Buffer.from(invalid).toString('utf8'));
  });

  it('counts text of any length, a character of two halves parted nowhere', () => {
    // Every offset of the pairs against the pieces it is counted in.
    for (const lead of ['', 'a', 'ab']) {
      const text = lead + '🧊'.repeat(30_000);
      expect(Bytes.sizeOfText(text)).toBe(Buffer.byteLength(text));
    }
    expect(Bytes.sizeOfText('✓'.repeat(50_000))).toBe(150_000);
    expect(Bytes.sizeOfText('\uD83E'.repeat(50_000))).toBe(150_000);
  });

  it('spells base64 and hexadecimal, at every length of a last group', () => {
    const bytes = randomBytes(100_000);
    for (const length of [0, 1, 2, 3, 4, 5, 99_999, 100_000]) {
      const part = bytes.subarray(0, length);
      expect(Bytes.toBase64(part)).toBe(part.toString('base64'));
      expect(Buffer.from(Bytes.ofBase64(part.toString('base64'))).equals(part)).toBe(true);
      expect(Buffer.from(Bytes.ofBase64(part.toString('base64url'))).equals(part)).toBe(true);
    }
    expect(Bytes.toHex(bytes.subarray(0, 300))).toBe(bytes.subarray(0, 300).toString('hex'));
  });

  it('reads base64 that is not quite, as Buffer does', () => {
    for (const text of ['YQ', 'YQ=', 'YQ==YQ==', 'YW Jj\r\nZA==', 'YWI=!!YWI=', '====YQ', 'Y', '!!!', 'not base64 at all.', '{"json":1}']) {
      expect(Buffer.from(Bytes.ofBase64(text)).toString('hex'), text).toBe(Buffer.from(text, 'base64').toString('hex'));
    }
  });

  it('joins pieces and orders them byte by byte', () => {
    const pieces = ['b', '', 'a', 'ab', '～', '🧊', 'Z'].map((text) => Buffer.from(text));
    expect(Buffer.from(Bytes.concat(pieces)).equals(Buffer.concat(pieces))).toBe(true);
    expect([...pieces].sort(Bytes.compare)).toEqual([...pieces].sort(Buffer.compare));
  });
});
