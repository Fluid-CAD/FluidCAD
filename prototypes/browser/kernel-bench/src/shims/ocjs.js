// "ocjs-fluidcad" for the bench: loads whichever kernel the boot message names,
// verbatim from its own directory (pthread workers respawn the glue by URL),
// and times the wasm steps. With a retained WebAssembly.Module it instantiates
// that instead of fetching and compiling.
export const kernel = { url: null, module: null, instance: null, timings: {} };

export default async function initOpenCascade(options) {
  const start = performance.now();
  const glue = await import(/* @vite-ignore */ kernel.url + 'index.js');
  kernel.timings.glue = performance.now() - start;
  const extra = {};
  if (kernel.module) {
    extra.instantiateWasm = (imports, done) => {
      const from = performance.now();
      WebAssembly.instantiate(kernel.module, imports).then((instance) => {
        kernel.timings.instantiate = performance.now() - from;
        done(instance, kernel.module);
      });
      return {};
    };
  }
  const from = performance.now();
  kernel.instance = await glue.default({ ...options, ...extra });
  kernel.timings.runtime = performance.now() - from;
  return kernel.instance;
}
