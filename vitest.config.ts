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
  "web/start/tests/**/*.test.ts",
  "web/page/tests/**/*.test.ts",
  "web/tests/**/*.test.ts",
];

/** The server's and the MCP's tests that import `server/tests/fixtures/<fixture>`, themselves or through another fixture. */
function testsUsing(fixture: string): string[] {
  const root = import.meta.dirname;
  const reads = (file: string, fixtures: string[]) => {
    const text = readFileSync(path.join(root, file), "utf8");
    return fixtures.some((name) => text.includes(`/${name}';`));
  };
  const fixtures = globSync("server/tests/fixtures/*.ts", { cwd: root });
  const using = [fixture, ...fixtures.filter((file) => reads(file, [fixture])).map((file) => path.basename(file))];
  return globSync("{server,mcp}/tests/**/*.test.ts", { cwd: root })
    .filter((file) => reads(file, using.map((name) => `fixtures/${name}`)))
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
      { extends: true, test: { name: "routes-dispatched", include: testsUsing("express.ts"), env: { ROUTE_TRANSPORT: "dispatch" } } },
      // The tests of a server over a project again, with no Vite: the
      // browser's scene host evaluates the models.
      { extends: true, test: { name: "browser-host", include: testsUsing("project-host.ts"), env: { SCENE_HOST: "browser" } } },
      // The file routes again, with no disk: the project is in memory, and a
      // browser's store writes it to a folder's handle.
      { extends: true, test: { name: "stored-project", include: testsUsing("project-disk.ts"), env: { PROJECT_FILES: "store" } } },
    ],
  },
});
