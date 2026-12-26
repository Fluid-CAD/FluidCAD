import { HubConfig } from '../../server/src/hub/hub-config.ts';
import { SitePage } from './site-page.ts';

/** `VIEWER_URL` of `ui/src/ui/share-dialog.ts`. */
const VIEWER_URL = 'https://viewer.fluidcad.io';

/**
 * What becomes of the user's data. Everything it says is so in the code: the
 * site's policy (`site-headers.ts`) lets no page reach another site but the
 * collector of `web/usage`, and the editor the hub. What it says of the server is so with the
 * settings `web/hosting/README.md` asks for.
 */
export class PrivacyPage {
  static readonly NAME = 'privacy';

  static write(site: string): void {
    const hub = SitePage.link(HubConfig.DEFAULT_URL, new URL(HubConfig.DEFAULT_URL).host);
    const viewer = SitePage.link(VIEWER_URL, new URL(VIEWER_URL).host);
    const cloudflare = SitePage.link('https://www.cloudflare.com/privacypolicy/', 'privacy policy');
    const posthog = SitePage.link('https://posthog.com/privacy', 'privacy policy');
    SitePage.write(site, PrivacyPage.NAME, {
      title: 'Privacy',
      up: '../',
      body: `<p>FluidCAD for the browser does its work on your own computer. Your projects are not sent to us, and there is no account. We do count which tools are used, without knowing by whom.</p>
<h2>Your projects</h2>
<p>A project is a folder you picked on your disk, or is kept in your browser’s own storage for this site. Beside it, your browser keeps what you typed and did not save, small pictures of your projects for the start page, your settings, what packages keep for you, and a copy of the app that lets it work without a network. Deleting this site’s data in your browser deletes all of that, projects in the browser too, but not the folders on your disk.</p>
<h2>Anonymous analytics</h2>
<p>To learn what to make better, the app reports which of its own tools and commands are used, in what order, how often they are given up or refused, whether a model builds, how long a visit was, and which browser, system and version of the app it was. Every word of that comes from a fixed list in the app. Your models are never part of it: no code, names, sizes, pictures or messages of your projects, and not what you type or search for.</p>
<p>We cannot tell who you are. Each visit goes by a random number that is not used again. Your browser alone remembers that you were here before, how many visits there were, and what the last one ended with, and says so roughly at the next. There are no cookies, no advertising and no recordings of your screen.</p>
<p>The reports are kept for us by PostHog, in the United States, as its ${posthog} says. As with any site, its server sees the IP address they come from. We have told it not to keep that, or to look up a place for it.</p>
<p>To switch this off, open a project, then Settings, Advanced, “Share anonymous analytics”. It stays off for this browser.</p>
<h2>The server of this site</h2>
<p>It hands out the app’s files, and is run for us by Cloudflare. As with any site, the server sees your IP address, the time, what was asked for and which browser asked. Cloudflare keeps what it needs of that to run and protect its network, as its ${cloudflare} says. It shows us sums, such as how many requests there were, and single requests it took for an attack. We keep no logs of our own. To tell people from programs, Cloudflare may set a cookie of its own, <code>__cf_bm</code>, which ends half an hour after your last request. The address of an open project has a number made up in your browser in it, and nothing of what the project is called or holds.</p>
<h2>Packages</h2>
<p>When you look for a package, read about one, install one, or open the packages in the settings, your browser asks the FluidCAD hub at ${hub} for it. The hub then sees your IP address and your browser, and what you searched for or which package you asked for. When you open a project that uses packages, your browser also asks the hub for newer versions of them, and the hub sees their names. Nothing else of your project goes along.</p>
<h2>Pages of projects and packages</h2>
<p>A project or a package can bring pages of its own. They are shown in a closed frame that reaches no network, unless a project says in its <code>fluidcad.json</code> that its HTML views may: those can then load pictures, styles and scripts from other sites, which see your IP address.</p>
<h2>What you send yourself</h2>
<ul>
<li>“Share” puts the source of the model on screen into a link, and opens it in the viewer at ${viewer}. Whoever has the link has the source. The app shows you the files before it makes the link.</li>
<li>“Report a bug” opens a new issue on GitHub with the title and the text you wrote. It is sent when you submit it there, and is public.</li>
<li>Links to the documentation and to other sites open those sites.</li>
</ul>
<h2>What your browser may do</h2>
<p>Chrome, Edge and other browsers made from Chromium may check files that a page saves into a folder on your disk. With Google’s Safe Browsing switched on, Chrome may send the names of such files to Google. That is a setting of your browser, not something the app does or can see.</p>`,
    });
  }
}
