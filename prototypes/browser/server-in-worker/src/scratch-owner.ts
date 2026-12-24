// In place of server/src/packages/scratch-owner.ts: a worker is alone with its project.
export class ScratchOwner {
  static readonly PREFIX = '0-';
  static isRunning(): boolean { return false; }
}
