// Runs tasks of web/worker.ts in a worker of one page, as the product will.
/** A worker on `page` (already on the server's origin); `call` runs a task in it. */
export async function openWorker(page, url = '/worker.js') {
  await page.evaluate((workerUrl) => new Promise((done, fail) => {
    const worker = new Worker(workerUrl, { type: 'module' });
    const waiting = new Map([['ready', { done }]]);
    let next = 0;
    worker.onerror = (event) => fail(new Error(`worker: ${event.message}`));
    worker.onmessage = ({ data: { id, value, error } }) => {
      const call = waiting.get(id);
      waiting.delete(id);
      error ? call.fail(new Error(error)) : call.done(value);
    };
    globalThis.callWorker = (task, input) => new Promise((resolve, reject) => {
      waiting.set(next, { done: resolve, fail: reject });
      worker.postMessage({ id: next++, task, input });
    });
  }), url);
  return (task, input) => page.evaluate(([name, value]) => globalThis.callWorker(name, value), [task, input]);
}
