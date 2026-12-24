// WebKitGTK 2.54 isolates a worker (`crossOriginIsolated` is true) and gives it
// shared wasm memory, but no `SharedArrayBuffer` global. The kernel's glue
// tests for that name before it starts a thread, answers "no resources", and
// OCCT then waits for a thread that never comes. The constructor is reachable
// through a shared memory's own buffer.
self.sharedMemoryWas = typeof SharedArrayBuffer;
if (sharedMemoryWas === 'undefined' && self.crossOriginIsolated && !new URL(self.location.href).searchParams.has('unpatched')) {
  self.SharedArrayBuffer = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }).buffer.constructor;
}
