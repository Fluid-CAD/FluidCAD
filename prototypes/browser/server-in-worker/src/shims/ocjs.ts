// The Emscripten glue is loaded by URL, never bundled: its threads start from it.
let instance: Promise<any> | null = null;
export default function initOpenCascade(options: unknown): Promise<any> {
  instance ??= import(/* @vite-ignore */ new URL('/ocjs/index.js', self.location.href).href).then((mod) => mod.default(options));
  return instance;
}
