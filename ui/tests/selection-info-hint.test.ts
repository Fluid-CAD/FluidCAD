// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { measureHint, SelectionInfoOverlay } from '../src/ui/selection-info-overlay';
import type { EngineClient } from '../src/engine-client';
import type { PointerKind } from '../src/input/pointer-kind';

// The card under a picked face or edge says how to add the second entity of
// a measurement. "Ctrl+click" is true for a mouse only: a finger's or a
// pen's tap adds by itself, and a tablet has no Ctrl to hold.

function press(kind: PointerKind): void {
  window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: kind }));
}

async function hintAfterPickWith(kind: PointerKind): Promise<string | null> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const client = {
    getFaceProperties: async () => ({ surfaceType: 'plane', areaMm2: 100 }),
  } as unknown as EngineClient;
  const overlay = new SelectionInfoOverlay(container, client);
  press(kind);
  await overlay.showForFace('s', 0);
  return container.querySelector('[data-ref="measure-hint"]')?.textContent ?? null;
}

afterEach(() => {
  // The suite shares one window: leave it believing in a mouse.
  press('mouse');
  document.body.innerHTML = '';
});

describe('selection info measure hint', () => {
  it('tells a mouse to Ctrl+click, as it always has', async () => {
    expect(measureHint('mouse')).toBe('Ctrl+click another face/edge to measure');
    expect(await hintAfterPickWith('mouse')).toBe('Ctrl+click another face/edge to measure');
  });

  it('tells a finger and a pen to tap', async () => {
    for (const kind of ['touch', 'pen'] as const) {
      expect(measureHint(kind)).toBe('Tap another face/edge to measure');
      expect(await hintAfterPickWith(kind)).toBe('Tap another face/edge to measure');
    }
  });
});
