import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

const EVERY_TEST = [
  "lib/**/*.test.ts",
  "server/tests/**/*.test.ts",
  "mcp/tests/**/*.test.ts",
  "agent/tests/**/*.test.ts",
  "ui/tests/**/*.test.ts",
  "scripts/tests/**/*.test.ts",
  "shell/tests/**/*.test.ts",
  "launcher/tests/**/*.test.ts",
  "bin/tests/**/*.test.ts",
];

/**
 * The tests that send requests to the server's routers: the ones that import
 * `server/tests/fixtures/express.ts`, themselves or through another fixture.
 */
function routeTests(): string[] {
  const root = import.meta.dirname;
  const reads = (file: string, fixtures: string[]) => {
    const text = readFileSync(path.join(root, file), "utf8");
    return fixtures.some((name) => text.includes(`/${name}';`));
  };
  const fixtures = globSync("server/tests/fixtures/*.ts", { cwd: root });
  const serving = ["express.ts", ...fixtures.filter((file) => reads(file, ["express.ts"])).map((file) => path.basename(file))];
  return globSync("{server,mcp}/tests/**/*.test.ts", { cwd: root })
    .filter((file) => reads(file, serving.map((name) => `fixtures/${name}`)))
    .map((file) => file.replaceAll(path.sep, "/"));
}

export default defineConfig({
  test: {
    server: {
      deps: {
        // When ocjs-fluidcad is npm-linked it resolves outside node_modules,
        // so vite would transform the emscripten loader — rewriting its
        // `new URL(..., import.meta.url)` wasm lookup into an http URL under
        // the jsdom environment. Keep it external either way; matching runs
        // on the RESOLVED path, so name the link target too.
        external: [/ocjs-fluidcad/, /ocjsv8[\\/]opencascade\.js/],
      },
    },
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
    isolate: false,
    setupFiles: ["lib/tests/global-setup.ts", "ui/tests/dom-reset.ts"],
    projects: [
      { extends: true, test: { name: "tests", include: EVERY_TEST } },
      // The route tests again, with no Express: `dispatch` answers them, as
      // it must where no server listens.
      { extends: true, test: { name: "routes-dispatched", include: routeTests(), env: { ROUTE_TRANSPORT: "dispatch" } } },
    ],
  },
});
