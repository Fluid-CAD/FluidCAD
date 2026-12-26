import { USAGE_COLLECTOR } from './usage-address.ts';

/** The project's own site. A copy somebody else serves, or this machine's, reports nothing. */
const SITE = 'web.fluidcad.io';
/** Says which PostHog project the reports are for. It can only add to them, and is meant to be public. */
const PROJECT = 'phc_BtjvsRjifDTQigNcx2V9HexgKT2HK3iL68ayhmwu2uT9';

/** PostHog, which keeps the reports. Spoken to directly: its own library would look around the page by itself. */
export class UsageCollector {
  constructor(private readonly address: string, private readonly version: string) {}

  /** The one of this page, which is of this version of the app; null where nothing is to be reported. */
  static ofPage(version: string): UsageCollector | null {
    const address = document.querySelector<HTMLMetaElement>('meta[name="fluidcad-usage"]')?.content;
    // The tests put one on this machine in its place (`web/serve.ts`).
    const isForTests = /^http:\/\/localhost:\d+$/.test(address ?? '');
    return isForTests || (address === USAGE_COLLECTOR && location.hostname === SITE) ? new UsageCollector(address, version) : null;
  }

  /** Sends them even as the page goes away, with no cookie, and without the page's address. */
  take(visit: string, reports: readonly { event: string; timestamp: string; properties: Record<string, unknown> }[]): void {
    const always = {
      distinct_id: visit,
      $session_id: visit,
      version: this.version,
      // No profile is made of the visit, and no place looked up for it.
      $process_person_profile: false,
      $geoip_disable: true,
    };
    const body = JSON.stringify({
      api_key: PROJECT,
      batch: reports.map(({ event, timestamp, properties }) => ({ event, timestamp, properties: { ...properties, ...always } })),
    });
    // As plain text a browser sends it without asking first, for which there is no time in a page that closes.
    void fetch(`${this.address}/batch/`, {
      method: 'POST', body, keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'text/plain' },
    }).catch(() => {});
  }
}
