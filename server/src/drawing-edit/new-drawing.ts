// The text a "Create drawing of…" starts a `*.drawing.js` file with: the
// part imported, one sheet, and the views the request asked for, placed
// where the layout put them.

import { ensureSymbolImport, importLocalName } from '../code-editor/index.ts';
import { renderString } from '../part-catalog/insert-edit.ts';
import { DRAWING_MODULE, DrawingEdit, type SheetOrientationValue, type SheetSizeValue, type SheetStandardValue, type ViewSideValue } from './drawing-edit.ts';

/** The views a new drawing starts with. */
export type NewDrawingViews = 'none' | 'front' | 'three-view' | 'three-view+iso';

export type NewDrawingRequest = {
  /** The drawing file's path or name: its export and, without a part name, its drawing are named after it. */
  filePath: string;
  part: {
    /** The specifier that reaches the part's module from the drawing file. */
    importFrom: string;
    exportName: string;
    /** The name `part('Name', …)` gave it: the drawing's name. */
    name?: string | null;
    kind?: 'value' | 'factory';
  };
  size: SheetSizeValue;
  standard?: SheetStandardValue;
  orientation?: SheetOrientationValue;
  views: NewDrawingViews;
  /** `[paper, model]`; left off the statements at 1:1. */
  scale: [number, number];
  /**
   * Where the layout put the model's origin in the front view and in the
   * isometric one (`SheetLayout`); a view without one is written without
   * `.at()` and the engine centres it. The projected views are never
   * placed: the engine lines them up a gap from the front view.
   */
  at?: { front?: [number, number]; iso?: [number, number] };
  /** The side of the front view the top view goes on: `'below'` at first angle, `'above'` at third. */
  topSide?: ViewSideValue;
};

/** Words the file's own bindings take: the statements it imports. */
const DRAWING_WORDS = ['drawing', 'sheet', 'view', 'projectedView'];

export class NewDrawing {
  static readonly VIEWS: readonly NewDrawingViews[] = ['none', 'front', 'three-view', 'three-view+iso'];

  /**
   * The file's text:
   *
   *     import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';
   *     import { bracket } from './bracket.part.js';
   *
   *     export const bracketDrawing = drawing('Bracket', () => {
   *       sheet('A3');
   *
   *       const front = view(bracket, 'front').name('Front').at(105, 185).scale(2, 1);
   *       projectedView(front, 'below').name('Top');
   *       projectedView(front, 'right').name('Side');
   *       view(bracket, 'iso').name('Isometric').at(280, 60).scale(2, 1);
   *     });
   *
   * Only the statements it uses are imported; the part is imported under
   * another name when its own is taken (`importLocalName`), and not at all
   * for a drawing without views.
   */
  static async render(request: NewDrawingRequest): Promise<string> {
    const { part, views } = request;
    const base = (request.filePath.split(/[\\/]/).pop() ?? '').replace(/\.drawing\.js$/, '');
    const stem = base.split(/[^A-Za-z0-9]+/).filter((word) => word.length > 0)
      .map((word, i) => (i === 0 ? word.charAt(0).toLowerCase() : word.charAt(0).toUpperCase()) + word.slice(1)).join('');
    const imports = views === 'none' ? ['drawing', 'sheet']
      : views === 'front' ? ['drawing', 'sheet', 'view']
      : ['drawing', 'sheet', 'view', 'projectedView'];
    const header = `import { ${imports.join(', ')} } from '${DRAWING_MODULE}';\n`;
    const local = views === 'none' ? null : await importLocalName(header, part.exportName, part.importFrom);

    let exportName = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(stem) ? `${stem}Drawing` : 'mainDrawing';
    while (exportName === local || DRAWING_WORDS.includes(exportName)) {
      exportName += '2';
    }
    const taken = new Set([...DRAWING_WORDS, exportName, ...(local ? [local] : [])]);
    const front = taken.has('front') ? (taken.has('frontView') ? 'view1' : 'frontView') : 'front';

    const options: string[] = [];
    if (request.standard !== undefined && request.standard !== DrawingEdit.defaultStandard(request.size)) {
      options.push(`standard: ${renderString(request.standard)}`);
    }
    if (typeof request.size === 'string' && request.orientation !== undefined && request.orientation !== 'landscape') {
      options.push(`orientation: ${renderString(request.orientation)}`);
    }
    const size = typeof request.size === 'string'
      ? renderString(request.size)
      : `{ width: ${DrawingEdit.coordinate(request.size.width)}, height: ${DrawingEdit.coordinate(request.size.height)} }`;

    const model = `${local}${part.kind === 'factory' ? '()' : ''}`;
    const scale = request.scale[0] === 1 && request.scale[1] === 1 ? '' : `.scale(${request.scale[0]}, ${request.scale[1]})`;
    const at = (point: [number, number] | undefined) =>
      point ? `.at(${DrawingEdit.coordinate(point[0])}, ${DrawingEdit.coordinate(point[1])})` : '';
    const body: string[] = [`  sheet(${size}${options.length > 0 ? `, { ${options.join(', ')} }` : ''});`];
    if (views !== 'none') {
      const frontView = `view(${model}, 'front').name('Front')${at(request.at?.front)}${scale};`;
      body.push('');
      if (views === 'front') {
        body.push(`  ${frontView}`);
      } else {
        body.push(`  const ${front} = ${frontView}`);
        body.push(`  projectedView(${front}, ${renderString(request.topSide ?? 'below')}).name('Top');`);
        body.push(`  projectedView(${front}, 'right').name('Side');`);
        if (views === 'three-view+iso') {
          body.push(`  view(${model}, 'iso').name('Isometric')${at(request.at?.iso)}${scale};`);
        }
      }
    }
    const name = (part.name ?? '').trim() || base || exportName;
    let code = [
      header,
      `export const ${exportName} = drawing(${renderString(name)}, () => {`,
      ...body,
      '});',
      '',
    ].join('\n');
    if (local !== null) {
      code = await ensureSymbolImport(code, part.exportName, part.importFrom, local);
    }
    return code;
  }
}
