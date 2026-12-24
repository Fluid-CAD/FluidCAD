# Hosting the browser version

How https://web.fluidcad.io is served, and how to release to it. Publishing a
GitHub release does it by itself; from your machine every upload needs
`--upload` and your own Cloudflare login.

## What is where

| At Cloudflare | Holds | Changes |
| --- | --- | --- |
| Pages project `fluidcad-web` | the start page, `versions.json`, the service worker, and the code that answers for everything else (`site-worker.ts`) | with every release |
| R2 bucket `fluidcad-web-versions` | every version ever released | a release adds to it, and changes nothing that is there |

In the bucket:

- `files/<sha256>`: a file, named by its content, and its Brotli form beside it.
- `releases/v0.4.0.json`: what version 0.4.0 consists of, and its headers.
  Without it the version does not exist, so it is written last.
- `releases.json`: which versions were released, for the next build to name them.

The headers come from one place, `web/site-headers.ts`. The build writes them
into each version, and a version keeps those it was released with.

## Once, before the first release

You need a Cloudflare account that has the zone `fluidcad.io`, with R2 switched
on (dashboard > R2; it asks for a means of payment, also for the free amount).

```sh
npm ci
cd web/hosting
npm ci
export WRANGLER_SEND_METRICS=false
npx wrangler login
npx wrangler whoami
npx wrangler r2 bucket create fluidcad-web-versions --update-config=false
npx wrangler pages project create fluidcad-web --production-branch=main
```

With more than one account in `whoami`, also `export CLOUDFLARE_ACCOUNT_ID=<the one with the zone>`.

- The bucket stays private: no custom domain, no `r2.dev` address, no lifecycle
  rule that deletes. It is put near where you are when you create it, and
  [that cannot be changed later](https://developers.cloudflare.com/r2/reference/data-location/).
- If the project shows Settings > Runtime > "Fail open / closed", choose
  **closed**: over the free amount of requests, versions then give an error.
  The dashboard did not show it in December 2026. With "open" the versions are
  not there either, because Pages itself has none of their files.
- Do not connect the project to Git, and do not switch on Web Analytics for it.

Then make the first release (below), check it at its `pages.dev` address, and
only then give it its own address: project > Custom domains > Set up a domain >
`web.fluidcad.io`. Do it there and not by a DNS record of your own:
[a record alone gives an error 522](https://developers.cloudflare.com/pages/configuration/custom-domains/).

### Settings of the zone

What Cloudflare adds to a site by itself breaks the promises of this one: no
request to anybody but those the privacy page names, no counting but the app's
own (`web/usage`), files exactly as they were built.
`npm run check:web` finds the headers and changed files; look at the settings
all the same.

Make one **Configuration Rule** (Rules > Configuration Rules) for
`Hostname equals web.fluidcad.io`. It leaves the other sites of the zone alone:

- Automatic HTTPS Rewrites, Email Obfuscation, Rocket Loader, Fonts, Polish: off
- Disable Real User Monitoring (RUM), Disable Zaraz, Disable Google tag gateway: on
- Markdown for Agents, I'm Under Attack: off

These have no such rule and are for **the whole zone**, so for the website, the
viewer and the hub as well. Decide them with those in mind:

| Setting | Wanted | Why |
| --- | --- | --- |
| [Network Error Logging](https://developers.cloudflare.com/network-error-logging/) | off | has browsers report to Cloudflare. Pages does so whatever this says, which the `NEL` of `web/site-headers.ts` stops |
| [Speed Brain](https://developers.cloudflare.com/speed/optimization/content/speed-brain/) | off | adds a header, and loads pages nobody opened |
| [Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/) | off | puts a script into pages and sets the cookie `__cf_bm`; no rule can except one site |
| [AI Labyrinth](https://developers.cloudflare.com/bots/additional-configurations/ai-labyrinth/) | off | puts links into pages |

And one **Cache Rule** for the same hostname: *Bypass cache*. Otherwise the zone's
[Browser Cache TTL](https://developers.cloudflare.com/cache/how-to/edge-browser-cache-ttl/set-browser-ttl/),
four hours unless somebody changed it, takes the place of our `no-cache`, and
a release is seen hours late. If the check below still finds a `max-age=14400`,
set Caching > Configuration > Browser Cache TTL to *Respect Existing Headers*;
that is for the whole zone. Have no other cache, transform or redirect rule
match this hostname, and no Access policy in front of it.

## Releasing

The hub has to let this site read it first (`BROWSER_APP_ORIGINS`), or the
package dialog says it cannot reach the hub.

**Publishing a GitHub release**, a pre-release too, releases its version here
(`.github/workflows/publish-web.yml`) and then checks the site. A draft does
nothing. If it fails, Re-run jobs. It needs two secrets of the repository:
`CLOUDFLARE_WEB_API_TOKEN`, an API token of this account with *Cloudflare
Pages: Edit* and *Workers R2 Storage: Edit*, and `CLOUDFLARE_ACCOUNT_ID`.

The same workflow by hand, on the tag (Actions > Publish Web > Run workflow),
is a dry run unless "upload" is ticked.

From your machine:

1. Check out the tag, with nothing changed: `git switch --detach v0.4.0`, then
   `npm ci`, and `npm ci` in `web/hosting`.
2. `npm run publish:web`. It builds the site, uploads nothing and needs no
   login. It says what a release would do, and whether it would refuse.
3. `npm run publish:web -- --local`, then `npm run serve:hosting`: the same
   release to a copy of the host on this machine, at http://localhost:3400/.
4. `npm run publish:web -- --upload`.
5. `npm run check:web`: asks https://web.fluidcad.io for every file and header.

Step 4 goes in this order: the version's files, its record, the start page at
an address of its own (branch `next`), a check of every file and header there,
`releases.json`, and last the start page of the site. Until that last step
nobody sees anything new. Cut off anywhere, the site is as it was: run it again.

**A released version is for good.** The script refuses to put another build of
it in its place, and refuses to release from a commit that is not the
version's tag. `--untagged` lifts the second, never the first.

## Going back

No version is taken away: projects made with it need it. Only the start page
goes back, and new projects then start with the version before.

- **Fast**: dashboard > Workers & Pages > `fluidcad-web` > Deployments > the
  deployment of before (branch `main`) > ⋯ > Rollback to this deployment.
  Wrangler has no command for it. Cloudflare keeps the latest hundred
  deployments, and older ones for 30 days.
- **Any time**: from the tag to go back to, naming the versions it may offer:

  ```sh
  git switch --detach v0.3.1
  npm ci && npm ci --prefix web/hosting
  npm run publish:web -- --start-page --versions=0.3.1 --upload
  ```

  Projects of a version that is not named still open: its folder is there.

Going forward again is `npm run publish:web -- --start-page --upload` from the
newer tag.

## Taking the service worker away

If the service worker itself is broken, from the newest tag:

```sh
npm run publish:web -- --start-page --no-service-worker --upload
```

A script that removes the service worker and its copies takes its place. A
browser gets it the next time it opens the site. Projects are not touched.
Leave it so until a release without the flag. Never delete `service-worker.js`
instead: browsers go on with the one they have. And never send
`Clear-Site-Data`: it would delete the projects people have in their browser.

## After the first release

`npm run check:web` does all but the last of these. By hand (put the version in):

```sh
site=https://web.fluidcad.io; v=v0.4.0

# Start page: 200, no-cache, same-origin, require-corp. A nel of max_age 0. No report-to, speculation-rules, set-cookie.
curl -sI $site/

# Names the version.
curl -s $site/versions.json

# A frame: 200 and no redirect, with a policy that begins with "sandbox".
curl -sI $site/$v/frames/page.html

# Other spellings: 404, or 200 with that same policy.
curl -sI --path-as-is $site/$v/frames/%70age.html
curl -sI --path-as-is $site/$v//frames/page.html

# The kernel: application/wasm, br, immutable, some 5 MB, of 24
kernel=$(curl -s $site/$v/files.json | grep -o 'engine/kernel-[^"]*\.wasm')
curl -s -o /dev/null -D - -H 'Accept-Encoding: br' -w '%{size_download} bytes\n' $site/$v/$kernel

# Nothing there: 404, no-store, and not the start page.
curl -si $site/$v/nothing.js

# The hub lets the site read: access-control-allow-origin: https://web.fluidcad.io
curl -si 'https://hub.fluidcad.io/api/v1/search?limit=1' -H "Origin: $site" | grep -i access-control
```

In a browser: open the site, make a project, draw something, look for a
package, open a workspace, then switch the network off and reload. The
developer tools' network tab names no host but this one and the hub.

## What it costs

A first visit has about 13 MB come (56 MB of files, in Brotli) and is some 200
to 350 requests to our code; later visits are a handful. The start page's own
files are free of charge.

| | Free | Beyond |
| --- | --- | --- |
| [Requests to our code](https://developers.cloudflare.com/workers/platform/pricing/) | 100,000 a day for the whole account, so some 300 to 500 first visits a day | $5 a month with 10 million requests in it, then $0.30 a million |
| [R2 storage](https://developers.cloudflare.com/r2/pricing/) | 10 GB; a version adds at most 70 MB | about $0.02 per GB and month |
| [R2 reads](https://developers.cloudflare.com/r2/pricing/) | 10 million a month | $0.36 a million |
| Traffic | all of it | |

Beyond the free requests, versions answer with an error until midnight UTC
unless the account has the paid plan. Prices as read in December 2026.

## If something is stuck

- *The start page names FluidCAD x, which is not on the host*: a build named a
  version that was never released. Use `--versions=` with those that were.
- *is on the host already, and is another build*: raise the version. Only for
  one that no start page ever named, its record may be deleted by hand:
  `npx wrangler r2 object delete fluidcad-web-versions/releases/v0.4.0.json --remote`.
  Running copies of our code may remember it a while longer.
- *is not as it was built*: the check found something at the preview address.
  The site is as it was. The lines below it name each file and header.

## Why Pages

For new sites Cloudflare now
[recommends Workers with static assets](https://developers.cloudflare.com/pages/get-started/direct-upload/).
Pages goes on being supported, is what the viewer and the docs of FluidCAD use,
and has what is needed here. The code is a plain Worker: to move, the same
`site-worker.ts` gets an `[assets]` section in place of `_routes.json`
([guide](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/)).
