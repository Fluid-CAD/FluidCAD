// Drives one engine worker, in a page or in Node. `make` returns a Worker and
// `listen(worker, handler)` subscribes to its messages.
export class EngineClient {
  constructor(worker, listen) {
    this.worker = worker;
    this.pending = new Map();
    this.next = 1;
    this.loaded = new Promise((resolve, reject) => { this.pending.set(0, { resolve, reject }); });
    listen(worker, ({ id, ok, value, error }) => {
      const waiter = this.pending.get(id);
      this.pending.delete(id);
      if (ok) {
        waiter?.resolve(value);
      } else {
        waiter?.reject(new Error(error));
      }
    }, (error) => {
      for (const waiter of this.pending.values()) {
        waiter.reject(error);
      }
      this.pending.clear();
    });
  }

  call(op, args, transfer) {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, op, args }, transfer);
    });
  }
}
