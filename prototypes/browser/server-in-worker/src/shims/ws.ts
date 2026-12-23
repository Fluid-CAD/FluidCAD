// `ws` for the worker: a WebSocketServer whose sockets are MessagePorts, so
// `createServerCore` (client registry, scene replay, screenshot round trip,
// mesh ledgers) runs as it is. The page is the one client, or one per port.
type Listener = (...args: any[]) => void;
class Emitter {
  private readonly listeners = new Map<string, Listener[]>();
  on(event: string, listener: Listener): this {
    (this.listeners.get(event) ?? this.listeners.set(event, []).get(event)!).push(listener);
    return this;
  }
  emit(event: string, ...args: any[]): void { (this.listeners.get(event) ?? []).forEach((l) => l(...args)); }
}

export class WebSocket extends Emitter {
  static readonly OPEN = 1;
  readonly OPEN = 1;
  readyState = 1;
  constructor(private readonly port: MessagePort) {
    super();
    port.onmessage = ({ data }) => (data === null ? this.close() : this.emit('message', data));
  }
  send(data: string): void { this.port.postMessage(data); }
  close(): void {
    if (this.readyState === 1) {
      this.readyState = 3;
      this.emit('close');
    }
  }
}
/** Every server made here, for the worker to hand its pages' ports to. */
export const sockets: WebSocketServer[] = [];

export class WebSocketServer extends Emitter {
  constructor(_options?: unknown) {
    super();
    sockets.push(this);
  }
  /** The worker's stand-in for an upgrade request. */
  connect(port: MessagePort): void { this.emit('connection', new WebSocket(port)); }
}
