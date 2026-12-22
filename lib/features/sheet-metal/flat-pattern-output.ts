import type { DrawingFormat } from "../../io/drawing/index.js";
import { SVG_DEFAULT_MARGIN_MM, SVG_DEFAULT_STROKE_WIDTH_MM } from "../../io/drawing/svg-writer.js";
import { FlatLayers } from "../../io/drawing/flat-layers.js";
import type { FlatLayerOverrides } from "../../io/drawing/flat-layers.js";
import { FileExport } from "../../io/file-export.js";
import type { FlatExportOptions } from "../../io/file-export.js";
import { defineOutput, OutputRefusal, type OutputContext, type OutputWritten } from "../../sdk/output.js";
import { Outputs } from "../../sdk/output-registry.js";
import { FlatFaceRequests, type FlatFaceRequest } from "./flat-face-request.js";
import { FlatPatterns } from "./flat-pattern-service.js";
import { FlatPatternViews, type FlatPatternView } from "./flat-pattern-view.js";
import { flatPatternsProvider, type FlatPatternsArgs } from "./flat-patterns-provider.js";

/**
 * What a `flat-pattern` run writes: one sheet metal part (`part`, its
 * solid's id or its part's name; may be left out when the scene has one),
 * with the face of it on the bench (`fixed`, picked on the folded part or
 * named as a flat pattern answered it; left out, the first wall's default).
 * `slabs: true` counts the plain slabs among the parts — flat plates of
 * one thickness that no sheet metal tool built — and writes one's outline.
 */
export type FlatPatternOutputArgs = { part?: string; fixed?: FlatFaceRequest; slabs?: true };

/**
 * The options of a `flat-pattern` run, as the request set them: changes to
 * the layer table (`layers`), both bend lines on or off over the table
 * (`bendLines`), and an SVG's page (`strokeWidth`, `margin`, millimetres on
 * paper).
 */
export type FlatPatternOutputOptions = {
  layers?: FlatLayerOverrides;
  bendLines?: boolean;
  strokeWidth?: number;
  margin?: number;
};

/** Reading a `flat-pattern` run, and writing its file. */
export class FlatPatternOutput {

  /** The arguments it takes, as the messages name them. */
  private static readonly ARGS = ['part', 'fixed', 'slabs'];

  private static readonly MIME: Record<DrawingFormat, string> = {
    dxf: 'image/vnd.dxf',
    svg: 'image/svg+xml',
  };

  /**
   * The arguments a run sent (parsed JSON), read: `{ part, fixed, slabs }`,
   * all optional, `part` trimmed, `slabs` kept only when true. Anything
   * else is an {@link OutputRefusal} in the words the export route has
   * always used.
   */
  static readArgs(raw: unknown): FlatPatternOutputArgs {
    if (raw === undefined || raw === null) {
      return {};
    }
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      throw new OutputRefusal('flat-pattern takes { part, fixed, slabs }: part names the sheet metal part, fixed the face on the bench, slabs: true unfolds a plain flat plate too.');
    }
    const extra = Object.keys(raw).filter(key => !FlatPatternOutput.ARGS.includes(key));
    if (extra.length > 0) {
      throw new OutputRefusal(`${extra.join(', ')} ${extra.length === 1 ? 'is not an argument' : 'are not arguments'} of flat-pattern: it takes part (a sheet metal part's shape id or name), fixed (the face on the bench) and slabs (true to unfold a plain flat plate too).`);
    }
    const { part, fixed, slabs } = raw as { part?: unknown; fixed?: unknown; slabs?: unknown };
    if (slabs !== undefined && typeof slabs !== 'boolean') {
      throw new OutputRefusal(FlatPatternOutput.SLABS_ERROR);
    }
    if (part !== undefined && (typeof part !== 'string' || part.trim() === '')) {
      throw new OutputRefusal('part must be a sheet metal part\'s shape id or name.');
    }
    if (fixed !== undefined) {
      const problem = FlatFaceRequests.checkOne(fixed);
      if (problem) {
        throw new OutputRefusal(`fixed: ${problem}`);
      }
    }
    return {
      ...(typeof part === 'string' ? { part: part.trim() } : {}),
      ...(fixed !== undefined ? { fixed: fixed as FlatFaceRequest } : {}),
      ...(slabs === true ? { slabs: true as const } : {}),
    };
  }

  /** What a `slabs` that is no true or false is answered with, by this output and by the manifest. */
  static readonly SLABS_ERROR = 'slabs must be true or false: true unfolds the plain flat plates too, those no sheet metal tool built.';

  /** What a scene with nothing to unfold is answered with: no sheet metal part, and with slabs asked for no solid at all. */
  static nothingToUnfold(slabs: boolean): string {
    return slabs
      ? 'This model has no sheet metal part and no solid to unfold as a plain slab.'
      : 'This model has no sheet metal part to unfold.';
  }

  /**
   * The parts a run that names none chooses among, and that a set of files
   * is of: every view but the bodies asked for as plain slabs that are not
   * one. Each of those is its own refusal when a run names it.
   */
  static partsOf(views: readonly FlatPatternView[]): FlatPatternView[] {
    return views.filter(view => !FlatPatternViews.isNoSlab(view));
  }

  /**
   * The name of each part's flat pattern file, in the order of `parts` (as
   * {@link partsOf} gives them), no two alike: what a run writes its part
   * under, and what the manifest lists. Every part counts, one that cannot
   * be unfolded too, so a part's file is named the same whichever part the
   * run asks for and whatever face it lays on the bench.
   */
  static fileNamesOf(parts: readonly FlatPatternView[], baseName: string, format: DrawingFormat): string[] {
    return FileExport.flatFileNames(baseName, parts.map(view => view.label), format);
  }

  /** Why none of `views` — bodies asked for as plain slabs — can be written: the one's reason, or each one's by its label. */
  static noSlabAmong(views: readonly FlatPatternView[]): string {
    return views.length === 1
      ? views[0].error!.message
      : `None of the ${views.length} bodies of this model is a flat sheet. ${views.map(view => `${view.label}: ${view.error!.message}`).join(' ')}`;
  }

  /**
   * What the `flat-patterns` provider is asked for a run: the face on the
   * bench, put on the part exported when it is picked (a picked face is on
   * that part, whatever part it names itself), and the plain slabs when
   * the run asks for them.
   */
  static queryOf(args: FlatPatternOutputArgs): FlatPatternsArgs {
    const slabs = args.slabs === true ? { slabs: true as const } : {};
    if (args.fixed === undefined) {
      return { fixed: [], ...slabs };
    }
    const face = FlatFaceRequests.isRef(args.fixed)
      ? args.fixed
      : { ...args.fixed, ...(args.part !== undefined ? { part: args.part } : {}) };
    return { fixed: [face], ...slabs };
  }

  /** The layer table's changes with `bendLines` over them: both bend lines written, or both left out. */
  static layersOf(options: FlatPatternOutputOptions): FlatLayerOverrides {
    const layers = options.layers ?? {};
    return options.bendLines === undefined ? layers : FlatLayers.withBendLines(layers, options.bendLines);
  }

  /**
   * One part's flat pattern as a DXF or an SVG. `views` is the provider's
   * answer for the run's face: it says which parts there are, which the
   * run asks for, whether the face it named is still on that part and
   * whether the part unfolds. The file is drawn from the engine's own
   * unfold of that part (`FlatPatterns.of`, cached per solid and face), so
   * its curves are the kernel's, not the view's polylines. Named
   * `<baseName>-flat.<format>`, or `<baseName>-<part>-flat.<format>` when
   * the scene has several parts, with a number after the part where two
   * parts' names make the same file name ({@link fileNamesOf}): a run a part
   * never names two files alike. `info.part` is the part's label, and on an
   * assembly `info.quantity` how many of it the assembly holds.
   *
   * With slabs asked for, a body that is no slab is not one of the parts:
   * a run that names no part chooses among the others, and the file's name
   * counts them alone. Named itself, it is refused with why it is no slab.
   */
  static write(views: readonly FlatPatternView[], options: FlatPatternOutputOptions, format: DrawingFormat, context: OutputContext<FlatPatternOutputArgs>): OutputWritten {
    if (options.strokeWidth !== undefined && options.strokeWidth <= 0) {
      throw new OutputRefusal('strokeWidth must be a number of millimetres greater than 0.');
    }
    const { args } = context;
    if (views.length === 0) {
      throw new OutputRefusal(FlatPatternOutput.nothingToUnfold(args.slabs === true));
    }
    const parts = FlatPatternOutput.partsOf(views);
    const labels = parts.map(view => view.label);
    let view: FlatPatternView;
    if (args.part !== undefined) {
      const at = FlatPatternOutput.indexOf(views, args.part);
      if (at < 0) {
        throw new OutputRefusal(`No sheet metal part "${args.part}". The parts are: ${views.map(candidate => candidate.label).join(', ')}.`, 400, { parts: views.map(candidate => candidate.label) });
      }
      view = views[at];
    } else if (parts.length === 0) {
      throw new OutputRefusal(FlatPatternOutput.noSlabAmong(views), 422);
    } else if (parts.length > 1) {
      throw new OutputRefusal(`This model has ${parts.length} sheet metal parts; say which to export (part): ${labels.join(', ')}.`, 400, { parts: labels });
    } else {
      view = parts[0];
    }
    if (args.fixed !== undefined && !view.fixed.explicit && !FlatPatternViews.isNoSlab(view)) {
      // The face named is on no wall of this part: an export never falls back to another face in silence.
      throw new OutputRefusal(`The face chosen to lie on the bench is not on ${view.label} any more. Choose it again, or leave it out to unfold about the first wall.`, 422);
    }
    if (view.error) {
      throw new OutputRefusal(view.error.message, 422);
    }
    const query = FlatPatternOutput.queryOf(args);
    const part = FlatPatterns.of(context.scene, query.fixed, { slabs: query.slabs === true }).find(candidate => candidate.solid.id === view.shapeId);
    if (!part?.pattern) {
      throw new OutputRefusal(part?.error?.message ?? 'This part cannot be unfolded.', 422);
    }
    const page = {
      ...(options.strokeWidth !== undefined ? { strokeWidth: options.strokeWidth } : {}),
      ...(options.margin !== undefined ? { margin: options.margin } : {}),
    };
    const flat: FlatExportOptions = {
      format,
      layers: FlatPatternOutput.layersOf(options),
      unit: context.unit,
      ...(Object.keys(page).length > 0 ? { svg: page } : {}),
    };
    const fileName = FlatPatternOutput.fileNamesOf(parts, context.baseName, format)[parts.indexOf(view)];
    const result = FileExport.exportFlat(part.pattern, flat, fileName);
    return {
      files: [{ fileName: result.fileName, data: result.data, mime: FlatPatternOutput.MIME[format] }],
      warnings: result.warnings ?? [],
      info: { part: view.label, ...(view.quantity !== undefined ? { quantity: view.quantity } : {}) },
    };
  }

  /** The part a run names, by its solid's id or its label (case aside); −1 for none. As `FlatPatterns.indexOf` finds it. */
  static indexOf(views: readonly FlatPatternView[], name: string): number {
    const wanted = name.trim().toLowerCase();
    return views.findIndex(view => view.shapeId === name || view.label.toLowerCase() === wanted);
  }
}

/**
 * `flat-pattern`: one sheet metal part's flat pattern as a DXF or an SVG,
 * one file a run. Each kind of line is on its own layer, as the layer
 * table says (`FlatLayers`), seen from above with the fixed face on the
 * bench, its lower-left corner at the origin, in the document's unit.
 *
 * It writes from the `flat-patterns` provider, so the parts, their labels
 * and their refusals are the ones the flat pane shows. On an assembly the
 * parts are its part templates, each once in its own frame: a file a part,
 * however many of it the assembly holds (the `flat-manifest` output says
 * how many). With the `slabs` argument a plain slab — a flat plate of one
 * thickness that no sheet metal tool built — is a part too, written as its
 * outline and its holes. Registered when this module loads, which the
 * scene manager's does.
 */
export const flatPatternOutput = defineOutput<FlatPatternOutputArgs, FlatPatternOutputOptions>({
  id: 'flat-pattern',
  title: 'Flat pattern',
  description: 'A sheet metal part unfolded: its outline, cut-outs and bend lines, each on its own layer',
  formats: ['dxf', 'svg'],
  from: flatPatternsProvider,
  scenes: ['part', 'assembly'],
  args: raw => FlatPatternOutput.readArgs(raw),
  query: args => FlatPatternOutput.queryOf(args),
  options: {
    layers: {
      type: 'layer-table',
      table: FlatLayers.TABLE,
      label: 'Layers',
      description: 'The layer each kind of line goes on, its colour and line type, and whether it is written: changes by kind of line, over the project\'s saved table.',
    },
    bendLines: {
      type: 'boolean',
      default: true,
      label: 'Bend lines',
      description: 'Both bend lines, up and down, written (true) or left out (false), over the layer table. Left out, the layer table decides.',
    },
    strokeWidth: {
      type: 'number',
      default: SVG_DEFAULT_STROKE_WIDTH_MM,
      min: 0,
      suffix: 'mm',
      label: 'Stroke width',
      description: 'The stroke of the lines, in millimetres on paper: more than 0.',
      formats: ['svg'],
    },
    margin: {
      type: 'number',
      default: SVG_DEFAULT_MARGIN_MM,
      min: 0,
      suffix: 'mm',
      label: 'Margin',
      description: 'The blank band around the drawing, in millimetres on paper.',
      formats: ['svg'],
    },
  },
  write: (data, options, format, context) => FlatPatternOutput.write(data as FlatPatternView[], options, format as DrawingFormat, context),
});

Outputs.register(flatPatternOutput);
