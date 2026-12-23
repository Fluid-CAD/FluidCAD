import { appendFileSync, mkdirSync } from 'node:fs';
import { DIST } from './paths.mjs';
import { serveSite } from './server.mjs';

/** Serves the page with buttons until interrupted. Answers go to the terminal and to `dist/results/manual.jsonl`. */
export async function manual() {
  mkdirSync(`${DIST}/results`, { recursive: true });
  const server = await serveSite({
    port: 8123,
    onReport(_name, value) {
      const line = JSON.stringify({ at: new Date().toISOString(), ...value });
      console.log(line);
      appendFileSync(`${DIST}/results/manual.jsonl`, `${line}\n`);
    },
  });
  console.log(`Open ${server.origin}/?manual   (Ctrl+C stops)`);
  await new Promise(() => {});
}
