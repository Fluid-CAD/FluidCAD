// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DrawingRow } from '../src/interactive/sheet-view/drawing-payload';
import { ViewPropertiesPanel } from '../src/interactive/sheet-view/view-properties-panel';

// The lists of a view's panel: the points a section is cut through, the crop
// and the breaks, each thing a line of its own with what is done with it.

type Section = NonNullable<DrawingRow['section']>;

const own = { at: false, scale: false, hiddenLines: false, tangentEdges: false, centerlines: false, rotate: false, configuration: false, aligned: false };
const row = {
  id: 'front', kind: 'view', name: 'Front', parentId: 's1', sheet: 0, status: 'ok', warnings: [],
  sourceLocation: { filePath: '/ws/a.drawing.js', line: 7, column: 3 },
  properties: {
    model: 'Shaft', orientation: 'front', side: null, parent: null, aligned: false, at: [50, 200], scale: [1, 1],
    hiddenLines: true, tangentEdges: 'solid', centerlines: true, rotate: 0, configuration: 'Default', configurations: ['Default'], own,
  },
} as unknown as DrawingRow;
const section = (through: Section['through']): DrawingRow => ({
  ...row, id: 'a', kind: 'section-view', name: 'Section view 1',
  properties: { ...row.properties!, parent: 'front', aligned: true },
  section: { parent: 'front', label: 'A', ownLabel: false, flip: false, kind: 'full', direction: null, through, line: null, sight: null, hatch: null, ownHatch: false },
}) as unknown as DrawingRow;

afterEach(() => {
  document.body.innerHTML = '';
});

describe('ViewPropertiesPanel: the cutting line, the crop and the breaks', () => {
  function mount() {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const events = { onSet: vi.fn(), onAlign: vi.fn(), onTrim: vi.fn(), onRename: vi.fn(), onDelete: vi.fn(), onClose: vi.fn() };
    const panel = new ViewPropertiesPanel(container, events);
    const root = container.querySelector<HTMLElement>('#sheet-view-properties')!;
    const role = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-role="${name}"]`)!;
    return { panel, events, root, role };
  }
  const built = (more: Partial<DrawingRow> = {}) => ({ ...row, status: 'ok', view: {}, ...more }) as unknown as DrawingRow;

  it('lists each point of the line with what it is, and takes off the one asked for', () => {
    const { panel, events, root, role } = mount();
    panel.show(section([
      { kind: 'reference', reference: "feature('Bore').internalFaces()" }, { kind: 'point', at: [40, 10.25] },
    ]), 'Front');
    expect([...role('through').children].map(item => item.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['Bore follows the model', '40, 10.3 placed by hand']);
    const buttons = root.querySelectorAll<HTMLElement>('[data-point-remove]');
    expect(buttons.length).toBe(2);
    buttons[0].click();
    expect(events.onSet).toHaveBeenLastCalledWith({ removeThrough: 0 });
    // A line through one point keeps it.
    panel.show(section([{ kind: 'point', at: [20, 0] }]), 'Front');
    expect(root.querySelector('[data-point-remove]')).toBeNull();
  });

  it('a crop is one line saying its shape, with its boundary and its removal; none shows neither', () => {
    const { panel, events, role } = mount();
    panel.show(built(), '');
    expect(role('crop-item').hidden).toBe(true);
    expect(role('crop-draw').textContent).toBe('Crop…');
    role('crop-draw').click();
    expect(events.onTrim).toHaveBeenLastCalledWith('crop');
    panel.show(built({ crop: { kind: 'rectangle', from: [-10, 0], to: [62, 30], boundary: true, paper: null } } as unknown as Partial<DrawingRow>), '');
    expect(role('crop-item').hidden).toBe(false);
    expect(role('crop-text').textContent).toBe('Rectangle, 72 × 30');
    expect(role<HTMLInputElement>('crop-boundary').checked).toBe(true);
    role('crop-remove').click();
    expect(events.onSet).toHaveBeenLastCalledWith({ crop: null });
  });

  it('each break is a line of its own: the whole strip it leaves out, its gap and its removal', () => {
    const { panel, events, root, role } = mount();
    panel.show(built(), '');
    expect(role('break-list').hidden).toBe(true);
    panel.show(built({ breaks: [
      { direction: 'horizontal', from: 50, to: 232.5, gap: 12, ownGap: true, paper: null },
      { direction: 'vertical', from: -4, to: 4, gap: 6, ownGap: false, paper: null },
    ] } as unknown as Partial<DrawingRow>), '');
    expect(role('break-list').hidden).toBe(false);
    expect([...root.querySelectorAll('[data-role="break-list"] th')].map(cell => cell.textContent!.trim())).toEqual(['Direction', 'From', 'To', 'Gap (mm)', 'Remove']);
    expect([...role('breaks').children].map(line => [line.querySelector('[role="img"]')!.getAttribute('aria-label'), line.children[1].textContent, line.children[2].textContent])).toEqual([
      ['Across the sheet', '50', '232.5'], ['Up the sheet', '-4', '4'],
    ]);
    const gap = root.querySelector<HTMLInputElement>('[data-break-gap="1"]')!;
    expect(gap.value).toBe('6');
    gap.value = '9';
    gap.dispatchEvent(new Event('change', { bubbles: true }));
    expect(events.onSet).toHaveBeenLastCalledWith({ setBreak: { index: 1, gap: 9 } });
    root.querySelector<HTMLElement>('[data-break-remove="0"]')!.click();
    expect(events.onSet).toHaveBeenLastCalledWith({ removeBreak: 0 });
  });
});
