import type { FeatureLauncher } from './feature-button';

/**
 * Turns tools off by whether the part new statements land in states sheet
 * metal rules, each launcher saying why in its tooltip, and Quick Find with
 * it. The tools such a part cannot take — Translate, Rotate and Copy put a
 * body elsewhere as it is, and the engine refuses that of a sheet metal
 * part — are off in one ({@link REASON}); a tool that works on the walls of
 * one (Flange) is off everywhere else, for a reason of its own.
 */
export class SheetMetalToolLock {
  /** What the tooltip of a tool a sheet metal part cannot take says. */
  static readonly REASON = 'Not available in a sheet metal part: draw its first sketch where the part belongs, or place the part in an assembly';

  /**
   * @param launchers - The buttons and menu cells of the tools to lock.
   * @param locked - Whether the part a new statement would land in rules the tools out: whether it states sheet metal rules, or states none.
   * @param reason - What a locked tool's tooltip says.
   */
  constructor(
    private readonly launchers: readonly Pick<FeatureLauncher, 'setBlocked'>[],
    private readonly locked: () => boolean,
    private readonly reason: string = SheetMetalToolLock.REASON,
  ) {}

  /** Lock or release the tools for the part at hand: after every render, and when the active part changes. */
  sync(): void {
    const reason = this.locked() ? this.reason : null;
    for (const launcher of this.launchers) {
      launcher.setBlocked(reason);
    }
  }
}
