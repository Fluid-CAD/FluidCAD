// What a started pthread needs from the browser, without the kernel: a worker
// posts a message to its nested worker, then blocks in Atomics.wait, as the
// kernel's thread does when it waits for the threads it has just started.
import './shared-memory.js';

const answers = { isolated: self.crossOriginIsolated, sharedArrayBuffer: self.sharedMemoryWas };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
/** Whether the message reached the nested worker while this one was blocked. */
const block = (cell, ms = 1500) => Atomics.wait(cell, 0, 0, ms) !== 'timed-out';

async function run() {
  const nested = new Worker('/nested-child.js', { type: 'module' });
  await new Promise((done) => { nested.onmessage = done; });
  const post = (message = {}) => {
    const cell = new Int32Array(new SharedArrayBuffer(8));
    nested.postMessage({ cell, ...message });
    return cell;
  };
  answers.deliveredWhileParentBlocks = [];
  for (let i = 0; i < 3; i++) {
    answers.deliveredWhileParentBlocks.push(block(post()));
    await wait(100);
  }
  const late = post();
  await wait(100);
  answers.deliveredWhenParentYieldsFirst = block(late);

  // A nested worker that already runs and waits needs no message to be woken.
  const cell = post({ stay: true });
  await wait(100);
  Atomics.store(cell, 1, 1);
  Atomics.notify(cell, 1);
  answers.wokenByAtomicsWhileParentBlocks = block(cell);
}

run().catch((error) => { answers.error = String(error); }).then(() => self.postMessage(answers));
