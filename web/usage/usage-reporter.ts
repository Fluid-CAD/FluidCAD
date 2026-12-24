import type { AppPreferences, UsageNotes } from '../../server/src/project-store/app-preferences.ts';
import { UsageCollector } from './usage-collector.ts';

/** What is reported, with all it may say. */
export interface UsageEvents {
  'visit started': { visit: string; away: string | null; last_tool: string | null; last_minutes: number | null; last_broken: boolean | null; browser: string; system: string };
  'project opened': { from: string; sample?: string };
  /** `times` it was applied while it was open, and how often the engine refused. */
  'tool used': { tool: string; times: number; refused: number };
  /** It was opened, and closed with nothing made. */
  'tool dropped': { tool: string; refused: number };
  'action': { action: string; times: number };
  /** The model on screen has errors now, `after` this tool. */
  'model broke': { after: string | null };
  'model mended': { after: string | null };
  'engine trouble': { what: 'crashed' | 'stopped by the user' };
  'page left': { page: UsagePage; minutes: number; open_tool: string | null; broken: boolean };
}

export type UsagePage = 'start' | 'editor';

type Report = { event: string; timestamp: string; properties: Record<string, unknown> };

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Away for so long, the user comes back for another visit. */
const VISIT_ENDS_MS = 30 * MINUTE;
const SEND_EVERY_MS = 10_000;
/** What one visit may report: far more than most do, and too little for a few to use up what the collector takes in a month. */
const MOST_PER_VISIT = 300;

const isNotes = (value: unknown): value is UsageNotes => typeof (value as UsageNotes)?.visit === 'string' && typeof (value as UsageNotes).lastAt === 'number';
const isYes = (value: unknown): value is boolean => typeof value === 'boolean';

/**
 * Tells how the app is used, and by nobody in particular: every visit goes by
 * a number of its own, made up here and forgotten at the next. That the user
 * was here before is known to their browser alone, which says at the next
 * visit how the last one ended.
 *
 * Nothing waits for it, and nothing fails for it: a report that cannot be
 * sent is dropped.
 */
export class UsageReporter {
  private activeSince = Date.now();
  private waiting: Report[] = [];
  /** An event that goes on: the same again adds to it. */
  private ongoing: { event: 'tool used' | 'action'; name: string; report: Report } | null = null;
  private notes: UsageNotes | null = null;
  private isShared = true;
  private readonly ready: Promise<void>;
  private openTool: string | null = null;
  private isBroken = false;

  private constructor(private readonly page: UsagePage, private readonly preferences: AppPreferences, private readonly collector: Pick<UsageCollector, 'take'>) {
    this.ready = this.begin();
  }

  /** Null where nothing is reported: anywhere but on the site itself. */
  static start(page: UsagePage, preferences: AppPreferences, collector: Pick<UsageCollector, 'take'> | null): UsageReporter | null {
    return collector && new UsageReporter(page, preferences, collector);
  }

  note<E extends keyof UsageEvents>(event: E, properties: UsageEvents[E]): void {
    this.wake();
    this.ongoing = null;
    this.add(event, properties);
  }

  toolUsed(tool: string, times: number, refused: number): void {
    this.wake();
    this.remember({ lastTool: tool });
    if (times === 0) {
      this.note('tool dropped', { tool, refused });
      return;
    }
    const going = this.goingOn('tool used', tool);
    if (going) {
      going.times = (going.times as number) + times;
      going.refused = (going.refused as number) + refused;
    } else {
      this.begins('tool used', tool, { tool, times, refused });
    }
  }

  acted(action: string): void {
    this.wake();
    this.remember({});
    const going = this.goingOn('action', action);
    if (going) {
      going.times = (going.times as number) + 1;
    } else {
      this.begins('action', action, { action, times: 1 });
    }
  }

  /** Which tool is open now. */
  opened(tool: string | null): void {
    this.openTool = tool;
  }

  /** Whether the model on screen has errors. */
  rendered(isBroken: boolean): void {
    if (isBroken !== this.isBroken) {
      this.isBroken = isBroken;
      this.note(isBroken ? 'model broke' : 'model mended', { after: this.notes?.lastTool ?? null });
      this.remember({ broken: isBroken });
    }
  }

  /** Whether the user lets it. */
  get shares(): boolean {
    return this.isShared;
  }

  share(isShared: boolean): void {
    this.isShared = isShared;
    this.waiting = [];
    this.ongoing = null;
    void this.preferences.set('usage-off', !isShared);
  }

  /** Whether the user is still to be told of all this. */
  async isNews(): Promise<boolean> {
    await this.ready;
    return this.isShared && await this.preferences.get('usage-told', isYes) !== true;
  }

  told(): void {
    void this.preferences.set('usage-told', true);
  }

  private async begin(): Promise<void> {
    window.addEventListener('pagehide', () => this.leave());
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && this.send());
    const [isOff, before] = await Promise.all([this.preferences.get('usage-off', isYes), this.preferences.get('usage', isNotes)]);
    if (isOff === true) {
      this.isShared = false;
      this.waiting = [];
    }
    this.enter(before);
    // Not every browser lets a page that closes say so (`web/service-worker/main.ts`): what was sent before is what is known then.
    this.send();
    setInterval(() => this.send(), SEND_EVERY_MS);
  }

  /** Goes on with the visit the browser remembers, or begins the next. */
  private enter(before: UsageNotes | null): void {
    const now = Date.now();
    if (before !== null && now - before.lastAt < VISIT_ENDS_MS) {
      this.notes = before;
    } else {
      this.activeSince = now;
      this.notes = { visit: UsageReporter.visitId(now), startedAt: now, lastAt: now, visits: (before?.visits ?? 0) + 1, lastTool: null, broken: this.isBroken, reports: 0 };
      if (this.isShared) {
        this.waiting.unshift(UsageReporter.reportOf('visit started', {
          visit: UsageReporter.howMany(this.notes.visits),
          away: before && UsageReporter.howLong(now - before.lastAt),
          last_tool: before?.lastTool ?? null,
          last_minutes: before && UsageReporter.minutes(before.lastAt - before.startedAt),
          last_broken: before?.broken ?? null,
          ...UsageReporter.browser(navigator.userAgent),
        }));
      }
    }
    this.remember({});
  }

  private leave(): void {
    // A page left open and not touched for long was left back then.
    const until = this.isStale ? this.notes!.lastAt : Date.now();
    this.ongoing = null;
    this.add('page left', { page: this.page, minutes: UsageReporter.minutes(until - this.activeSince), open_tool: this.openTool, broken: this.isBroken });
    this.send();
  }

  private get isStale(): boolean {
    return this.notes !== null && Date.now() - this.notes.lastAt >= VISIT_ENDS_MS;
  }

  /** To be called for what the user does: after a long pause it is another visit's. */
  private wake(): void {
    if (this.isStale) {
      this.send();
      this.enter(this.notes);
    }
  }

  private goingOn(event: string, name: string): Record<string, unknown> | null {
    return this.ongoing?.event === event && this.ongoing.name === name ? this.ongoing.report.properties : null;
  }

  private begins(event: 'tool used' | 'action', name: string, properties: UsageEvents['tool used'] | UsageEvents['action']): void {
    const report = this.add(event, properties);
    this.ongoing = report && { event, name, report };
  }

  private add(event: string, properties: object): Report | null {
    if (!this.isShared || (this.notes?.reports ?? 0) + this.waiting.length >= MOST_PER_VISIT) {
      return null;
    }
    const report = UsageReporter.reportOf(event, properties);
    this.waiting.push(report);
    return report;
  }

  private static reportOf(event: string, properties: object): Report {
    return { event, timestamp: new Date().toISOString(), properties: { ...properties } };
  }

  private remember(change: Partial<UsageNotes>): void {
    if (this.notes !== null && this.isShared) {
      this.notes = { ...this.notes, ...change, lastAt: Date.now() };
      void this.preferences.set('usage', this.notes);
    }
  }

  private send(): void {
    if (this.notes === null || this.waiting.length === 0) {
      return;
    }
    const reports = this.waiting;
    this.waiting = [];
    this.ongoing = null;
    this.collector.take(this.notes.visit, reports);
    this.notes = { ...this.notes, reports: this.notes.reports + reports.length };
    void this.preferences.set('usage', this.notes);
  }

  /** A UUID of version 7, by which the collector knows what belongs to one visit. */
  private static visitId(now: number): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    for (let n = 0; n < 6; n++) {
      bytes[n] = Math.floor(now / 2 ** (8 * (5 - n))) % 256;
    }
    bytes[6] = 0x70 | (bytes[6] & 0x0f);
    bytes[8] = 0x80 | (bytes[8] & 0x3f);
    return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
  }

  // Said roughly on purpose: exact numbers would tell one user from the others.

  private static howMany(visits: number): string {
    return visits === 1 ? 'first' : visits === 2 ? 'second' : visits <= 5 ? '3 to 5' : visits <= 20 ? '6 to 20' : 'over 20';
  }

  private static howLong(ms: number): string {
    return ms < DAY ? 'under a day' : ms < 7 * DAY ? 'under a week' : ms < 30 * DAY ? 'under a month' : 'longer';
  }

  private static minutes(ms: number): number {
    return Math.min(600, Math.round(ms / MINUTE));
  }

  private static browser(agent: string): { browser: string; system: string } {
    const first = (known: [string, RegExp][]) => known.find(([, sign]) => sign.test(agent))?.[0] ?? 'other';
    return {
      browser: first([['firefox', /Firefox\//], ['edge', /Edg\//], ['chrome', /Chrom(e|ium)\//], ['safari', /Safari\//]]),
      system: first([['android', /Android/], ['ios', /iPhone|iPad/], ['windows', /Windows/], ['mac', /Mac OS X/], ['linux', /Linux|CrOS/]]),
    };
  }
}
