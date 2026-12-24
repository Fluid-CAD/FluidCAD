import { fork, type ChildProcess } from 'child_process';
import fs from 'fs';
import http from 'http';
import net, { type AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { WebSocket } from 'ws';

const REPO = path.resolve(import.meta.dirname, '../../..');
const ENTRY = path.join(REPO, 'server/src/index.ts');

const INIT = `import { init } from 'fluidcad'\n\nexport default await init()\n`;

/** How long a message, an answer or an exit is waited for before the test fails with what did come. */
const PATIENCE_MS = 20_000;

/** The messages one end received, in order, and those still to come. */
export class Inbox {
  readonly messages: any[] = [];
  private readonly waiting = new Set<() => void>();

  push(message: any): void {
    this.messages.push(message);
    for (const check of [...this.waiting]) {
      check();
    }
  }

  /** The first message `matches` takes, from the `from`th on, waited for when it has not come. */
  until(matches: (message: any) => boolean, from = 0): Promise<any> {
    return new Promise((resolve, reject) => {
      const check = () => {
        const found = this.messages.slice(from).find(matches);
        if (found) {
          this.waiting.delete(check);
          clearTimeout(timer);
          resolve(found);
        }
      };
      const timer = setTimeout(() => {
        this.waiting.delete(check);
        reject(new Error(`Waited in vain for ${matches}. There came: ${this.told(from).join(', ')}`));
      }, PATIENCE_MS);
      this.waiting.add(check);
      check();
    });
  }

  /** {@link until}, and the message is then as if it had never come. */
  async take(matches: (message: any) => boolean): Promise<void> {
    this.messages.splice(this.messages.indexOf(await this.until(matches)), 1);
  }

  /** The messages from the `from`th on, a few words each: which, about what, and how it went. */
  told(from = 0): string[] {
    return this.messages.slice(from).map(Inbox.describe);
  }

  private static describe(message: any): string {
    const file = message.absPath === undefined ? '' : ` ${path.basename(message.absPath)}`;
    switch (message.type) {
      case 'render-version':
        return `render ${message.version} ${message.state}${file}`;
      case 'scene-rendered':
        return `scene${file}: ${message.compileError ? 'compile error, ' : ''}${message.result.length} rows`;
      default:
        return `${message.type}${file}`;
    }
  }
}

/** A page connected to the server, and what it was sent. */
export class Page extends Inbox {
  private constructor(private readonly socket: WebSocket) {
    super();
    socket.on('message', (data) => this.push(JSON.parse(String(data))));
  }

  static async open(port: number): Promise<Page> {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
    const page = new Page(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    return page;
  }

  send(message: object): void {
    this.socket.send(JSON.stringify(message));
  }

  async close(): Promise<void> {
    const closed = new Promise<void>((resolve) => this.socket.once('close', () => resolve()));
    this.socket.close();
    await closed;
  }
}

/**
 * Holds a model's evaluation where the test wants it: {@link hold} is a
 * statement that waits in the model until {@link release} is called.
 */
export class Gate {
  private readonly held = new Map<string, http.ServerResponse>();
  private readonly released = new Set<string>();
  private readonly arrivals = new Inbox();
  private readonly server = http.createServer((req, res) => {
    const name = req.url!.slice(1);
    if (this.released.has(name)) {
      res.end();
    } else {
      this.held.set(name, res);
    }
    this.arrivals.push({ type: name });
  });

  async open(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return this;
  }

  hold(name: string): string {
    return `await fetch('http://127.0.0.1:${(this.server.address() as AddressInfo).port}/${name}');\n`;
  }

  /** Resolves once a model waits, or waited, at `name`. */
  async reached(name: string): Promise<void> {
    await this.arrivals.until(({ type }) => type === name);
  }

  /** The holds evaluations came to, in order. */
  get evaluated(): string[] {
    return this.arrivals.messages.map(({ type }) => type);
  }

  release(name: string): void {
    this.released.add(name);
    this.held.get(name)?.end();
  }

  close(): void {
    this.server.close();
    this.server.closeAllConnections();
  }
}

export interface RunningServerOptions {
  /** The project's files, by relative path; `init.js` is written unless it is given, and left out when null. */
  files?: Record<string, string | Uint8Array | null>;
  /** Files of the user's home, by relative path. */
  home?: Record<string, Uint8Array>;
  env?: Record<string, string>;
}

/**
 * The server program as its hosts run it: `server/src/index.ts` in a process
 * of its own, over a project, a home and a FluidCAD folder made for it. What
 * it sends its host over IPC is in {@link host}.
 */
export class RunningServer {
  private static readonly running = new Set<RunningServer>();

  readonly host = new Inbox();
  readonly project: string;
  readonly home: string;
  output = '';

  private constructor(private readonly root: string, readonly port: number, private readonly child: ChildProcess) {
    this.project = path.join(root, 'project');
    this.home = path.join(root, 'home');
    child.on('message', (message) => this.host.push(message));
    child.stdout!.on('data', (data) => { this.output += data; });
    child.stderr!.on('data', (data) => { this.output += data; });
  }

  /** Starts one and resolves once it is ready, or its engine could not start. */
  static async start(options: RunningServerOptions = {}): Promise<RunningServer> {
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-server-'));
    const [project, home] = [path.join(root, 'project'), path.join(root, 'home')];
    fs.mkdirSync(home);
    for (const [file, content] of Object.entries({ 'init.js': INIT, ...options.files })) {
      if (content !== null) {
        fs.mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
        fs.writeFileSync(path.join(project, file), content);
      }
    }
    for (const [file, content] of Object.entries(options.home ?? {})) {
      fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
      fs.writeFileSync(path.join(home, file), content);
    }
    const port = await RunningServer.freePort();
    const child = fork(ENTRY, [], {
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        APPDATA: home,
        XDG_CONFIG_HOME: path.join(home, 'config'),
        FLUIDCAD_HOME: path.join(home, '.fluidcad'),
        // No test asks the hub for anything; one that came to would get no answer.
        FLUIDCAD_HUB_URL: 'http://127.0.0.1:9',
        FLUIDCAD_SERVER_PORT: String(port),
        FLUIDCAD_PROJECT_PATH: project,
        ...options.env,
      },
      execArgv: ['--enable-source-maps', '--experimental-transform-types', '--no-warnings'],
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    const server = new RunningServer(root, port, child);
    RunningServer.running.add(server);
    await server.host.until(({ type }) => type === 'init-complete').catch((err) => {
      throw new Error(`${err.message}\n${server.output}`);
    });
    return server;
  }

  /** Stops every server still running, and removes what was made for all of them. */
  static async stopAll(): Promise<void> {
    for (const server of [...RunningServer.running]) {
      if (server.child.exitCode === null && server.child.signalCode === null) {
        await server.end(() => server.child.kill('SIGKILL'));
      }
      fs.rmSync(server.root, { recursive: true, force: true });
      RunningServer.running.delete(server);
    }
  }

  get pid(): number {
    return this.child.pid!;
  }

  file(name: string): string {
    return path.join(this.project, name);
  }

  write(name: string, content: string): string {
    fs.writeFileSync(this.file(name), content);
    return this.file(name);
  }

  /** A message from the editor host. */
  send(message: object): void {
    this.child.send(message);
  }

  connect(): Promise<Page> {
    return Page.open(this.port);
  }

  async get(route: string): Promise<any> {
    return (await fetch(`http://127.0.0.1:${this.port}/api${route}`)).json();
  }

  async post(route: string, body: object = {}): Promise<any> {
    const res = await fetch(`http://127.0.0.1:${this.port}/api${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.json();
  }

  /**
   * Waits until everything the server sent before now has come to the host
   * and to `pages`: it is asked for something that goes after that.
   */
  async settled(...pages: Page[]): Promise<void> {
    const marker = `marker-${Math.random()}`;
    this.send({ type: 'highlight-shape', shapeId: marker });
    await Promise.all(pages.map((page) => page.take(({ shapeId }) => shapeId === marker)));
    // Refused at once: no drawing is on this plane.
    this.send({ type: 'export-scene', shapeIds: [], options: { format: 'dxf', plane: marker } });
    await this.host.take(({ type, error }) => type === 'export-complete' && error?.startsWith('DXF'));
  }

  /** Runs `cause` and resolves with how the process ended. */
  async end(cause: () => void): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
    const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The server did not end.')), PATIENCE_MS);
      this.child.once('exit', (code, signal) => {
        clearTimeout(timer);
        resolve({ code, signal });
      });
    });
    cause();
    return ended;
  }

  kill(signal: NodeJS.Signals): void {
    this.child.kill(signal);
  }

  /** What the host's end does to the server: its channel closes. */
  disconnect(): void {
    this.child.disconnect();
  }

  /** A port nobody listens on: the server is told one, and says that one. */
  private static freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const probe = net.createServer();
      probe.on('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const { port } = probe.address() as AddressInfo;
        probe.close(() => resolve(port));
      });
    });
  }
}
