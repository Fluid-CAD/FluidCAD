// `crypto` for the browser: a synchronous SHA-1 and SHA-256, because every
// createHash call site is synchronous and WebCrypto's digest is not.
import { snapshot } from '../snapshot.ts';

const utf8 = new TextEncoder();

function pad(message: Uint8Array): DataView {
  const length = ((message.length + 8) >> 6) * 64 + 64;
  const padded = new Uint8Array(length);
  padded.set(message);
  padded[message.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(length - 8, Math.floor(message.length / 0x20000000));
  view.setUint32(length - 4, message.length << 3);
  return view;
}
const words = (values: Int32Array): Uint8Array => {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((v, i) => view.setInt32(i * 4, v));
  return out;
};

export function sha1(message: Uint8Array): Uint8Array {
  const view = pad(message);
  const h = new Int32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]);
  const w = new Int32Array(80);
  for (let at = 0; at < view.byteLength; at += 64) {
    for (let i = 0; i < 80; i++) {
      const x = i < 16 ? view.getInt32(at + i * 4) : w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
      w[i] = i < 16 ? x : (x << 1) | (x >>> 31);
    }
    let [a, b, c, d, e] = h;
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1]
        : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) | 0;
      e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = t;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e;
  }
  return words(h);
}

/** The first 32 fractional bits of the square and cube roots of the first primes. */
const [H256, K256] = (() => {
  const frac = (x: number) => ((x - Math.floor(x)) * 0x100000000) | 0;
  const primes: number[] = [];
  for (let n = 2; primes.length < 64; n++) {
    if (primes.every((p) => n % p !== 0)) {
      primes.push(n);
    }
  }
  return [new Int32Array(primes.slice(0, 8).map((p) => frac(Math.sqrt(p)))), new Int32Array(primes.map((p) => frac(Math.cbrt(p))))];
})();

export function sha256(message: Uint8Array): Uint8Array {
  const view = pad(message);
  const h = H256.slice();
  const w = new Int32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let at = 0; at < view.byteLength; at += 64) {
    for (let i = 0; i < 64; i++) {
      w[i] = i < 16 ? view.getInt32(at + i * 4)
        : (w[i - 16] + (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 7] + (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10))) | 0;
    }
    let [a, b, c, d, e, f, g, j] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (j + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      j = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, j].forEach((v, i) => { h[i] += v; });
  }
  return words(h);
}

const ALGORITHMS: Record<string, (m: Uint8Array) => Uint8Array> = { sha1, sha256 };

export function createHash(algorithm: string) {
  snapshot.count('createHash');
  const digest = ALGORITHMS[algorithm];
  if (!digest) {
    throw new Error(`no ${algorithm} in the browser build`);
  }
  const parts: Uint8Array[] = [];
  const hash = {
    update(data: string | Uint8Array) {
      parts.push(typeof data === 'string' ? utf8.encode(data) : data.slice());
      return hash;
    },
    digest(encoding?: string): any {
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      parts.reduce((at, p) => { all.set(p, at); return at + p.length; }, 0);
      const bytes = Buffer.from(digest(all));
      return encoding ? bytes.toString(encoding) : bytes;
    },
  };
  return hash;
}
export const randomUUID = () => globalThis.crypto.randomUUID();
export const randomBytes = (size: number) => Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(size)));
export const timingSafeEqual = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
export default { createHash, randomUUID, randomBytes, timingSafeEqual };
