import { toolIndex, type ToolIndex } from '../../ui/src/ui/quick-find/tool-index';
import { SWITCHES, toolName, type Deed } from './usage-names.ts';
import type { UsageReporter } from './usage-reporter.ts';

/** Open for as long as the user is in a sketch, whatever they do there: to leave it is not to drop it. */
const SKETCH = 'part:sketch';
/** A dialog may close before its engine has answered. */
const ANSWER_COMES_MS = 2_000;

type OpenTool = { id: string; name: string; used: number; refused: number; pending: number; isClosed: boolean };

/** Which tools the user opens, and whether anything comes of it: the toolbars' own index says which are open. */
export class ToolWatch {
  /** By id, in the order they were opened. */
  private readonly open = new Map<string, OpenTool>();
  private isDue = false;

  constructor(private readonly usage: UsageReporter, private readonly index: Pick<ToolIndex, 'all'> = toolIndex) {
    ['click', 'keydown', 'pointerup'].forEach((type) => window.addEventListener(type, () => this.lookSoon(), { capture: true, passive: true }));
    // Before the reporter hears of it, which was there first but listens on the way up.
    window.addEventListener('pagehide', () => [...this.open.values()].filter(({ used }) => used > 0).forEach((tool) => this.settle(tool)), { capture: true });
  }

  /** A request that applies a tool is on its way; the caller tells what became of it, null when nothing did. */
  applying(deed: Exclude<Deed, { kind: 'action' }>): (isDone: boolean | null) => void {
    this.look();
    const tool = this.toolOf(deed);
    if (tool === null) {
      return () => {};
    }
    if (typeof tool === 'string') {
      return (isDone) => isDone !== null && this.usage.toolUsed(tool, isDone ? 1 : 0, isDone ? 0 : 1);
    }
    tool.pending++;
    return (isDone) => {
      tool.pending--;
      tool.used += isDone === true ? 1 : 0;
      tool.refused += isDone === false ? 1 : 0;
      this.lookSoon();
    };
  }

  /** One that is open, or the name of one that needs no opening. */
  private toolOf(deed: Exclude<Deed, { kind: 'action' }>): OpenTool | string | null {
    const open = [...this.open.values()];
    if (deed.kind === 'tool') {
      const isIt = ({ name }: OpenTool) => name === deed.tool || (name === 'constraint:dimension' && deed.tool === 'constraint:angle');
      return open.findLast(isIt) ?? deed.tool;
    }
    if (deed.feature === null) {
      return open.findLast(({ id }) => id.startsWith('sketch:') && !SWITCHES.has(id)) ?? null;
    }
    return open.findLast(({ id }) => id.endsWith(`:${deed.feature}`)) ?? toolName(`part:${deed.feature}`) ?? open.at(-1) ?? null;
  }

  private lookSoon(): void {
    if (!this.isDue) {
      this.isDue = true;
      setTimeout(() => {
        this.isDue = false;
        this.look();
      }, 50);
    }
  }

  private look(): void {
    const active = new Set(this.index.all().filter((tool) => tool.isActive?.()).map(({ id }) => id));
    for (const tool of this.open.values()) {
      if (!active.has(tool.id) && !tool.isClosed) {
        tool.isClosed = true;
        setTimeout(() => this.settle(tool), tool.pending > 0 ? ANSWER_COMES_MS : 100);
      }
    }
    for (const id of active) {
      const known = this.open.get(id);
      const name = toolName(id);
      if (name === null || (known && !known.isClosed)) {
        continue;
      }
      if (known) {
        this.settle(known);
      }
      this.open.set(id, { id, name, used: SWITCHES.has(id) ? 1 : 0, refused: 0, pending: 0, isClosed: false });
    }
    this.usage.opened([...this.open.values()].findLast(({ isClosed }) => !isClosed)?.name ?? null);
  }

  /** Says what became of it, once. */
  private settle(tool: OpenTool): void {
    if (this.open.get(tool.id) === tool) {
      this.open.delete(tool.id);
      if (tool.id === SKETCH && tool.used === 0) {
        return;
      }
      this.usage.toolUsed(tool.name, tool.used, tool.refused);
    }
  }
}
