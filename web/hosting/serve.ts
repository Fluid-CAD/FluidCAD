// The site as Cloudflare would serve it, after `npm run publish:web -- --local`:
//
//   npm run serve:hosting                   http://localhost:3400/
//   npm run serve:hosting -- --port=8080

import path from 'path';
import { parseArgs } from 'util';
import { LocalHost } from './local-host.ts';
import { SiteStage } from './site-stage.ts';

const { values } = parseArgs({ options: { port: { type: 'string', default: '3400' } } });
const host = new LocalHost(path.join(SiteStage.OUTPUT, 'local'));
console.log(`FluidCAD for the browser at ${await host.serve('live', Number(values.port))}`);
['SIGINT', 'SIGTERM'].forEach((signal) => process.once(signal, () => void host.close().then(() => process.exit())));
