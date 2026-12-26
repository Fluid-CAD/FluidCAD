import type { AppPreferences } from '../../server/src/project-store/app-preferences.ts';
import { EngineVersions } from '../start/engine-versions.ts';
import { UpgradeOffers } from '../start/upgrade-offers.ts';
import type { ProjectSession } from './project-session.ts';
import { UpgradeOffer } from './upgrade-offer.ts';

export interface ProjectVersionParts {
  session: Pick<ProjectSession, 'id' | 'pin' | 'moveTo'>;
  /** The version this page is of. */
  own: string;
  /** The address of the start page. */
  root: string;
  preferences: AppPreferences;
}

/** What to do with a project that is not of this page's version. */
export type VersionAnswer =
  | { kind: 'here' }
  /** The site has its version, at this address. */
  | { kind: 'elsewhere'; address: string }
  /** The site does not, but has this newer one, to which the user may move it. */
  | { kind: 'move'; pin: string; version: string }
  /** It is newer than all the site has. */
  | { kind: 'too-new'; pin: string; latest: string }
  /** What the site has could not be found out. */
  | { kind: 'unknown'; pin: string };

/** Tabs stay open for days, and a release may come any time. */
const ASK_AGAIN_MS = 60 * 60 * 1000;

/**
 * Has an open project in the version it is pinned to, and offers it a newer
 * one. The start page sends each project to its version; what comes here
 * otherwise is an address that was kept, or a pin that was changed since.
 */
export class ProjectVersion {
  private readonly offers: UpgradeOffers;
  private askedAt = 0;
  private card: UpgradeOffer | null = null;
  /** The version the user was offered in this page: not again before there is another. */
  private offered: string | null = null;

  constructor(private readonly parts: ProjectVersionParts) {
    this.offers = new UpgradeOffers(parts.preferences);
  }

  async answer(): Promise<VersionAnswer> {
    const { session, own, root } = this.parts;
    const pin = await session.pin();
    if (pin === null || pin === own) {
      return { kind: 'here' };
    }
    const versions = await EngineVersions.at(root);
    const route = versions?.route(pin);
    switch (route?.kind) {
      case 'open':
        return { kind: 'elsewhere', address: this.addressOf(route.version) };
      case 'move':
        return { kind: 'move', pin, version: route.version };
      case 'too-new':
        return { kind: 'too-new', pin, latest: versions!.latest };
      default:
        return { kind: 'unknown', pin };
    }
  }

  /** Moves the project's pin to `version`, and answers with where it is open then. Nothing is moved unless it is stored. */
  async moveTo(version: string): Promise<string> {
    await this.parts.session.moveTo(version);
    return this.addressOf(version);
  }

  /** Offers a newer version in `container` when there is one, now and whenever the user comes back to the tab. */
  watch(container: HTMLElement, go: (address: string) => void): void {
    const { session } = this.parts;
    this.card = new UpgradeOffer(container, {
      upgrade: async (to) => go(await this.moveTo(to)),
      keep: (to) => void this.offers.decline(session.id, to),
      mute: () => void this.offers.mute(session.id),
    });
    void this.look();
    window.addEventListener('focus', () => void this.look());
  }

  private async look(): Promise<void> {
    if (Date.now() - this.askedAt < ASK_AGAIN_MS) {
      return;
    }
    this.askedAt = Date.now();
    const { session, root } = this.parts;
    const versions = await EngineVersions.at(root);
    const pin = await session.pin();
    const to = versions && await this.offers.for(session.id, pin, versions);
    if (to && to !== this.offered) {
      this.offered = to;
      this.card!.show(pin!, to);
    }
  }

  private addressOf(version: string): string {
    const { session, root } = this.parts;
    return new URL(EngineVersions.addressOf(version, session.id), root).href;
  }
}
