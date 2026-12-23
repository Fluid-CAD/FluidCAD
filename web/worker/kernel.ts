// In place of `ocjs-fluidcad`. The kernel is served as its package ships it,
// never bundled: its threads are workers started from that same file.
import type { OpenCascadeInstance } from 'ocjs-fluidcad';
import { Site } from './site.ts';

type KernelOptions = Record<string, unknown> & { pthreadPoolSize?: number };

export class Kernel {
  /** Told how much of the kernel has come, of how much. */
  static onProgress: (loaded: number, total: number) => void = () => {};
  private static loading: Promise<OpenCascadeInstance> | null = null;

  /** Why the kernel cannot run here, or null when it can. Without shared memory it would start and then wait forever for its threads. */
  static problem(): string | null {
    if (globalThis.crossOriginIsolated && typeof SharedArrayBuffer === 'function') {
      return null;
    }
    return 'The modeling kernel needs memory its threads share, and this page has none. '
      + 'Its server must send "Cross-Origin-Opener-Policy: same-origin" and "Cross-Origin-Embedder-Policy: require-corp".';
  }

  static load(options: KernelOptions = {}): Promise<OpenCascadeInstance> {
    Kernel.loading ??= Kernel.start(options);
    return Kernel.loading;
  }

  /** Ends the kernel's threads, for a worker about to end: some browsers keep the threads of one that ends with them running. */
  static async close(): Promise<void> {
    const kernel = await Kernel.loading?.catch((): null => null);
    if (kernel) {
      const pool = kernel.OSD_ThreadPool.DefaultPool();
      pool.Init(1);
      pool.delete();
    }
  }

  private static async start(options: KernelOptions): Promise<OpenCascadeInstance> {
    const problem = Kernel.problem();
    if (problem !== null) {
      throw new Error(problem);
    }
    const { default: init } = await import(Site.kernel);
    // The kernel's own loader waits forever for one that failed here.
    return new Promise((resolve, reject) => {
      const instantiateWasm = (imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) => {
        Kernel.instantiate(imports).then(({ instance, module }) => receive(instance, module), reject);
      };
      init({ ...options, instantiateWasm }).then(resolve, reject);
    });
  }

  private static async instantiate(imports: WebAssembly.Imports): Promise<WebAssembly.WebAssemblyInstantiatedSource> {
    const response = await fetch(Site.kernelWasm);
    if (!response.ok || !response.body) {
      throw new Error(`The modeling kernel could not be loaded: the server answered ${response.status}.`);
    }
    let loaded = 0;
    const counted = response.body.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform: (chunk, controller) => {
        loaded += chunk.byteLength;
        Kernel.onProgress(loaded, Site.kernelBytes);
        controller.enqueue(chunk);
      },
    }));
    return WebAssembly.instantiateStreaming(new Response(counted, { headers: { 'content-type': 'application/wasm' } }), imports);
  }
}

export default function initOpenCascade(options?: KernelOptions): Promise<OpenCascadeInstance> {
  return Kernel.load(options);
}
