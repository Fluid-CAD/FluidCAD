import type { OwnMarkup } from './own-markup.ts';

type Loading = { prototype: Element; element: string; properties: readonly string[] };

/**
 * What the page's scripts load once it runs: `img.src = 'logo.png'`, an
 * attribute set, markup put in. The address of an own file is changed as it
 * is given, before the browser sees it, so nothing is asked for twice.
 *
 * It helps the page, and holds nothing back: a page that goes round it finds
 * only that its files are not where it looks.
 */
export class LateLoads {
  private static loading(): Loading[] {
    return [
      { prototype: HTMLImageElement.prototype, element: 'img', properties: ['src', 'srcset'] },
      { prototype: HTMLScriptElement.prototype, element: 'script', properties: ['src'] },
      { prototype: HTMLLinkElement.prototype, element: 'link', properties: ['href'] },
      { prototype: HTMLSourceElement.prototype, element: 'source', properties: ['src', 'srcset'] },
      { prototype: HTMLMediaElement.prototype, element: 'video', properties: ['src'] },
      { prototype: HTMLVideoElement.prototype, element: 'video', properties: ['poster'] },
      { prototype: HTMLInputElement.prototype, element: 'input', properties: ['src'] },
      { prototype: HTMLTrackElement.prototype, element: 'track', properties: ['src'] },
    ];
  }

  static install(markup: OwnMarkup): void {
    for (const { prototype, element, properties } of LateLoads.loading()) {
      properties.forEach((name) => LateLoads.patchSetter(prototype, name, (value) => markup.attribute(element, name, value)));
    }
    LateLoads.patchAttributes(markup);
    for (const prototype of [Element.prototype, ShadowRoot.prototype]) {
      LateLoads.patchSetter(prototype, 'innerHTML', (html) => markup.fragment(html));
    }
    LateLoads.patchSetter(Element.prototype, 'outerHTML', (html) => markup.fragment(html));
    const { insertAdjacentHTML } = Element.prototype;
    Element.prototype.insertAdjacentHTML = function (position, html) {
      insertAdjacentHTML.call(this, position, markup.fragment(String(html)));
    };
  }

  private static patchSetter(prototype: object, name: string, change: (value: string) => string): void {
    const property = Object.getOwnPropertyDescriptor(prototype, name);
    if (!property?.set) {
      return;
    }
    const { set } = property;
    Object.defineProperty(prototype, name, {
      ...property,
      set(value: unknown) {
        // `null` is no text to these: it empties `innerHTML`.
        set.call(this, value === null ? null : change(String(value)));
      },
    });
  }

  private static patchAttributes(markup: OwnMarkup): void {
    const { setAttribute, setAttributeNS } = Element.prototype;
    Element.prototype.setAttribute = function (name, value) {
      setAttribute.call(this, name, markup.attribute(this.localName, String(name).toLowerCase(), String(value)));
    };
    Element.prototype.setAttributeNS = function (namespace, name, value) {
      setAttributeNS.call(this, namespace, name, markup.attribute(this.localName, String(name).toLowerCase(), String(value)));
    };
  }
}
