// The site's code at Cloudflare, `_worker.js` beside the start page: it is
// asked for whatever `_routes.json` does not name as a file of the start
// page. `SiteStage` puts the two there.

import { HeaderRules } from '../header-rules.ts';
import { SiteAnswers, type VersionsBucket } from './site-answers.ts';

/** The rules of `SiteHeaders.SITE` as text: put here when this is bundled. */
declare const SITE_RULES: string;

const site = new SiteAnswers(HeaderRules.parse(SITE_RULES));

export default {
  fetch: (request: Request, env: { VERSIONS: VersionsBucket }): Promise<Response> => site.answer(request, env.VERSIONS),
};
