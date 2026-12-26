import type { EngineTransport } from '../../ui/src/engine-transport/engine-transport';
import { ToolWatch } from './tool-watch.ts';
import { deedOfRequest, type Deed } from './usage-names.ts';
import type { UsageReporter } from './usage-reporter.ts';

const SCENE = '{"type":"scene-rendered"';

/** Sees what the page asks of its engine, for the {@link UsageReporter} to count what the user did with it. */
export class EngineWatch {
  private readonly tools: ToolWatch;

  constructor(private readonly usage: UsageReporter) {
    this.tools = new ToolWatch(usage);
  }

  /** `transport`, watched. */
  over(transport: EngineTransport): EngineTransport {
    return {
      servesUrls: transport.servesUrls,
      fetch: (url, init) => {
        const answer = transport.fetch(url, init);
        const deed = deedOfRequest((init?.method ?? 'GET').toUpperCase(), url, init?.body);
        if (deed !== null) {
          void this.count(deed, answer);
        }
        return answer;
      },
      openStream: () => {
        const stream = transport.openStream();
        stream.addEventListener('message', ({ data }) => {
          // Only whether it says there is an error: what a scene holds is not looked at, and too large to be parsed twice.
          if (typeof data === 'string' && data.startsWith(SCENE)) {
            this.usage.rendered(data.includes('"compileError":{') || data.includes('"hasError":true'));
          }
        });
        return stream;
      },
    };
  }

  private async count(deed: Deed, answer: Promise<Response>): Promise<void> {
    const settle = deed.kind === 'action' ? null : this.tools.applying(deed);
    const isDone = await answer.then(EngineWatch.isDone, () => null);
    if (settle) {
      settle(isDone);
    } else if (isDone && deed.kind === 'action') {
      this.usage.acted(deed.action);
    }
  }

  /** Whether the engine did it. A refusal is a status, or an answer that says so. */
  private static async isDone(answer: Response): Promise<boolean> {
    if (!answer.ok || !answer.headers.get('content-type')?.includes('json')) {
      return answer.ok;
    }
    const said = await answer.clone().json().catch((): null => null);
    return said?.success !== false;
  }
}
