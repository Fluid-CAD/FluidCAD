/** A model the start page offers, whose files are in `web/samples/projects/<id>/`. */
export interface Sample {
  /** The folder of its project, and what its picture is called. */
  id: string;
  /** What the user's copy of it is called too. */
  title: string;
  description: string;
  /** The file it opens on. */
  main: string;
}

/** The samples, in the order they are shown. */
export const SAMPLES: readonly Sample[] = [
  { id: 'four-cylinder-engine', title: 'Four-cylinder engine', description: 'Pistons on a crank, mated and replicated.', main: 'main.assembly.js' },
  { id: 'quick-return', title: 'Quick return mechanism', description: 'Mates that turn, slide and roll.', main: 'main.assembly.js' },
  { id: 'toggle-clamp', title: 'Toggle clamp', description: 'A lever, its links and a slide, joined with mates.', main: 'main.assembly.js' },
  { id: 'sheet-metal-bracket', title: 'Sheet metal bracket', description: 'A tab, a flange and a hem, with a flat pattern.', main: 'bracket.part.js' },
  { id: 'lantern', title: 'Lantern', description: 'A shell with a lofted roof.', main: 'lantern.part.js' },
  { id: 'upper-alignment-clamp', title: 'Upper alignment clamp', description: 'One part of sketches on faces, cuts and mirrors.', main: 'clamp.part.js' },
];

/** Where the site has the samples. */
export class SampleAddresses {
  static readonly FOLDER = 'samples';

  /** The project's files as one JSON object, their texts by path. */
  static filesOf(id: string): string {
    return `${SampleAddresses.FOLDER}/${id}.json`;
  }

  static pictureOf(id: string): string {
    return `${SampleAddresses.FOLDER}/${id}.png`;
  }
}
