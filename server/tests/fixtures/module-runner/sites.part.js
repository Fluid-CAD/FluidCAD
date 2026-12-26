import { at } from './probe.js'; at('line 1');
import {
  Probe,
  tag,
  alias,
} from './probe.js';
import * as probe from './probe.js'; at('after an import'); at('twice on a line');

at('plain');
  at('indented');
	at('tab');
at(
  'multi-line call',
  1,
);
const kept = at('const');
export const exported = at('exported const');
at('chain').at('chained').at('chained twice');
at('broken chain')
  .at('link one')
  .at('link two', at('argument of a link'));
at('outer', at('inner'), [at('in an array')], { at: at('in an object') });
probe.at('namespace'); alias.at('member'); alias['at']('computed member'); probe . at ( 'spaced' );
new Probe('constructor'); new probe.Probe('namespace constructor');
tag`tagged`;
at?.('optional call'); alias?.at('optional member'); alias.at?.('optional member call');
const text = `${at('in a template')} and ${at('later in a template')}`;
/* 𝒳 é 漢 */ at('after wide characters'); at('after them again');
(at)('parenthesised'); (0, at)('sequence');
if (at('condition')) at('branch'); else at('never');
for (const n of [1]) { at('loop'); }
const arrow = () => at('arrow');
arrow();
function declared() {
  return at('function');
}
declared();
[1].map(() => at('callback'));
[1].map(function named() {
  at('named callback');
});
class Built {
  field = at('field');
  static made = at('static field');
  static { at('static block'); }
  get value() { return at('getter'); }
  method() {
    at('method');
  }
}
const built = new Built(); built.value; built.method();
await null; at('after await');
await (async () => { await null; at('in an async function'); })();
const awaited = await at('awaited'); await at('awaited twice', at('awaited argument'));
for await (const n of [1]) at('for await');
await Promise.resolve().then(() => at('then'));
at('object').rest.push(at('pushed'));
export default at('default');
at('no semicolon before')
at('last')
