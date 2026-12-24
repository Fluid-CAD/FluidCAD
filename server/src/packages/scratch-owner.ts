/**
 * Whose a scratch directory is (`PackageScratch`), told by the id of the
 * process at the head of its name.
 *
 * A browser build puts a file of its own in place of this one, as it does
 * for `lib/platform/default.ts`: it has no processes, and is alone with its
 * project. The CLI and the engine take it as it is, with nothing to set up
 * first, since a directory without its owner's name would be swept away
 * mid-install by any engine that starts meanwhile.
 */
export class ScratchOwner {
  /** What the name of every directory this process makes begins with. */
  static readonly PREFIX = `${process.pid}-`;

  /** Whether the directory `name` belongs to a process still running, this one included. */
  static isRunning(name: string): boolean {
    const owner = /^(\d+)-/.exec(name);
    if (!owner) {
      return false;
    }
    const pid = Number(owner[1]);
    if (pid === process.pid) {
      return true;
    }
    try {
      process.kill(pid, 0);
      return true;
    } catch (err: any) {
      // EPERM: alive, just not ours to signal.
      return err?.code === 'EPERM';
    }
  }
}
