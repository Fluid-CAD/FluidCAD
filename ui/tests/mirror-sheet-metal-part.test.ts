// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

// Mirror in a sheet metal part: the engine keeps the image of a body as a
// new body and refuses joining it to the part, so the dialog's Add tab is
// ruled out there — saying why in its tooltip — New is the tab it opens on,
// and the statement it writes says `.new()`. An ordinary part is unchanged.

import { MirrorPanel } from '../src/interactive/create-feature/mirror-panel';

afterEach(() => {
  document.body.innerHTML = '';
});

function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const panel = new MirrorPanel(container);
  const tab = (label: string) => Array.from(container.querySelectorAll<HTMLButtonElement>('[data-role="tabs"] button'))
    .find(button => button.textContent === label)!;
  return { panel, tab };
}

const REASON = MirrorPanel.SHEET_METAL_ADD_REASON;

describe('the Mirror dialog in a sheet metal part', () => {
  it('opens on New with Add ruled out, its tooltip saying why', () => {
    const { panel, tab } = mount();
    panel.show();
    panel.setSheetMetalPart(true);

    expect(panel.values().op).toBe('new');
    expect(tab('New').className).toContain('btn-primary');
    expect(tab('Add').title).toBe(REASON);
    expect(tab('Add').getAttribute('aria-disabled')).toBe('true');
    expect(tab('Add').className).toContain('cursor-not-allowed');
    expect(REASON).toContain('sheet metal part');
  });

  it('takes no click on Add; Remove and New stay live', () => {
    const { panel, tab } = mount();
    let changes = 0;
    panel.onChange = () => { changes++; };
    panel.show();
    panel.setSheetMetalPart(true);

    tab('Add').click();
    expect(panel.values().op).toBe('new');
    expect(changes).toBe(0);

    tab('Remove').click();
    expect(panel.values().op).toBe('remove');
    tab('New').click();
    expect(panel.values().op).toBe('new');
    expect(changes).toBe(2);
  });

  it('opens an existing statement that joins the image on New, and one that cuts or keeps it as written', () => {
    const { panel } = mount();
    panel.showEdit({ op: 'add', planeLabel: '"yz"' });
    panel.setSheetMetalPart(true);
    expect(panel.values().op).toBe('new');

    panel.showEdit({ op: 'remove', planeLabel: '"yz"' });
    panel.setSheetMetalPart(true);
    expect(panel.values().op).toBe('remove');

    panel.showEdit({ op: 'new', planeLabel: '"yz"' });
    panel.setSheetMetalPart(true);
    expect(panel.values().op).toBe('new');
  });
});

describe('the Mirror dialog in an ordinary part', () => {
  it('opens on Add with every tab live and its own tooltip, also after a sheet metal part', () => {
    const { panel, tab } = mount();
    panel.show();
    panel.setSheetMetalPart(true);
    panel.show();
    panel.setSheetMetalPart(false);

    expect(panel.values().op).toBe('add');
    expect(tab('Add').title).toBe('Fuse the mirrored bodies with the scene — mirror()');
    expect(tab('Add').className).not.toContain('cursor-not-allowed');
    tab('New').click();
    tab('Add').click();
    expect(panel.values().op).toBe('add');
  });

  it('keeps an edited statement on the tab it was written with', () => {
    const { panel } = mount();
    panel.showEdit({ op: 'add', planeLabel: '"yz"' });
    panel.setSheetMetalPart(false);
    expect(panel.values().op).toBe('add');
  });
});
