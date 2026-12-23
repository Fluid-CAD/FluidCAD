// A worker blocked for good, as an idle pthread of the kernel's pool is, and
// holding a Web Lock that says it is alive. `how`: `js` blocks in
// Atomics.wait and `slices` in one a tenth of a second at a time; the rest
// block in wasm (WASM below). `nested` does it one worker down.
const wasm = (...body) => new Uint8Array([
  0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, // magic, version
  1, 4, 1, 0x60, 0, 0, // type: () -> ()
  2, 9, 1, 1, 0x65, 1, 0x6d, 2, 3, 1, 1, // import e.m, a shared one-page memory
  3, 2, 1, 0, // one function
  7, 5, 1, 1, 0x77, 0, 0, // exported as w
  10, body.length + 3, 1, body.length + 1, 0, ...body,
]);
const WAIT32 = [0xfe, 1, 2, 0]; // memory.atomic.wait32(address 0, expected 0, timeout)
const CELL_IS_0 = [0x41, 0, 0xfe, 0x10, 2, 0, 0x45]; // i32.atomic.load(0) == 0
const WASM = {
  wasm: wasm(0x41, 0, 0x41, 0, 0x42, 0x7f, ...WAIT32, 0x1a, 0x0b),
  // Waits again whenever it is woken, as a thread waiting for a condition does, until the cell is set.
  wasmLoop: wasm(3, 0x40, 0x41, 0, 0x41, 0, 0x42, 0x7f, ...WAIT32, 0x1a, ...CELL_IS_0, 0x0d, 0, 0x0b, 0x0b),
  // Computes, as a kernel operation that never ends, until the cell is set.
  wasmBusy: wasm(3, 0x40, ...CELL_IS_0, 0x0d, 0, 0x0b, 0x0b),
  // The same a tenth of a second at a time, until the wait answers something else than "timed out".
  wasmSlices: wasm(3, 0x40, 0x41, 0, 0x41, 0, 0x42, 0x80, 0xc2, 0xd7, 0x2f, ...WAIT32, 0x41, 2, 0x46, 0x0d, 0, 0x0b, 0x0b),
};

self.onmessage = async ({ data }) => {
  if (data.nested) {
    const child = new Worker(self.location.href, { type: 'module' });
    child.onmessage = (event) => self.postMessage(event.data);
    child.postMessage({ ...data, nested: false });
    return;
  }
  const { how, memory, name } = data;
  await new Promise((locked) => {
    navigator.locks.request(name, () => (locked(), new Promise(() => {})));
  });
  self.postMessage('blocking');
  await new Promise((done) => setTimeout(done, 50));
  const cell = new Int32Array(memory.buffer);
  if (how === 'js') {
    Atomics.wait(cell, 0, 0);
  } else if (how === 'slices') {
    while (Atomics.wait(cell, 0, 0, 100) === 'timed-out') { /* wait again */ }
  } else {
    (await WebAssembly.instantiate(WASM[how], { e: { m: memory } })).instance.exports.w();
  }
};
