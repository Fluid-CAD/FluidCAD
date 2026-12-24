// The Node globals the bundle refers to, injected by esbuild where used.
// `Buffer` offers only what server/src calls on it.
const encoder = new TextEncoder();
const base64 = (bytes: Uint8Array): string => {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(text);
};

class BufferShim extends Uint8Array {
  static from(value: any, encoding?: any): any {
    if (typeof value !== 'string') {
      const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : value;
      const copy = new BufferShim(bytes.length);
      copy.set(bytes);
      return copy;
    }
    if (encoding === 'base64' || encoding === 'base64url') {
      const text = atob(value.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, ''));
      return BufferShim.from(Uint8Array.from(text, (c) => c.charCodeAt(0)));
    }
    return BufferShim.from(encoder.encode(value));
  }
  static alloc(size: number) { return new BufferShim(size); }
  static byteLength(value: string | Uint8Array) { return typeof value === 'string' ? encoder.encode(value).length : value.byteLength; }
  static isBuffer(value: unknown) { return value instanceof BufferShim; }
  static concat(list: Uint8Array[]) {
    const out = new BufferShim(list.reduce((n, b) => n + b.length, 0));
    list.reduce((at, b) => { out.set(b, at); return at + b.length; }, 0);
    return out;
  }
  static compare(a: Uint8Array, b: Uint8Array) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (a[i] !== b[i]) { return a[i] < b[i] ? -1 : 1; }
    }
    return Math.sign(a.length - b.length);
  }
  toString(encoding = 'utf8'): string {
    if (encoding === 'hex') { return Array.from(this, (b) => b.toString(16).padStart(2, '0')).join(''); }
    if (encoding === 'base64') { return base64(this); }
    if (encoding === 'base64url') { return base64(this).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
    return new TextDecoder().decode(this);
  }
}
export { BufferShim as Buffer };

export const process = {
  env: {} as Record<string, string | undefined>, platform: 'browser', arch: 'wasm', pid: 1, versions: {}, argv: [],
  cwd: () => '/', on: () => {}, exit: () => {}, kill: () => true, setSourceMapsEnabled: () => {}, send: undefined as undefined | ((m: any) => void),
};
const { port1, port2 } = new MessageChannel();
const immediates: (() => void)[] = [];
port1.onmessage = () => immediates.shift()?.();
export const setImmediate = (fn: () => void) => { immediates.push(fn); port2.postMessage(0); };
