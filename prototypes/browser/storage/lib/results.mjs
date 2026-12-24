import { mkdirSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { DIST } from './paths.mjs';

export const load = () => loadavg()[0].toFixed(2);

/** Prints a part's results and keeps them in `dist/results`, each with the load it was taken under. */
export function report(part, results) {
  const name = process.env.ENGINES ? `${part}.${process.env.ENGINES.replaceAll(',', '-')}` : part;
  const text = JSON.stringify({ part, at: new Date().toISOString(), load: load(), results }, null, 1);
  mkdirSync(`${DIST}/results`, { recursive: true });
  writeFileSync(`${DIST}/results/${name}.json`, text);
  console.log(text);
}
