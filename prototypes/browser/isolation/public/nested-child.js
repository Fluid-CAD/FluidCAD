self.onmessage = ({ data }) => {
  if (data.stay) {
    Atomics.wait(data.cell, 1, 0, 5000);
  }
  Atomics.store(data.cell, 0, 1);
  Atomics.notify(data.cell, 0);
};
self.postMessage('ready');
