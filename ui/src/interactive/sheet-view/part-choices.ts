import { OptionButton, type ChoiceItem } from '../../ui/controls';

/** A part as a choice lists it: what names it, where it is from, and its picture. */
export type PartChoiceEntry = {
  /** What the choice hands back: unique among the parts listed. */
  key: string;
  /** The name the part was given (`part('Bracket', …)`). */
  partName: string;
  exportName: string;
  /** The file as the project lists it; empty where every part listed is of one file, which the page already names. */
  path: string;
  /** The part's picture, a URL the page can load (a `data:` one the thumbnail renderer drew); none while it is not drawn, or cannot be. */
  thumb?: string | null;
};

/**
 * The choice of a part, as the Insert view panel and the Create drawing
 * dialog ask it: the platform's rich select ({@link OptionButton}), each
 * part its picture and its name. A part that its name alone does not tell
 * from the others listed says where it is from, muted under the name: its
 * file when another part has its name or the file exports several, and its
 * export too in such a file, unless the export is the name (`plate`, Plate).
 */
export class PartChoices {
  /** The row pictures: larger than a select's own, so a part reads in them. */
  static readonly IMAGE = 'large' as const;

  /** The control, empty: `aria-label` names it, since the label beside it is no `<label>` of a button. */
  static button(label: string, placeholder: string): OptionButton<string> {
    const button = new OptionButton<string>({ items: [], placeholder, imageSize: PartChoices.IMAGE });
    button.element.setAttribute('aria-label', label);
    return button;
  }

  /** The parts as the control's items, in the order given. */
  static items(parts: readonly PartChoiceEntry[]): ChoiceItem<string>[] {
    const named = new Map<string, number>();
    const inFile = new Map<string, number>();
    for (const part of parts) {
      named.set(part.partName, (named.get(part.partName) ?? 0) + 1);
      inFile.set(part.path, (inFile.get(part.path) ?? 0) + 1);
    }
    return parts.map((part) => {
      const several = (inFile.get(part.path) ?? 0) > 1;
      const from = several || (named.get(part.partName) ?? 0) > 1
        ? [part.path, several && part.exportName.toLowerCase() !== part.partName.toLowerCase() ? part.exportName : ''].filter(text => text !== '').join(' · ')
        : '';
      return {
        value: part.key,
        label: part.partName,
        ...(part.thumb ? { image: part.thumb } : {}),
        ...(from !== '' ? { description: from } : {}),
        keywords: [part.path, part.exportName],
      };
    });
  }
}
