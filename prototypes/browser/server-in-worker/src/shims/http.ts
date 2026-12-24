// `http` for the whole-server experiment: createServer keeps the app, listen calls back.
export const served: { app: any } = { app: null };
export function createServer(app: any) {
  served.app = app;
  return { listen: (_port: number, _host: string, done: () => void) => setTimeout(done, 0), on() {}, close() {} };
}
export default { createServer };
