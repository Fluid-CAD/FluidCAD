export type WriterState = 'waiting' | 'writer' | 'released';

export interface ProjectWriterEvents {
  onState?(state: WriterState): void;
  /** Another tab wrote these paths; this tab's snapshot is stale for them. */
  onRemoteWrite?(paths: string[]): void;
}

interface Message {
  from: string;
  type: 'writer' | 'wrote';
  paths?: string[];
}

/**
 * One writer per project across the tabs of a browser profile. The browser
 * queues the tabs and hands the lock on when the holder closes or crashes, so
 * there is no heartbeat and no time-out here.
 */
export class ProjectWriter {
  readonly id = crypto.randomUUID();
  state: WriterState = 'waiting';
  private readonly channel: BroadcastChannel;
  private readonly events: ProjectWriterEvents;
  private readonly cancel = new AbortController();
  private release: () => void = () => {};

  constructor(projectId: string, events: ProjectWriterEvents = {}) {
    this.events = events;
    const name = `fluidcad-project:${projectId}`;
    this.channel = new BroadcastChannel(name);
    this.channel.addEventListener('message', ({ data }: MessageEvent<Message>) => {
      if (data.type === 'wrote') {
        this.events.onRemoteWrite?.(data.paths ?? []);
      }
    });
    navigator.locks.request(name, { signal: this.cancel.signal }, () => {
      this.setState('writer');
      this.post({ from: this.id, type: 'writer' });
      return new Promise<void>((resolve) => { this.release = resolve; });
    }).catch((error: DOMException) => {
      if (error.name !== 'AbortError') {
        throw error;
      }
    });
  }

  announceWrite(paths: string[]): void {
    this.post({ from: this.id, type: 'wrote', paths });
  }

  close(): void {
    this.setState('released');
    this.cancel.abort();
    this.release();
    this.channel.close();
  }

  private setState(state: WriterState): void {
    this.state = state;
    this.events.onState?.(state);
  }

  private post(message: Message): void {
    this.channel.postMessage(message);
  }
}
