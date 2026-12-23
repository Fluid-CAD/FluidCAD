// Runs inside an engine worker, before the kernel. Counts the pthread workers
// the Emscripten glue creates and the threads it starts on them. With
// `?locks`, each pthread worker also takes a Web Lock (pthread-with-lock.js).
const locks = new URL(self.location.href).searchParams.has('locks');
const counts = { created: 0, terminated: 0, threadsStarted: 0, errors: [] };
const NativeWorker = self.Worker;
self.Worker = class extends NativeWorker {
  constructor(url, options) {
    const pthread = options?.name === 'em-pthread';
    super(pthread && locks ? new URL('/pthread-with-lock.js', self.location.origin) : url, options);
    if (pthread) {
      counts.created++;
      this.addEventListener('error', (e) => counts.errors.push(e.message ?? 'pthread worker failed to load'));
    }
  }
  postMessage(message, ...rest) {
    // The minified glue's commands: 1 loads the module, 2 hands the worker a pthread to run.
    if (message && Object.keys(message).length > 2 && Object.values(message)[0] === 2) {
      counts.threadsStarted++;
    }
    return super.postMessage(message, ...rest);
  }
  terminate() {
    counts.terminated++;
    return super.terminate();
  }
};
// Before the engine's own handler, and hidden from it.
self.addEventListener('message', (event) => {
  if (event.data?.type === '__probe') {
    event.stopImmediatePropagation();
    self.postMessage({ type: '__probe', isolated: self.crossOriginIsolated, sharedArrayBuffer: self.sharedMemoryWas, ...counts });
  }
});
