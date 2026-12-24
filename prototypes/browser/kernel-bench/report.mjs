// Tabulates dist/results/<label> as Markdown.   node report.mjs [label]
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'dist/results', process.argv[2] ?? 'sanity');
const engines = ['node', 'chromium', 'firefox', 'webkit', 'webkitgtk', 'firefox-playwright'];
const read = (engine, phase) => {
  const file = join(dir, `${engine}.${phase}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
};
const sorted = (values) => [...values].sort((a, b) => a - b);
const median = (values) => { const s = sorted(values); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const ms = (value) => (value === undefined ? '' : value < 100 ? value.toFixed(1) : String(Math.round(value)));
const row = (cells) => `| ${cells.join(' | ')} |`;
const table = (head, rows) => (rows.length ? [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n') : '(no data)');
const good = (record, name) => (record?.variants[name] && !record.variants[name].error ? record.variants[name] : null);

console.log('## Rebuild time (ms): median after the warm-up renders [min-max, n]\n');
const rows = [];
const ratios = {};
for (const engine of engines) {
  const record = read(engine, 'render');
  if (!record) {
    continue;
  }
  const names = [...new Set(Object.values(record.variants).flatMap((v) => Object.keys(v.models ?? {})))];
  for (const model of names) {
    const cell = (variant) => {
      const { runs, stalled } = good(record, variant)?.models[model] ?? {};
      if (stalled) {
        return { text: `stalled after ${runs.length} renders`, first: runs[0], stalled };
      }
      if (!runs) {
        return null;
      }
      const steady = runs.length > 4 ? runs.slice(2) : runs.slice(1);
      return { first: runs[0], second: runs[1], steady: median(steady), text: `${ms(median(steady))} [${ms(sorted(steady)[0])}-${ms(sorted(steady).at(-1))}, ${steady.length}]` };
    };
    const [mt, mt4, mt1, st] = ['mt', 'mt4', 'mt1', 'st'].map(cell);
    const against = (a, b) => (a?.steady && b?.steady ? a.steady / b.steady : undefined);
    const ratio = against(st, mt);
    const mt1Ratio = against(mt1, mt);
    if (ratio) {
      (ratios[engine] ??= []).push(ratio);
    }
    const shape = (variant) => JSON.stringify({ ...good(record, variant)?.models[model]?.geometry, volume: undefined });
    const volume = (variant) => good(record, variant)?.models[model]?.geometry.volume;
    const complete = ['mt', 'mt4', 'mt1', 'st'].filter((variant) => good(record, variant)?.models[model]?.geometry);
    const same = complete.every((variant) => shape(variant) === shape(complete[0]) && Math.abs(volume(variant) / volume(complete[0]) - 1) < 1e-9) ? 'same' : 'DIFFERS';
    rows.push([engine, model, mt?.text ?? '', mt4?.text ?? '', mt1?.text ?? '', st?.text ?? '', ratio?.toFixed(2) ?? '', mt1Ratio?.toFixed(2) ?? '', against(st, mt1)?.toFixed(2) ?? '',
      [mt, mt1, st].map((v) => (v?.first ? ms(v.first) : '-')).join(' / '), complete.length > 1 ? `${same} (${complete.join(', ')})` : '']);
  }
}
console.log(table(['engine', 'model', 'mt, 8 threads', 'mt, 4 threads', 'mt, 1 thread', 'st', 'st / mt', 'mt1 / mt', 'st / mt1', 'first: mt / mt1 / st', 'geometry'], rows));
for (const [engine, values] of Object.entries(ratios)) {
  console.log(`\n${engine}: geometric mean ${Math.exp(values.reduce((sum, v) => sum + Math.log(v), 0) / values.length).toFixed(2)}, worst ${Math.max(...values).toFixed(2)}`);
}

console.log('\n## Start (ms): new Worker to engine ready\n');
console.log(table(['engine', 'variant', 'cold', 'warm reload', 'restart from scratch', 'restart, pool closed first', 'restart, retained module', 'terminate()', 'compile once'], engines.flatMap((engine) => {
  const record = read(engine, 'start');
  return ['mt', 'mt4', 'mt1', 'st'].filter((name) => good(record, name)).map((name) => {
    const v = record.variants[name];
    const all = (boots, key = 'totalMs') => `${ms(median(boots.map((b) => b[key])))} [${ms(Math.min(...boots.map((b) => b[key])))}-${ms(Math.max(...boots.map((b) => b[key])))}]`;
    return [engine, name, ms(v.cold.totalMs), ms(v.warm.totalMs), all(v.scratch), v.closed?.length ? all(v.closed) : '', all(v.retained), ms(median([...v.scratch, ...v.retained].map((b) => b.terminateMs))), ms(v.retained[0].compileMs)];
  });
})));

console.log('\n## Memory (MB, proportional set size of the engine\'s processes; worker threads in brackets)\n');
console.log(table(['engine', 'variant', 'before', 'booted', 'after drilled-block', 'restart: peak MB, old threads gone after', 'the same, pool closed first', 'after 5 more restarts', '5 s after terminate', 'wasm heap'], engines.flatMap((engine) => {
  const record = read(engine, 'memory');
  const cell = ({ mb, threads }) => `${mb === null ? 'unreadable' : Math.round(mb)} (${threads})`;
  const swap = (v) => (v ? `${Math.round(v.peakMB)}, ${(v.oldThreadsMs / 1000).toFixed(1)} s` : '');
  return ['mt', 'mt4', 'mt1', 'st'].filter((name) => good(record, name)).map((name) => {
    const v = record.variants[name];
    return [engine, name, cell(v.before), cell(v.booted), cell(v.used), swap(v.replaced), swap(v.replacedClosed), cell(v.restarted), cell(v.stopped), Math.round(v.heapMB)];
  });
})));

console.log('\n## STEP import\n');
console.log(table(['engine', 'variant', 'file', 'import ms', 'load and mesh ms', 'heap after import MB', 'peak heap MB', 'process MB', 'solids', 'faces', 'triangles'], engines.flatMap((engine) => {
  const record = read(engine, 'step');
  return ['mt', 'mt4', 'mt1', 'st'].filter((name) => good(record, name)).flatMap((name) => Object.entries(record.variants[name].files).map(([file, v]) => [
    engine, name, file, ms(v.importMs), ms(v.loadMs), Math.round(v.importHeapMB), Math.round(v.peakHeapMB), v.processMB === null ? '' : Math.round(v.processMB), v.contents.solids, v.geometry.faces, v.geometry.triangles,
  ]));
})));

for (const engine of engines) {
  for (const phase of ['start', 'render', 'memory', 'step']) {
    const record = read(engine, phase);
    for (const [name, v] of Object.entries(record?.variants ?? {})) {
      if (v.error || (v.load ?? 0) > 2) {
        console.log(`\nnote: ${engine} ${phase} ${name}: ${v.error ?? `load average ${v.load} when it started`}`);
      }
    }
  }
}
console.log('\n' + engines.map((engine) => {
  const record = ['render', 'start', 'memory', 'step'].map((phase) => read(engine, phase)).find(Boolean);
  return record ? `${engine} ${record.version}${record.patched ? ' (SharedArrayBuffer patched in)' : ''}` : null;
}).filter(Boolean).join(', '));
