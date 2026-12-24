// Asks the site for every file of it and compares with `web/dist`, headers
// and all; for after a release, from where it was made:
//
//   npm run check:web                               https://web.fluidcad.io/
//   npm run check:web -- --url=http://localhost:3400/

import { parseArgs } from 'util';
import { WebBuild } from '../build.ts';
import { EngineBuild } from '../engine-build.ts';
import { CloudflareHost } from './host.ts';
import { SiteCheck } from './site-check.ts';

const { values } = parseArgs({ options: { url: { type: 'string', default: CloudflareHost.SITE } } });
const check = new SiteCheck(new URL('/', values.url).href, WebBuild.OUTPUT);
const problems = await check.run([EngineBuild.version]);
problems.forEach((problem) => console.log(problem));
console.log(problems.length > 0 ? `${problems.length} problems.` : `All as it was built: ${(check.total / 1e6).toFixed(1)} MB came for all files of the site.`);
process.exitCode = problems.length > 0 ? 1 : 0;
