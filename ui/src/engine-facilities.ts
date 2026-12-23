/**
 * What of FluidCAD needs more than an engine and a project, so that some
 * engines have it and some do not (`has` of `GET /api/health`). What one
 * lacks is not offered.
 */
export type Facilities = {
  /** The hub: packages found and installed from it, and published to it. */
  hub: boolean;
  /** The agents of the Agent panel. */
  agent: boolean;
};

/** This page's engine's {@link Facilities}. An engine that does not say has them all: every one that lacks some does. */
export class EngineFacilities {
  private facilities: Facilities = { hub: true, agent: true };
  private readonly listeners: (() => void)[] = [];

  get current(): Readonly<Facilities> {
    return this.facilities;
  }

  /** Calls `listener` now, and each time the engine says it differently. */
  follow(listener: () => void): void {
    this.listeners.push(listener);
    listener();
  }

  update(said: unknown): void {
    const has = (said ?? {}) as Partial<Record<keyof Facilities, unknown>>;
    const next = { hub: has.hub !== false, agent: has.agent !== false };
    if (next.hub !== this.facilities.hub || next.agent !== this.facilities.agent) {
      this.facilities = next;
      this.listeners.forEach((listener) => listener());
    }
  }
}
