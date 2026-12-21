import type { EngineClient } from '../engine-client';
import type { FeatureScalarParam, FlatFaceRequest, OutputLayerTableOption, OutputOption, OutputScene, OutputSnapshot, OutputValueOption } from '../api';
import { SchemaField } from '../interactive/create-feature/schema/schema-fields';

/**
 * One file an output's export writes, one request: its arguments and
 * options by name (left out, none), and what the progress line and an error
 * call it when an export writes several (a flat pattern's part).
 */
export type OutputFileRequest = { args?: Record<string, unknown>; options?: Record<string, unknown>; label?: string };

/** What an output's view is lent by the Export dialog it sits in. */
export interface OutputViewHost {
  readonly client: EngineClient;
  /**
   * The faces the flat pane set to lie on the bench, one a part at most, as
   * a request names them: what a flat pattern is unfolded about, so the file
   * shows the part as the pane shows it.
   */
  fixedFaces(): readonly FlatFaceRequest[];
  /**
   * What the view offers changed (its parts arrived, a value was edited):
   * the dialog's choice and its preview follow. `force` asks the preview
   * again for a request it already drew — what that request draws changed
   * (a layer table saved).
   */
  changed(force?: boolean): void;
  /** Something went wrong outside an export (a save): the dialog's status line says it. */
  showError(message: string): void;
}

/**
 * An output's part of the Export dialog: its options — for some, its
 * arguments too — shown while the output is chosen under a format, and the
 * requests Export makes from them. The dialog builds one per output, keeps
 * it while it lives, and places {@link root} under its choice of output.
 */
export interface OutputView {
  readonly root: HTMLElement;
  /** The dialog is wider while the output is chosen (a table). */
  readonly wide?: boolean;
  /**
   * The dialog opened on a scene this output writes from: ask for what the
   * view shows. `args` are what the opener asked for (`showOutput`, the
   * flat pane's `{ part }`); undefined from any other opening.
   */
  open(args: Record<string, unknown> | undefined): void;
  /** Why the output cannot be chosen now ("This model has no sheet metal part to unfold."), or null. Null while the view is still asking. */
  blocked(): string | null;
  /** The format picked: the options that apply to it show, the others hide. */
  setFormat(format: string): void;
  /** What Export writes in `format`, one request per file; or why it writes nothing, for the status line. */
  requests(format: string): OutputFileRequest[] | { error: string };
  /**
   * What the preview draws of an export in `format`, as an SVG (the dialog
   * keeps the options that apply to both), and the line under it ('' for
   * none); null for no preview.
   */
  preview(format: string): { request: OutputFileRequest; note: string } | null;
  /** Finish what is still on its way before an export reads the project (a table edit not yet saved). */
  settle?(): Promise<void>;
}

/**
 * Builds an output's view for a dialog; null when the dialog's host cannot
 * serve it (the flat pattern's, for a client that lists no flat patterns):
 * the output is then not offered.
 */
export type OutputViewFactory = (output: OutputSnapshot, host: OutputViewHost) => OutputView | null;

/** Reading the outputs the engine lists, as the Export dialog offers them. */
export class ExportOutputs {
  /** Whether a listed option is a layer table, not a typed-in value. */
  static isLayerTable(option: OutputOption): option is OutputLayerTableOption {
    return option.type === 'layer-table';
  }

  /** Whether an option applies to `format`: one that names no formats applies to all. */
  static appliesTo(option: OutputOption, format: string): boolean {
    return !option.formats || option.formats.includes(format);
  }

  /**
   * The order the dialog lists outputs in: the engine's own first (an id
   * without a package, `flat-pattern`), then the packages'
   * (`@acme/nest:sheets`), each by id — so a package never moves the flat
   * pattern from its place beside Model view.
   */
  static ordered(outputs: readonly OutputSnapshot[]): OutputSnapshot[] {
    const packaged = (output: OutputSnapshot) => (output.id.includes(':') ? 1 : 0);
    return [...outputs].sort((a, b) => packaged(a) - packaged(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** Whether `output` writes from a scene of `kind`. */
  static writesFrom(output: OutputSnapshot, kind: OutputScene): boolean {
    return output.scenes.includes(kind);
  }

  /**
   * Whether `output` writes from the data a workspace hands it alone: it
   * takes input and has no provider (`from`). The dialog offers one only
   * when a workspace opened it with an input, as it has nothing to write
   * otherwise.
   */
  static writesFromInputAlone(output: OutputSnapshot): boolean {
    return output.input === true && output.from === undefined;
  }
}

/**
 * The view of an output with no view of its own: a form generated from its
 * typed-in options (`SchemaField`, the rows a custom feature's dialog
 * shows), each opening on the output's default and hidden under a format it
 * does not apply to. Export sends only what the user set, so an option left
 * alone is the output's own default.
 *
 * Two options are not in the form: a layer table, left to the table the
 * project saved for the output, and the options named in `shared` — the
 * dialog's own fields stand for them (the SVG stroke width).
 *
 * A package's output says first what it is and which package registers it
 * (`Nesting sheets, from @acme/nest`): its code is the package's, and the
 * dialog may offer it alone under a format, with no choice row naming it.
 */
export class OutputForm implements OutputView {
  readonly root: HTMLDivElement;
  private readonly fields: { field: SchemaField; option: OutputValueOption }[] = [];
  private args: Record<string, unknown> | undefined;

  constructor(output: OutputSnapshot, host: Pick<OutputViewHost, 'changed'>, shared: readonly string[] = []) {
    this.root = document.createElement('div');
    this.root.dataset.ref = 'output-form';
    this.root.dataset.output = output.id;
    this.root.className = 'hidden flex flex-col gap-3 text-xs';
    if (output.package !== undefined) {
      const source = document.createElement('div');
      source.dataset.ref = 'output-source';
      source.className = 'text-[11px] text-base-content/60';
      source.textContent = `${output.title}, from ${output.package}`;
      this.root.appendChild(source);
    }
    for (const [name, option] of Object.entries(output.options)) {
      if (ExportOutputs.isLayerTable(option) || shared.includes(name)) {
        continue;
      }
      const field = SchemaField.create(name, option as FeatureScalarParam);
      field.seed(option.default);
      // A file is written from values, not from the source's names: no row takes an expression.
      for (const toggle of field.row.querySelectorAll<HTMLElement>(`[data-role="expression-${name}"]`)) {
        toggle.classList.add('hidden');
      }
      field.onChange = () => host.changed();
      this.fields.push({ field, option });
      this.root.appendChild(field.row);
    }
  }

  open(args: Record<string, unknown> | undefined): void {
    this.args = args;
  }

  blocked(): string | null {
    return null;
  }

  setFormat(format: string): void {
    for (const { field, option } of this.fields) {
      field.setVisible(ExportOutputs.appliesTo(option, format));
    }
  }

  requests(format: string): OutputFileRequest[] | { error: string } {
    const options: Record<string, unknown> = {};
    for (const { field, option } of this.fields) {
      if (!field.dirty || !ExportOutputs.appliesTo(option, format)) {
        continue;
      }
      const read = field.read();
      if ('error' in read) {
        return { error: read.error };
      }
      if ('empty' in read) {
        continue;
      }
      const value = read.value;
      const numeric = option.type === 'number' || option.type === 'integer' || option.type === 'length' || option.type === 'angle';
      if ((numeric && typeof value !== 'number') || (value !== null && typeof value === 'object' && !Array.isArray(value))) {
        return { error: `${option.label}: type a value${numeric ? ', a number' : ''}.` };
      }
      options[field.name] = value;
    }
    return [{
      ...(this.args !== undefined ? { args: this.args } : {}),
      ...(Object.keys(options).length > 0 ? { options } : {}),
    }];
  }

  /** The values on screen for `format`; none while one of them cannot be read. */
  preview(format: string): { request: OutputFileRequest; note: string } | null {
    const requests = this.requests(format);
    return 'error' in requests ? null : { request: requests[0], note: '' };
  }
}
