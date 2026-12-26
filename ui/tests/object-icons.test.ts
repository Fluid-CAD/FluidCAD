import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { UNIQUE_TYPE_ICONS, resolveIconName, DEFAULT_ICON_SRC, ICON_IMG_FALLBACK } from '../src/ui/object-icons';
import { SiteHeaders } from '../../web/site-headers';

const iconPath = (name: string) =>
  fileURLToPath(new URL(`../public/icons/${name}.png`, import.meta.url));

describe('resolveIconName', () => {
  it('falls back to the plain type when the unique type has no entry', () => {
    // Most features never need a mapping: an additive wrap reports
    // uniqueType 'wrap' / type 'wrap', and axis-from-sketch reports
    // uniqueType 'axis-from-sketch' / type 'axis'.
    expect(resolveIconName('wrap', 'wrap')).toBe('wrap');
    expect(resolveIconName('axis-from-sketch', 'axis')).toBe('axis');
  });

  it('shows the wrap icon for both wrap ops', () => {
    // Wrap.getType() is 'wrap' in every op, so a deboss reaches the wrap
    // artwork through the plain-type fallback and needs no mapping of its own.
    expect(resolveIconName('wrap-remove', 'wrap')).toBe('wrap');
  });

  it('leaves an extrude-driven cut on the cut icon', () => {
    expect(resolveIconName('cut', 'cut')).toBe('cut');
    expect(resolveIconName('cut-symmetric', 'cut')).toBe('cut');
  });

  it('falls back to solid when neither type is known', () => {
    expect(resolveIconName(undefined, undefined)).toBe('solid');
  });
});

describe('icon artwork', () => {
  const entries: [string, string][] = Object.entries(UNIQUE_TYPE_ICONS);

  it.each(entries)('%s resolves to real artwork', (_uniqueType, icon) => {
    expect(existsSync(iconPath(icon))).toBe(true);
  });

  it.each(['curves', 'surfaces', 'sheet-metal'])('has the %s toolbar menu icon on disk', (icon) => {
    expect(existsSync(iconPath(icon))).toBe(true);
  });

  it('shows a sheet metal rules row with its own artwork, 64 px like the rest of the set', () => {
    expect(resolveIconName('sheet-metal-rules', 'sheet-metal-rules')).toBe('sheet-metal-rules');
    for (const icon of ['sheet-metal-rules', 'sheet-metal']) {
      const png = readFileSync(iconPath(icon));
      // The PNG header's IHDR chunk: width and height, big-endian, at bytes 16 and 20.
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], icon).toEqual([64, 64]);
    }
  });

  it('shows a tab row with its own artwork, 64 px like the rest of the set', () => {
    expect(resolveIconName('tab', 'tab')).toBe('tab');
    const png = readFileSync(iconPath('tab'));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([64, 64]);
  });

  it('shows a flange row with its own artwork, 64 px like the rest of the set', () => {
    expect(resolveIconName('flange', 'flange')).toBe('flange');
    const png = readFileSync(iconPath('flange'));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([64, 64]);
  });

  it('shows a contour flange row with its own artwork, 64 px like the rest of the set', () => {
    expect(resolveIconName('contour-flange', 'contour-flange')).toBe('contour-flange');
    const png = readFileSync(iconPath('contour-flange'));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([64, 64]);
  });

  it('shows a lofted flange row with its own artwork, 64 px like the rest of the set', () => {
    expect(resolveIconName('lofted-flange', 'lofted-flange')).toBe('lofted-flange');
    const png = readFileSync(iconPath('lofted-flange'));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([64, 64]);
  });

  it('shows a bend row with its own artwork, 64 px like the rest of the set', () => {
    expect(resolveIconName('bend', 'bend')).toBe('bend');
    const png = readFileSync(iconPath('bend'));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([64, 64]);
  });

  it('shows a jog row with its own artwork, 64 px like the rest of the set', () => {
    expect(resolveIconName('jog', 'jog')).toBe('jog');
    const png = readFileSync(iconPath('jog'));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([64, 64]);
  });

  it('shows a hem row with its own artwork, 64 px like the rest of the set', () => {
    expect(resolveIconName('hem', 'hem')).toBe('hem');
    const png = readFileSync(iconPath('hem'));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([64, 64]);
  });

  it('shows a cut-out row with its own artwork, 64 px like the rest of the set', () => {
    expect(resolveIconName('cutout', 'cutout')).toBe('cutout');
    const png = readFileSync(iconPath('cutout'));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([64, 64]);
  });

  it('shows an unbend row and a rebend row with their own artwork, 64 px like the rest of the set', () => {
    for (const name of ['unbend', 'rebend']) {
      expect(resolveIconName(name, name)).toBe(name);
      const png = readFileSync(iconPath(name));
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], name).toEqual([64, 64]);
    }
  });

  it('has the default icon on disk, since it backstops every missing PNG', () => {
    expect(existsSync(fileURLToPath(new URL(`../public/${DEFAULT_ICON_SRC}`, import.meta.url)))).toBe(true);
  });

  it('is swapped in by the one script in markup the policy of a site with no server allows', () => {
    expect(ICON_IMG_FALLBACK).toBe(`onerror="${SiteHeaders.ICON_FALLBACK}"`);
  });
});
