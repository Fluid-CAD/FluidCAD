// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeliveryResult, DesktopFileFilter } from '../src/desktop';
import { ToolIndex } from '../src/ui/quick-find/tool-index';
import { CommandRegistry } from '../src/workspace/commands';
import {
  FRAME_API_VERSION, FRAME_CHANNEL, FRAME_DOCUMENT_NAME_MAX_CHARS, FRAME_EVENTS, FRAME_FILE_PATH_MAX_CHARS, FRAME_HANDLE_METHODS, FRAME_HELLO_TIMEOUT_MS,
  FRAME_HINT_MAX_CHARS, FRAME_MAX_ARGS_BYTES, FRAME_MAX_CLIPBOARD_BYTES, FRAME_MAX_DOCUMENT_BYTES, FRAME_MAX_FILE_BYTES, FRAME_MAX_FILE_FILTERS,
  FRAME_MAX_HIGHLIGHTS, FRAME_MAX_SAVE_BYTES, FRAME_MAX_MESSAGE_BYTES, FRAME_MAX_MODEL_ERRORS, FRAME_MAX_MODEL_PARAMS, FRAME_MAX_MODEL_QUERIES,
  FRAME_MAX_MODELS, FRAME_MAX_OUT_BYTES, FRAME_MAX_OUTPUT_INPUT_BYTES, FRAME_MAX_PENDING, FRAME_MAX_REQUESTS_PER_SECOND, FRAME_MAX_STATE_BYTES, FRAME_MAX_WAITING_MODELS,
  FRAME_MAX_PRINT_BYTES, FRAME_MESSAGE_MAX_CHARS, FRAME_METHODS, FRAME_PICTURE_MAX_SIDE, FRAME_PICTURE_MIN_SIDE, FRAME_VIEW_NAMES, FrameBridge, FrameJson, WORKSPACE_PERMISSIONS,
  FRAME_BATCH_PICTURE_MAX_SIDE, FRAME_FIT_MARGIN_MAX, FRAME_FIT_MARGIN_MIN, FRAME_ID_MAX_CHARS, FRAME_KEY_MAX_CHARS, FRAME_MAX_PICTURE_IDS, FRAME_MAX_PICTURES,
  type FrameTheme, type WorkspacePermission,
} from '../src/workspace/frame-bridge';
import { ModelBuilds, type ModelBuild, type ModelBuildRequest, type ModelPictureRenderer } from '../src/workspace/model-builds';
import { FrameThemes } from '../src/workspace/frame-theme';
import type { PrintOutcome, PrintRequest } from '../src/workspace/print-host';
import {
  FramedWorkspace, type FramedWorkspaceFileEntry, type FramedWorkspacePackageData, type FramedWorkspaceParameters, type FramedWorkspacePicture,
} from '../src/workspace/framed-workspace';
import { NAMED_VIEW_DIRECTIONS } from '../src/screenshot-view';
import type { WorkspaceData, WorkspaceHandle, WorkspaceSceneKind, WorkspaceSceneRender, WorkspaceSpec } from '../src/workspace/workspace';
import { WorkspaceHost } from '../src/workspace/workspace-host';
import { WorkspacePicks, type PartDescription, type PartPick, type PartPickRequest } from '../src/workspace/workspace-picks';

// A package's workspace (docs/workspace-panels-plan.md, 2.11, WP 5.3a): the
// host's title bar over a sandboxed frame on the package's own page, the
// page's requests coming in by the frame bridge and through one gate (WP
// 5.3b: the model, behind permissions). The workspace runs on a real workspace host,
// whose page (the selection, the engine's providers, the Export dialog, the
// model's light) is fakes that count their calls; the frame is jsdom's, whose window never
// loads the page: the page's side is played by messages dispatched from that
// window, and what the host says to it lands on a spy of its postMessage.

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: number) => clearTimeout(id);
});

const ICON = '<svg viewBox="0 0 24 24"></svg>';
const SHEETS: WorkspaceSpec = {
  id: '@acme/nest:sheets',
  title: 'Sheets',
  slot: 'split',
  commands: [
    { id: 'fit', title: 'Fit the sheet', icon: ICON },
    { id: 'grid', title: 'Show the grid', icon: ICON, toggle: true },
    { id: 'parts', title: 'Add parts', icon: ICON },
  ],
};
/** What the title bar button `parts` asks of the part picker (the manifest's `pick`). */
const PARTS_BUTTON = { multiple: true, hint: 'Parts to nest' };
/** What the user chooses in the part picker, unless a test says otherwise: a project part and a package's, as the page keeps them. */
const PICKED: PartPick[] = [
  { absPath: '/ws/parts/bracket.part.js', path: 'parts/bracket.part.js', exportName: 'bracket', kind: 'part', name: 'Bracket' },
  {
    absPath: '/lib/@acme/kit/0.1.0/spacer.part.js', path: '@acme/kit/spacer.part.js', exportName: 'spacer', kind: 'part', name: 'Spacer',
    package: { name: '@acme/kit', version: '0.1.0' },
  },
];
/** {@link PICKED} as a frame is told it. */
const PICKED_TOLD = [
  { path: 'parts/bracket.part.js', exportName: 'bracket', kind: 'part', name: 'Bracket' },
  { path: '@acme/kit/spacer.part.js', exportName: 'spacer', kind: 'part', name: 'Spacer' },
];
/** What the page describes a pick as. */
const DESCRIPTION: PartDescription = {
  unit: 'mm',
  parameters: [{ name: 'Length', value: 50, type: 'number', min: 10 }, { name: 'Holes', value: true, type: 'checkbox' }],
  configurations: [{ name: 'Long', values: { Length: 80 } }],
  thumbnail: 'data:image/png;base64,iVBORw0KGgo=',
};
/** A picture as the page draws one. */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
/** What a picture the page is asked for is about when the frame named nothing: the whole model. */
const WHOLE = { hide: [], focus: [], fitTo: null };
/**
 * The parameters of the model on screen as the page holds them: the page's
 * own shapes, with what a frame must never be told (where each declaration
 * was written, a global's expression, absolute paths).
 */
const PARAMETERS: FramedWorkspaceParameters = {
  file: '/ws/parts/bracket.fluid.js',
  kind: 'part',
  unit: 'mm',
  params: [
    {
      label: 'Length', kind: 'part', body: 'Bracket', defaultValue: 50, currentValue: 80, controlType: 'slider', min: 10, max: 200, step: 5,
      group: 'Size', description: 'Along the bend', configuredValue: 80,
      sourceLocation: { filePath: '/ws/parts/NEVER-source.fluid.js', line: 4, column: 2 },
      part: { filePath: '/ws/parts/NEVER-part.fluid.js', line: 2, column: 0 },
    },
    {
      label: 'Finish', kind: 'part', body: 'Bracket', defaultValue: 'raw', currentValue: 'anodised', controlType: 'select',
      options: [{ label: 'Raw', value: 'raw' }, { label: 'Anodised', value: 'anodised' }],
    },
    { label: 'Holes', kind: 'part', defaultValue: [1, 2], currentValue: [1, 2, 3], controlType: 'auto', multi: true },
    // A project parameter the render carried: told under globals, never here.
    { label: 'NEVER-global-row', kind: 'global', defaultValue: 1, currentValue: 1, controlType: 'number' },
  ] as FramedWorkspaceParameters['params'],
  configurations: {
    active: 'Long',
    names: ['Short', 'Long'],
    rows: { Short: { Length: 30 }, Long: { Length: 80, Finish: 'anodised' } },
    tables: [{ body: 'Bracket', names: ['Short', 'Long'], rows: { Short: { Length: 30 }, Long: { Length: 80, Finish: 'anodised' } } }],
    notice: 'NEVER-notice',
  },
  globals: {
    projectUnit: 'mm',
    files: [{
      file: '/ws/project.params.js',
      relPath: 'project.params.js',
      problems: ['NEVER-problem'],
      params: [
        {
          file: '/ws/project.params.js', relPath: 'project.params.js', name: 'wall', label: 'Wall', controlType: 'number', defaultValue: 2,
          value: 2.5, derived: false, numeric: true, min: 1, line: 3, column: 0, problems: ['NEVER-problem'],
        },
        {
          file: '/ws/project.params.js', relPath: 'project.params.js', name: 'gap', label: 'Gap', controlType: 'number', defaultValue: 5,
          value: 5, derived: true, expression: 'NEVER-expression * 2', numeric: true, line: 4, column: 0,
        },
      ],
    }],
  },
};
/** {@link PARAMETERS} as a frame is told it. */
const PARAMETERS_TOLD = {
  file: 'parts/bracket.fluid.js',
  kind: 'part',
  unit: 'mm',
  parameters: [
    { name: 'Length', body: 'Bracket', value: 80, default: 50, type: 'slider', min: 10, max: 200, step: 5, description: 'Along the bend', group: 'Size' },
    { name: 'Finish', body: 'Bracket', value: 'anodised', default: 'raw', type: 'select', options: [{ label: 'Raw', value: 'raw' }, { label: 'Anodised', value: 'anodised' }] },
    { name: 'Holes', body: null, value: [1, 2, 3], default: [1, 2], type: 'auto', multi: true },
  ],
  configuration: 'Long',
  configurations: [{ name: 'Short', values: { Length: 30 } }, { name: 'Long', values: { Length: 80, Finish: 'anodised' } }],
  globals: {
    unit: 'mm',
    parameters: [
      { file: 'project.params.js', name: 'Wall', identifier: 'wall', value: 2.5, type: 'number', derived: false, min: 1 },
      { file: 'project.params.js', name: 'Gap', identifier: 'gap', value: 5, type: 'number', derived: true },
    ],
  },
};
/** The materials table as `GET /api/materials` answers it, and as a frame is told it. */
const MATERIALS = [
  { id: 'fluidcad-steel-1020', name: 'Steel (AISI 1020)', density: 7.87, densityUnit: 'g/cm³', source: 'builtin' },
  { id: 'walnut', name: 'Walnut', density: 640, densityUnit: 'kg/m³', source: 'global' },
];
const URL = 'api/package-ui/@acme/nest/0.3.0/sheets.html';
const MEMORY_KEY = 'fluidcad.workspace:@acme/nest:sheets:/ws';
const DARK: FrameTheme = { name: 'fluidcad-dark', scheme: 'dark', vars: { '--color-base-100': '#1e1e1e' } };
const LIGHT: FrameTheme = { name: 'fluidcad-light', scheme: 'light', vars: { '--color-base-100': '#fafafa' } };

let host: WorkspaceHost;
let workspace: WorkspaceHandle<FramedWorkspace>;
/** What the host said to the frame, in order. */
let sent: any[];
let theme: FrameTheme;
let themeListeners: ((theme: FrameTheme) => void)[];

/** The page around the host: what the workspaces reach of the model, each call counted. */
let page: {
  /** The model file on screen, its scene's kind and the facts the engine told of it. */
  file: string | null;
  kind: WorkspaceSceneKind | null;
  facts: readonly string[] | null;
  selected: { shapeId: string; sub: { type: string; index: number }; instanceId?: string | null }[];
  selectionListeners: (() => void)[];
  /** What the engine answers a query with; a function is called with the query. */
  answer: unknown;
  queries: { id: string; args: unknown; signal: AbortSignal | undefined }[];
  outputs: { id: string; args: unknown; input?: unknown }[];
  /** The files handed the user (`deliver`) and what each came to (a function is called); the text copied, and what copying does (a function is called with it). */
  saves: { blob: Blob; name: string; filters: DesktopFileFilter[] }[];
  delivery: unknown;
  copies: string[];
  copying: unknown;
  /** The documents printed (`print`), each with the signal that ends it, and what each came to (a function is called with the request and the signal). */
  prints: { request: PrintRequest; signal: AbortSignal }[];
  printing: unknown;
  draws: unknown[][];
  selectionReads: number;
  selectionClears: number;
  subscriptions: number;
  picksStarted: number;
  picksEnded: number;
  /**
   * The package's two folders (`files.*`, WP D2): each file's text by its
   * path from the folder; every call the page was asked, in order, with
   * `done` once a write or a removal was made; whether writes wait until the
   * test lets each go; an error every call rejects with, while set.
   */
  files: { project: Record<string, string>; user: Record<string, string> };
  fileCalls: { op: 'list' | 'read' | 'write' | 'remove' | 'done'; scope: string; path: string }[];
  holdFileWrites: boolean;
  heldFileWrites: (() => void)[];
  fileFailure: unknown;
  /** The text of every document, by its absolute path; the reads and writes of them, in order. */
  documents: Record<string, string>;
  documentReads: string[];
  documentWrites: { absPath: string; text: string }[];
  /**
   * New documents (`documents.create`, WP D3): the package's own kinds by
   * plain id, with their suffixes; every file the page was asked to make,
   * the path it makes it at when not the one asked (a name taken), an error
   * it rejects with while set, and the tabs it opened.
   */
  kinds: Record<string, string>;
  creates: { path: string; text: string }[];
  createdAt: string | null;
  createFailure: unknown;
  openedTabs: { absPath: string; answers: number }[];
  /** The part picker: what each opening asked, the one on screen, what the user chooses, whether a test answers for the user, and the cancels. */
  pickRequests: PartPickRequest[];
  picker: { answer(picks: PartPick[] | null): void } | null;
  picked: PartPick[] | null;
  holdPicker: boolean;
  pickerCancels: number;
  /** The picks described, and what the page answers (a function is called with the pick). */
  describes: PartPick[];
  description: unknown;
  /** The files whose tab the page was asked to open, absolute, and what it answers (a function is called with the path). */
  opened: string[];
  openAnswer: unknown;
  /** What `model.resetPose` was handed, call by call, and what the page answers it. */
  resets: (readonly string[] | null)[];
  resetAnswer: 'reset' | 'none' | 'busy';
  /** The pictures of the model the page was asked to draw, and what it answers (a function is called with the request). */
  pictures: FramedWorkspacePicture[];
  png: unknown;
  /** How often the page was asked for the model's parameters, and what it answers (a function is called). */
  parameterReads: number;
  parameters: unknown;
  /** How often the page was asked for the materials table, and what it answers (a function is called). */
  materialReads: number;
  materials: unknown;
  /**
   * The page's off-screen model builds (a real {@link ModelBuilds} over a
   * fake server): every build the host asked of them, what was asked of a
   * build since (pictures, parameters, queries), the builds released; the
   * bodies the server was sent, what it answers a build with (a function
   * of the body: status and body), whether it holds every build until the
   * test answers it (`heldBuilds`), and what the named providers answered.
   */
  builds: ModelBuildRequest[];
  buildAsks: number;
  releases: number;
  posted: any[];
  buildAnswer: (body: any) => [number, unknown];
  holdBuilds: boolean;
  heldBuilds: (() => void)[];
  answers: unknown[];
};
/** How often the page was asked for anything a permission covers: of the model, and of the package's files. */
const modelTouches = () => page.queries.length + page.draws.length + page.selectionReads + page.selectionClears
  + page.subscriptions + page.picksStarted + page.picksEnded + page.pictures.length + page.parameterReads + page.materialReads + page.builds.length + page.buildAsks
  + page.fileCalls.length + page.creates.length + page.openedTabs.length;

/** The page's off-screen model builds, one for the page as in the app. */
let models: ModelBuilds;
let builtCount = 0;
/** What the route answers about a build that ran: every field it has, some no frame may be told. */
function builtAnswer(body: any, extra: Record<string, unknown> = {}): Record<string, unknown> {
  builtCount += 1;
  return {
    state: 'rendered',
    id: `00000000-0000-4000-8000-${String(builtCount).padStart(12, '0')}`,
    file: body.file.startsWith('/ws/') ? body.file.slice('/ws/'.length) : body.file,
    exportName: body.exportName ?? null,
    kind: 'part',
    unit: 'mm',
    facts: ['sheetMetal'],
    complete: true,
    configuration: body.configuration ?? 'Default',
    configurations: { active: body.configuration ?? 'Default', names: ['Long'], rows: { Long: { Length: 80 } } },
    params: [{ label: 'Length', kind: 'part', body: 'Bracket', defaultValue: 50, currentValue: body.params?.Length ?? 50, controlType: 'number', min: 10 }],
    unusedParams: [],
    exports: [{ exportName: body.exportName ?? 'bracket', kind: 'part', name: 'Bracket', rootId: 'root-1' }],
    bounds: { min: [0, 0, 0], max: [80, 40, 2] },
    solidCount: 1,
    durationMs: 42,
    errors: [],
    reads: ['helpers/sizes.js', body.file.startsWith('/ws/') ? body.file.slice('/ws/'.length) : body.file],
    ...extra,
  };
}
/** The route and its two reads, as the page's model builds fetch them. */
function modelServer(url: string, init: RequestInit = {}): Promise<Response> {
  const respond = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
  if ((init.method ?? 'GET') === 'POST' && url === 'api/model-builds') {
    const body = JSON.parse(String(init.body));
    page.posted.push(body);
    return new Promise((resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('The user aborted a request.', 'AbortError')));
      const answer = () => {
        const [status, json] = page.buildAnswer(body);
        resolve(respond(status, json));
      };
      if (page.holdBuilds) {
        page.heldBuilds.push(answer);
      } else {
        answer();
      }
    });
  }
  if (url.endsWith('/answers')) {
    return Promise.resolve(respond(200, { answers: page.answers }));
  }
  if (url.endsWith('/meshes')) {
    const id = url.split('/')[2];
    return Promise.resolve(respond(200, { id, file: '/ws/parts/bracket.part.js', sceneKind: 'part', unit: 'mm', objects: [{ id: 'root-1', sceneShapes: [], ownShapes: [] }] }));
  }
  return Promise.resolve(respond(404, { error: 'No such route' }));
}
/** A thumbnail renderer that draws nothing, and says which entry was called. */
const renderer = {
  render: vi.fn((_objects: unknown, _root: string, _options: unknown): string | null => PNG),
  renderScene: vi.fn((_objects: unknown, _options: unknown): string | null => PNG),
  renderAssembly: vi.fn((): string | null => PNG),
  dispose: vi.fn(),
};
/** Forget the calls counted so far. */
function forget(): void {
  page.queries = [];
  page.outputs = [];
  page.draws = [];
  page.selectionReads = 0;
  page.selectionClears = 0;
  page.subscriptions = 0;
  page.picksStarted = 0;
  page.picksEnded = 0;
  page.documentReads = [];
  page.documentWrites = [];
  page.fileCalls = [];
  page.creates = [];
  page.openedTabs = [];
  page.pickRequests = [];
  page.describes = [];
  page.opened = [];
  page.pickerCancels = 0;
  page.pictures = [];
  page.parameterReads = 0;
  page.materialReads = 0;
  page.builds = [];
  page.buildAsks = 0;
  page.releases = 0;
  page.posted = [];
}
const pickHint = () => document.querySelector<HTMLElement>('[data-ref="workspace-pick-hint"]');

const frame = () => workspace.surface.root.querySelector<HTMLIFrameElement>('[data-ref="frame"]');
const ref = <T extends HTMLElement>(name: string) => workspace.surface.root.querySelector<T>(`[data-ref="${name}"]`)!;
const hidden = (element: Element) => element.classList.contains('hidden');
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const envelope = (fields: object) => ({ channel: FRAME_CHANNEL, version: 1, ...fields });
const responses = () => sent.filter(message => message.type === 'response');
const events = (name: string) => sent.filter(message => message.type === 'event' && message.name === name);
const memory = () => JSON.parse(localStorage.getItem(MEMORY_KEY) ?? '{}');

/** A message as the frame's scripts send it, from `source`. */
function say(source: Window | null, data: unknown): void {
  window.dispatchEvent(new MessageEvent('message', { data, source }));
}

/** The document a tab opens the workspace on, in the tests that open it so. */
const JOB = '/ws/cuts/plate.job.json';
/** How a package's workspace is shown a document (`DocumentShowArgs`): paths from the project's root. */
const JOB_ARGS = { document: 'cuts/plate.job.json', subject: 'parts/bracket.fluid.js' };

/** The workspace opened by a document's tab, as the page opens it: beside the model, shown where the document is. */
function openOnDocument(absPath = JOB, args: unknown = JOB_ARGS): Window {
  host.openForDocument({ workspace: workspace.spec.id, subject: 'field' }, absPath, args);
  return listen();
}

/** The store the workspaces keep their frames' picks in, as the page lends one to all of them. */
let picks: WorkspacePicks;

/** The page of the test running now. */
const current = () => page;

/**
 * The package's two folders as the page lends them (`files.*`): files in
 * {@link page}'s `files`, each call counted. A read of a file not there is
 * refused as the store refuses it; while `fileFailure` is set, every call
 * rejects with it.
 */
function packageData(): FramedWorkspacePackageData {
  // The page of the test that made it: a write still under way when its test ends lands there, not in the next test's.
  const page = current();
  const fail = () => {
    if (page.fileFailure !== null) {
      throw page.fileFailure;
    }
  };
  return {
    list: async (scope, dir) => {
      page.fileCalls.push({ op: 'list', scope, path: dir });
      fail();
      const prefix = dir === '' ? '' : `${dir}/`;
      const folder = page.files[scope];
      const names = [...new Set(Object.keys(folder).filter(path => path.startsWith(prefix)).map(path => path.slice(prefix.length).split('/')[0]))];
      return names.sort().map((name): FramedWorkspaceFileEntry => {
        const path = `${prefix}${name}`;
        const dir = !Object.hasOwn(folder, path);
        return { path, size: dir ? 0 : folder[path].length, mtimeMs: 1700000000000, dir };
      });
    },
    read: async (scope, path, as) => {
      page.fileCalls.push({ op: 'read', scope, path });
      fail();
      const text = page.files[scope][path];
      if (text === undefined) {
        throw Object.assign(new Error(`There is no file ${path} in the package's folder.`), { code: 'not-found' });
      }
      const type = path.endsWith('.png') ? 'image/png' : 'application/json';
      return as === 'text' ? { type, text } : { type, base64: btoa(text) };
    },
    write: async (scope, path, content) => {
      page.fileCalls.push({ op: 'write', scope, path });
      await (page.holdFileWrites ? new Promise<void>(resolve => page.heldFileWrites.push(resolve)) : settle());
      fail();
      page.files[scope][path] = 'text' in content ? content.text : atob(content.base64);
      page.fileCalls.push({ op: 'done', scope, path });
    },
    remove: async (scope, path) => {
      page.fileCalls.push({ op: 'remove', scope, path });
      await settle();
      fail();
      if (!Object.hasOwn(page.files[scope], path)) {
        throw Object.assign(new Error(`There is no file ${path} in the package's folder.`), { code: 'not-found' });
      }
      delete page.files[scope][path];
      page.fileCalls.push({ op: 'done', scope, path });
    },
  };
}

/** Register the workspace with what it was granted. */
async function register(
  permissions: readonly WorkspacePermission[] = [],
  spec: WorkspaceSpec = SHEETS,
  options: { documents?: boolean; parts?: boolean; model?: boolean; out?: boolean; openModel?: boolean; resetPose?: boolean; data?: boolean; newDocuments?: boolean } = {},
): Promise<void> {
  const made = current();
  workspace = host.register(spec, FramedWorkspace.module({
    url: URL,
    permissions,
    // The ways out of the frame the page lends: a file handed the user, text copied, a document printed.
    ...(options.out === false ? {} : {
      deliver: async (blob: Blob, name: string, filters: DesktopFileFilter[]) => {
        page.saves.push({ blob, name, filters });
        return (typeof page.delivery === 'function' ? page.delivery() : page.delivery) as DeliveryResult;
      },
      copyText: async (text: string) => {
        page.copies.push(text);
        if (typeof page.copying === 'function') {
          await page.copying(text);
        }
      },
      print: async (request: PrintRequest, signal: AbortSignal) => {
        page.prints.push({ request, signal });
        return (typeof page.printing === 'function' ? page.printing(request, signal) : page.printing) as PrintOutcome;
      },
    }),
    ...(options.data === false ? {} : { data: packageData() }),
    ...(options.newDocuments === false ? {} : {
      newDocuments: {
        suffixOf: (id: string) => (Object.hasOwn(made.kinds, id) ? made.kinds[id] : null),
        create: async (path: string, text: string) => {
          made.creates.push({ path, text });
          await settle();
          if (made.createFailure !== null) {
            throw made.createFailure;
          }
          const at = made.createdAt ?? path;
          made.documents[`/ws/${at}`] = text;
          return { path: at, absPath: `/ws/${at}` };
        },
        // With how many answers the frame had been sent: the tab opens after the answer.
        open: (absPath: string) => void made.openedTabs.push({ absPath, answers: responses().length }),
      },
    }),
    ...(options.parts === false ? {} : {
      parts: {
        picking: () => page.picker !== null,
        pick: (request: PartPickRequest) => {
          page.pickRequests.push(request);
          let resolve!: (picks: PartPick[] | null) => void;
          const result = new Promise<PartPick[] | null>((done) => {
            resolve = done;
          });
          const picker = {
            answer: (chosen: PartPick[] | null) => {
              if (page.picker === picker) {
                page.picker = null;
              }
              resolve(chosen);
            },
          };
          page.picker = picker;
          if (!page.holdPicker) {
            picker.answer(page.picked);
          }
          return {
            result,
            cancel: () => {
              page.pickerCancels += 1;
              picker.answer(null);
            },
          };
        },
        describe: async (pick: PartPick) => {
          page.describes.push(pick);
          const answer = typeof page.description === 'function' ? page.description(pick) : page.description;
          return answer as PartDescription;
        },
      },
    }),
    picks,
    ...(options.openModel === false ? {} : {
      openModel: async (absPath: string) => {
        page.opened.push(absPath);
        if (typeof page.openAnswer === 'function') {
          await page.openAnswer(absPath);
        }
      },
    }),
    ...(options.resetPose === false ? {} : {
      resetPose: (instances: readonly string[] | null) => {
        page.resets.push(instances);
        return page.resetAnswer;
      },
    }),
    pickButtons: { parts: PARTS_BUTTON },
    ...(options.model === false ? {} : {
      model: {
        picture: async (request: FramedWorkspacePicture) => {
          page.pictures.push(request);
          return (typeof page.png === 'function' ? page.png(request) : page.png) as string;
        },
        parameters: async () => {
          page.parameterReads += 1;
          return (typeof page.parameters === 'function' ? page.parameters() : page.parameters) as FramedWorkspaceParameters;
        },
        materials: async () => {
          page.materialReads += 1;
          return (typeof page.materials === 'function' ? page.materials() : page.materials) as unknown[];
        },
      },
    }),
    ...(options.documents === false ? {} : {
      documents: {
        read: async (absPath: string) => {
          page.documentReads.push(absPath);
          const text = page.documents[absPath];
          if (text === undefined) {
            throw new Error('The file is not there.');
          }
          return text;
        },
        write: async (absPath: string, text: string) => {
          await settle();
          page.documentWrites.push({ absPath, text });
          page.documents[absPath] = text;
        },
      },
    }),
    relativePath: absPath => (absPath.startsWith('/ws/') ? absPath.slice('/ws/'.length) : null),
    sceneFile: () => page.file,
    sceneKind: () => page.kind,
    sceneFacts: () => page.facts,
    theme: {
      read: () => theme,
      observe: (listener) => {
        themeListeners.push(listener);
        return () => {
          themeListeners = themeListeners.filter(other => other !== listener);
        };
      },
    },
  }));
  // The remembered state is read once the project is known.
  await settle();
}

/** Open the workspace and listen to what the host says to its frame: answers the frame's window. */
function open(args?: unknown): Window {
  workspace.open(args);
  return listen();
}

/** Record what the host says to the frame on screen. */
function listen(): Window {
  const own = frame()!.contentWindow!;
  sent = [];
  vi.spyOn(own, 'postMessage').mockImplementation(((data: unknown, target: unknown) => {
    expect(target).toBe('*');
    sent.push(data);
  }) as typeof own.postMessage);
  return own;
}

/** The frame's client starts: answers the token of the `init` it was sent. */
function hello(own: Window): string {
  say(own, envelope({ type: 'hello', api: 1 }));
  return sent.find(message => message.type === 'init').token;
}

let ids = 0;
/** A request from the frame; answers its id. */
function request(own: Window, token: string, method: string, params?: unknown): number {
  const id = ++ids;
  say(own, envelope({ type: 'request', id, token, method, ...(params === undefined ? {} : { params }) }));
  return id;
}

/** The one response to request `id`. */
function responseTo(id: number): any {
  const found = responses().filter(response => response.id === id);
  expect(found).toHaveLength(1);
  return found[0];
}

beforeEach(async () => {
  sent = [];
  ids = 0;
  theme = DARK;
  themeListeners = [];
  document.body.innerHTML = '';
  localStorage.clear();
  const container = document.createElement('div');
  const scene = document.createElement('div');
  container.appendChild(scene);
  document.body.appendChild(container);
  page = {
    file: '/ws/parts/bracket.fluid.js', kind: 'part', facts: ['sheetMetal'], selected: [], selectionListeners: [], answer: null,
    queries: [], outputs: [], saves: [], delivery: 'saved', copies: [], copying: null, prints: [], printing: 'printed', draws: [], selectionReads: 0, selectionClears: 0, subscriptions: 0, picksStarted: 0, picksEnded: 0,
    files: {
      project: { 'quotes/old.json': '{"total":1}', 'quotes/desk.json': '{"total":2}' },
      user: { 'materials.json': '{"pom":"FILES-SECRET-material"}', 'thumbs/desk.png': 'PNG-bytes' },
    },
    fileCalls: [], holdFileWrites: false, heldFileWrites: [], fileFailure: null,
    documents: { [JOB]: '{"model":"../parts/bracket.fluid.js"}' }, documentReads: [], documentWrites: [],
    kinds: { quote: '.quote.json', cut: '.cut.js' }, creates: [], createdAt: null, createFailure: null, openedTabs: [],
    pickRequests: [], picker: null, picked: PICKED, holdPicker: false, pickerCancels: 0, describes: [], description: DESCRIPTION,
    opened: [], openAnswer: null,
    resets: [], resetAnswer: 'reset',
    pictures: [], png: PNG, parameterReads: 0, parameters: PARAMETERS, materialReads: 0, materials: MATERIALS,
    builds: [], buildAsks: 0, releases: 0, posted: [], buildAnswer: body => [200, builtAnswer(body)], holdBuilds: false, heldBuilds: [],
    answers: [{ provider: 'flat-patterns', value: [{ partName: 'Bracket', bends: 2 }] }],
  };
  picks = new WorkspacePicks();
  builtCount = 0;
  vi.stubGlobal('fetch', vi.fn(modelServer));
  for (const draw of [renderer.render, renderer.renderScene, renderer.renderAssembly]) {
    draw.mockClear();
  }
  models = new ModelBuilds({ renderer: () => renderer as unknown as ModelPictureRenderer });
  host = new WorkspaceHost({
    container,
    scene,
    highlight: { draw: entries => void page.draws.push([...entries]) },
    sceneKind: () => page.kind,
    sceneFacts: () => page.facts,
    projectKey: async () => '/ws',
    commands: new CommandRegistry({ index: new ToolIndex() }),
    filePath: () => page.file,
    selection: {
      selection: () => {
        page.selectionReads += 1;
        return page.selected;
      },
      addSelectionListener: (listener) => {
        page.subscriptions += 1;
        page.selectionListeners.push(listener);
        return () => {
          page.selectionListeners = page.selectionListeners.filter(other => other !== listener);
        };
      },
      clearSelection: () => {
        page.selectionClears += 1;
      },
    },
    query: (async (id: string, args?: unknown, signal?: AbortSignal) => {
      page.queries.push({ id, args, signal });
      return typeof page.answer === 'function' ? page.answer(id, args, signal) : page.answer;
    }) as WorkspaceData['query'],
    openOutput: (id, args, input) => void page.outputs.push({ id, args, ...(input !== undefined ? { input } : {}) }),
    // The page's one line of off-screen builds, every call counted.
    models: {
      build: (request, options) => {
        page.builds.push(request);
        return models.build(request, options);
      },
      picture: (build, options, signal) => {
        page.buildAsks += 1;
        return models.picture(build, options, signal);
      },
      parameters: (build) => {
        page.buildAsks += 1;
        return models.parameters(build);
      },
      query: ((build: ModelBuild, id: string, args?: unknown, signal?: AbortSignal) => {
        page.buildAsks += 1;
        return models.query(build, id, args, signal);
      }) as ModelBuilds['query'],
      release: (build) => {
        page.releases += 1;
        models.release(build);
      },
    },
  });
  // Every pick a workspace starts and ends is counted.
  const startPick = host.startPick.bind(host);
  vi.spyOn(host, 'startPick').mockImplementation((entry, request) => {
    page.picksStarted += 1;
    const session = startPick(entry, request);
    return {
      end: () => {
        page.picksEnded += 1;
        session.end();
      },
    };
  });
  await register();
});

afterEach(() => {
  // A pick left armed would keep the host's Esc listener on the window, for the tests after this file too.
  while (host.isPicking) {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('FramedWorkspace: the frame', () => {
  it('builds a sandboxed frame on the workspace\'s page only while the workspace is open: scripts and forms, no same origin, no referrer, never srcdoc', () => {
    expect(frame()).toBeNull();
    open();
    const built = frame()!;
    expect(built.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(built.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(built.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(built.getAttribute('src')).toBe(URL);
    expect(built.hasAttribute('srcdoc')).toBe(false);
    expect(built.title).toBe('Sheets');
    // The frame is the body only: the title bar and its buttons are the host's.
    expect(workspace.surface.body.contains(built)).toBe(true);
    expect(workspace.surface.header.contains(built)).toBe(false);
    expect(workspace.instance.frame).toBe(built);
  });

  it('says nothing to the frame before its hello', async () => {
    open({ part: 'p1' });
    workspace.instance.onLayout({ stacked: true });
    workspace.instance.onStateRestored();
    themeListeners.forEach(listener => listener(LIGHT));
    ref<HTMLButtonElement>('fit').click();
    workspace.open({ part: 'p2' });
    await settle();
    expect(sent).toEqual([]);
  });

  it('closing the workspace removes the frame, and nothing more is said to it or heard from it', () => {
    const own = open();
    const token = hello(own);
    sent = [];
    workspace.setOpen(false);
    expect(frame()).toBeNull();
    expect(workspace.instance.frame).toBeNull();
    expect(themeListeners).toEqual([]);
    request(own, token, 'state.set', { key: 'a', value: 1 });
    say(own, envelope({ type: 'hello', api: 1 }));
    workspace.instance.onLayout({ stacked: true });
    expect(sent).toEqual([]);
    expect(memory().state?.frame).toBeUndefined();
    // Opened again: a new frame, a new token, and the old token opens nothing.
    const again = open();
    const next = hello(again);
    expect(next).not.toBe(token);
    request(again, token, 'workspace.close');
    expect(responses()).toEqual([]);
    expect(workspace.isOpen).toBe(true);
  });

  it('disposing the workspace removes the frame', () => {
    open();
    workspace.dispose();
    expect(document.querySelector('[data-ref="frame"]')).toBeNull();
    expect(themeListeners).toEqual([]);
  });
});

describe('FramedWorkspace: the handshake', () => {
  it('answers hello with init: a token, the workspace, the permissions, the theme, the layout, the state, the session values and the show arguments', async () => {
    localStorage.setItem(MEMORY_KEY, JSON.stringify({ open: false, ratio: 0.5, stackedRatio: 0.5, state: { frame: { fold: true } } }));
    workspace.dispose();
    await register(['selection', 'scene:read', 'network' as WorkspacePermission]);
    const own = open({ command: 'nest', args: { sheet: 2 } });
    workspace.instance.onLayout({ stacked: true, maximized: true });
    say(own, envelope({ type: 'hello', api: 1 }));
    expect(sent).toHaveLength(1);
    const [init] = sent;
    expect(init).toEqual({
      channel: FRAME_CHANNEL,
      version: 1,
      type: 'init',
      api: FRAME_API_VERSION,
      token: init.token,
      workspace: { id: '@acme/nest:sheets', title: 'Sheets' },
      // Only the permissions there are, in the table's order.
      permissions: ['scene:read', 'selection'],
      theme: DARK,
      layout: { stacked: true, maximized: true },
      state: { fold: true },
      sessionValues: {},
      show: { args: { command: 'nest', args: { sheet: 2 } } },
      // Nothing rendered yet.
      scene: null,
    });
    expect(init.token).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('answers a hello that says a newer workspace API with init all the same, logged: a page and an engine of different builds', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const own = open();
      say(own, envelope({ type: 'hello', api: FRAME_API_VERSION + 1 }));
      expect(sent.map(message => [message.type, message.api])).toEqual([['init', FRAME_API_VERSION]]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain(`says workspace API ${FRAME_API_VERSION + 1}, newer than this page's ${FRAME_API_VERSION}`);
      // It works as any other: its requests are answered.
      const id = request(own, sent[0].token, 'state.set', { key: 'fold', value: true });
      expect(responseTo(id)).toMatchObject({ ok: true });

      // The page's own version says nothing.
      warn.mockClear();
      workspace.dispose();
      await register();
      hello(open());
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('hands the frame show arguments only as plain JSON', () => {
    const own = open({ run: () => 'not data' });
    hello(own);
    expect(sent[0].show).toEqual({ args: null });
  });

  it('takes a second hello for the document replaced: the frame comes down and a notice offers the page again', () => {
    const own = open();
    const token = hello(own);
    expect(hidden(ref('left'))).toBe(true);
    sent = [];
    say(own, envelope({ type: 'hello', api: 1 }));
    expect(frame()).toBeNull();
    expect(hidden(ref('left'))).toBe(false);
    // No second init, and the first token is dead with the frame.
    request(own, token, 'state.set', { key: 'a', value: 1 });
    expect(sent).toEqual([]);
    // Reload builds a new frame, which starts over.
    ref<HTMLButtonElement>('left-reload').click();
    expect(hidden(ref('left'))).toBe(true);
    expect(hello(listen())).not.toBe(token);
  });

  it('takes a second load of the frame for the document replaced', () => {
    const own = open();
    hello(own);
    const built = frame()!;
    built.dispatchEvent(new Event('load'));
    expect(frame()).toBe(built);
    built.dispatchEvent(new Event('load'));
    expect(frame()).toBeNull();
    expect(hidden(ref('left'))).toBe(false);
  });

  it('shows "The workspace did not start", with Reload, when no hello comes in time', () => {
    vi.useFakeTimers();
    const own = open();
    vi.advanceTimersByTime(FRAME_HELLO_TIMEOUT_MS - 1);
    expect(frame()).not.toBeNull();
    expect(hidden(ref('stalled'))).toBe(true);
    vi.advanceTimersByTime(1);
    expect(frame()).toBeNull();
    expect(hidden(ref('stalled'))).toBe(false);
    expect(ref('stalled').textContent).toContain('The workspace did not start');
    // A hello that comes too late is from a frame that is gone.
    say(own, envelope({ type: 'hello', api: 1 }));
    expect(sent).toEqual([]);
    ref<HTMLButtonElement>('stalled-reload').click();
    expect(hidden(ref('stalled'))).toBe(true);
    const again = listen();
    hello(again);
    vi.advanceTimersByTime(FRAME_HELLO_TIMEOUT_MS * 2);
    // A frame that said hello is left alone.
    expect(frame()).not.toBeNull();
    expect(hidden(ref('stalled'))).toBe(true);
  });

  it('ignores a message from another window, the page itself and nobody', () => {
    const own = open();
    const other = document.createElement('iframe');
    document.body.appendChild(other);
    for (const source of [other.contentWindow, window, null]) {
      say(source, envelope({ type: 'hello', api: 1 }));
    }
    expect(sent).toEqual([]);
    const token = hello(own);
    sent = [];
    for (const source of [other.contentWindow, window, null]) {
      say(source, envelope({ type: 'request', id: 1, token, method: 'workspace.close' }));
      say(source, envelope({ type: 'hello', api: 1 }));
      say(source, envelope({ type: 'error', message: 'forged' }));
    }
    expect(sent).toEqual([]);
    expect(workspace.isOpen).toBe(true);
    expect(frame()).not.toBeNull();
    expect(hidden(ref('errors'))).toBe(true);
  });
});

describe('FramedWorkspace: requests', () => {
  it('drops a request with the wrong token, with no answer', () => {
    const own = open();
    const token = hello(own);
    sent = [];
    for (const wrong of ['', 'nope', `${token}x`, token.toUpperCase(), 7, null, undefined, { token }]) {
      say(own, envelope({ type: 'request', id: 1, token: wrong, method: 'workspace.close' }));
    }
    expect(sent).toEqual([]);
    expect(workspace.isOpen).toBe(true);
  });

  it('drops a request made before hello', () => {
    const own = open();
    say(own, envelope({ type: 'request', id: 1, token: 'guess', method: 'workspace.close' }));
    expect(sent).toEqual([]);
    expect(workspace.isOpen).toBe(true);
  });

  it('workspace.close answers, then closes the workspace', () => {
    const own = open();
    const token = hello(own);
    const id = request(own, token, 'workspace.close');
    expect(responseTo(id)).toMatchObject({ ok: true, result: null });
    expect(workspace.isOpen).toBe(false);
    expect(frame()).toBeNull();
  });

  it('state.set keeps the value in the host\'s memory for the project, and the next frame is handed it', () => {
    const own = open();
    const token = hello(own);
    expect(responseTo(request(own, token, 'state.set', { key: 'fold', value: true }))).toMatchObject({ ok: true });
    expect(responseTo(request(own, token, 'state.set', { key: 'sheet', value: { w: 1200, tags: ['a', null] } }))).toMatchObject({ ok: true });
    expect(memory().state).toEqual({ frame: { fold: true, sheet: { w: 1200, tags: ['a', null] } } });
    workspace.setOpen(false);
    hello(open());
    expect(sent[0].state).toEqual({ fold: true, sheet: { w: 1200, tags: ['a', null] } });
  });

  it('session.set keeps the value for the model file on screen, in memory only', () => {
    const own = open();
    const token = hello(own);
    expect(responseTo(request(own, token, 'session.set', { key: 'zoom', value: 2 }))).toMatchObject({ ok: true });
    expect(workspace.session().get('frame', null)).toEqual({ zoom: 2 });
    expect(memory().state?.frame).toBeUndefined();
    workspace.setOpen(false);
    hello(open());
    expect(sent[0].sessionValues).toEqual({ zoom: 2 });
  });

  it('command.set presses and hides a declared button', () => {
    const own = open();
    const token = hello(own);
    const grid = ref<HTMLButtonElement>('grid');
    expect(responseTo(request(own, token, 'command.set', { id: 'grid', pressed: true }))).toMatchObject({ ok: true });
    expect(grid.getAttribute('aria-pressed')).toBe('true');
    expect(hidden(grid)).toBe(false);
    expect(responseTo(request(own, token, 'command.set', { id: 'grid', pressed: false, hidden: true }))).toMatchObject({ ok: true });
    expect(grid.getAttribute('aria-pressed')).toBe('false');
    expect(hidden(grid)).toBe(true);
    expect(responseTo(request(own, token, 'command.set', { id: 'grid', hidden: false }))).toMatchObject({ ok: true });
    expect(hidden(grid)).toBe(false);
  });

  it('puts the buttons back as declared when the frame comes down: how they looked was that page\'s doing', () => {
    const own = open();
    const token = hello(own);
    request(own, token, 'command.set', { id: 'grid', pressed: true });
    request(own, token, 'command.set', { id: 'fit', hidden: true });
    expect(hidden(ref('fit'))).toBe(true);
    workspace.setOpen(false);
    expect(ref('grid').getAttribute('aria-pressed')).toBe('false');
    expect(hidden(ref('fit'))).toBe(false);
  });

  it('draws a button declared hidden hidden, before any page says, until command.set shows it; each new page starts with it hidden again', async () => {
    workspace.dispose();
    await register([], { ...SHEETS, commands: [...SHEETS.commands!, { id: 'shown', title: 'On screen', icon: ICON, hidden: true }] });
    // In the title bar from the start, hidden: it never shows before the page has said.
    expect(hidden(ref('shown'))).toBe(true);
    const own = open();
    expect(hidden(ref('shown'))).toBe(true);
    const token = hello(own);
    expect(hidden(ref('shown'))).toBe(true);
    expect(responseTo(request(own, token, 'command.set', { id: 'shown', hidden: false }))).toMatchObject({ ok: true });
    expect(hidden(ref('shown'))).toBe(false);
    // The others are as declared: shown.
    expect(hidden(ref('fit'))).toBe(false);
    // A new page (the workspace closed and opened, or reloaded) starts with it hidden, as declared.
    workspace.setOpen(false);
    expect(hidden(ref('shown'))).toBe(true);
    expect(hidden(ref('fit'))).toBe(false);
    hello(open());
    expect(hidden(ref('shown'))).toBe(true);
  });

  it('draws a button\'s label beside its icon when it asks to show it, as text; one that does not ask is its icon alone', async () => {
    workspace.dispose();
    await register([], {
      ...SHEETS,
      commands: [
        { id: 'fit', title: 'Fit the sheet', label: 'Fit', icon: ICON },
        { id: 'pick', title: 'Pick the parts to nest', label: '<b>Pick</b>', icon: ICON, showLabel: true },
      ],
    });
    const label = ref('pick').querySelector<HTMLElement>('[data-ref="label"]')!;
    expect(label.textContent).toBe('<b>Pick</b>');
    expect(label.querySelector('b')).toBeNull();
    expect(ref('pick').title).toBe('Pick the parts to nest');
    expect(ref('fit').querySelector('[data-ref="label"]')).toBeNull();
    expect(ref('fit').textContent).toBe('');
  });

  it('answers bad-params for a shape a method does not read, and does nothing', () => {
    const own = open();
    const token = hello(own);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const bad: [string, unknown][] = [
      ['workspace.close', { now: true }],
      ['command.set', undefined],
      ['command.set', 'grid'],
      ['command.set', { id: 'nope', pressed: true }],
      ['command.set', { id: 7 }],
      ['command.set', { id: 'grid', pressed: 'yes' }],
      ['command.set', { id: 'grid', hidden: 1 }],
      ['command.set', { id: 'grid', pressed: true, html: '<b>x</b>' }],
      ['state.set', undefined],
      ['state.set', ['fold', true]],
      ['state.set', { key: 'fold' }],
      ['state.set', { key: '', value: 1 }],
      ['state.set', { key: 7, value: 1 }],
      ['state.set', { key: 'k'.repeat(129), value: 1 }],
      ['state.set', { key: 'fold', value: 1, more: 2 }],
      ['state.set', { key: 'fold', value: new Map([['a', 1]]) }],
      ['state.set', { key: 'fold', value: new Date(0) }],
      ['state.set', { key: 'fold', value: 10n }],
      ['state.set', { key: 'fold', value: Number.NaN }],
      ['state.set', { key: 'fold', value: cyclic }],
      ['state.set', { key: 'fold', value: JSON.parse('{"__proto__":{"polluted":true}}') }],
      ['state.set', JSON.parse('{"key":"__proto__","value":{"polluted":true}}')],
      ['state.set', { key: 'big', value: 'x'.repeat(FRAME_MAX_STATE_BYTES) }],
      ['state.set', { key: 'huge', value: 'x'.repeat(FRAME_MAX_MESSAGE_BYTES + 1) }],
      ['session.set', { key: 'zoom' }],
      ['session.set', { key: 'big', value: 'x'.repeat(FRAME_MAX_STATE_BYTES) }],
    ];
    for (const [at, [method, params]] of bad.entries()) {
      const response = responseTo(request(own, token, method, params));
      expect(response, `${method}, row ${at}`).toMatchObject({ ok: false, error: { code: 'bad-params' } });
      expect(typeof response.error.message).toBe('string');
    }
    expect(workspace.isOpen).toBe(true);
    expect(memory().state?.frame).toBeUndefined();
    expect(workspace.session().get('frame', null)).toBeNull();
    expect(ref('grid').getAttribute('aria-pressed')).not.toBe('true');
    expect(({} as any).polluted).toBeUndefined();
  });

  it('answers unknown-method for a method that is not in the table, a name of Object\'s prototype included', () => {
    const own = open();
    const token = hello(own);
    for (const method of ['workspace.open', 'eval', 'constructor', 'toString', '__proto__', 'hasOwnProperty', 'state.get']) {
      expect(responseTo(request(own, token, method, {})), method).toMatchObject({ ok: false, error: { code: 'unknown-method' } });
    }
    // A row of the table with no handler is refused the same, past its permission.
    const handler = FramedWorkspace.HANDLERS['outputs.open'];
    delete FramedWorkspace.HANDLERS['outputs.open'];
    try {
      expect(responseTo(request(own, token, 'outputs.open', { id: 'flat-pattern' }))).toMatchObject({ ok: false, error: { code: 'unknown-method' } });
    } finally {
      FramedWorkspace.HANDLERS['outputs.open'] = handler;
    }
    // A method name too long to be one is no request at all.
    sent = [];
    request(own, token, 'm'.repeat(65));
    say(own, envelope({ type: 'request', id: 1.5, token, method: 'workspace.close' }));
    say(own, envelope({ type: 'request', id: '1', token, method: 'workspace.close' }));
    say(own, envelope({ type: 'request', id: 1, token, method: 7 }));
    expect(sent).toEqual([]);
    expect(workspace.isOpen).toBe(true);
  });

  it('answers denied for every method whose permission the workspace was not granted', () => {
    const own = open();
    const token = hello(own);
    const gated = Object.entries(FRAME_METHODS).filter(([, gate]) => gate.permission !== null);
    expect(gated.length).toBeGreaterThan(0);
    for (const [method] of gated) {
      expect(responseTo(request(own, token, method, {})), method).toMatchObject({ ok: false, error: { code: 'denied' } });
    }
  });

  it('lets a granted method through the gate, and only that permission\'s', async () => {
    workspace.dispose();
    await register(['scene:read']);
    const own = open();
    const token = hello(own);
    const asked = request(own, token, 'data.query', { provider: 'flat' });
    await settle();
    expect(responseTo(asked)).toMatchObject({ ok: true, result: null });
    expect(responseTo(request(own, token, 'selection.get'))).toMatchObject({ ok: false, error: { code: 'denied' } });
  });

  it(`answers busy to the request after ${FRAME_MAX_PENDING} that wait for an answer, and answers again once one is done`, async () => {
    const waiting: (() => void)[] = [];
    vi.spyOn(FramedWorkspace.HANDLERS, 'state.set').mockImplementation(() => new Promise((resolve) => {
      waiting.push(() => resolve({}));
    }));
    const own = open();
    const token = hello(own);
    const held: number[] = [];
    for (let n = 0; n < FRAME_MAX_PENDING; n++) {
      held.push(request(own, token, 'state.set', { key: 'a', value: n }));
    }
    expect(responses()).toEqual([]);
    const over = request(own, token, 'state.set', { key: 'a', value: 'over' });
    expect(responseTo(over)).toMatchObject({ ok: false, error: { code: 'busy' } });
    expect(waiting).toHaveLength(FRAME_MAX_PENDING);
    // A method answered at once is refused too while the frame is over its limit.
    expect(responseTo(request(own, token, 'command.set', { id: 'grid', pressed: true }))).toMatchObject({ ok: false, error: { code: 'busy' } });
    waiting[0]();
    await settle();
    expect(responseTo(held[0])).toMatchObject({ ok: true, result: null });
    expect(responseTo(request(own, token, 'command.set', { id: 'grid', pressed: true }))).toMatchObject({ ok: true });
    // Every request that waited gets its one answer.
    waiting.slice(1).forEach(finish => finish());
    await settle();
    for (const id of held) {
      expect(responseTo(id)).toMatchObject({ ok: true });
    }
  });

  it(`answers busy past ${FRAME_MAX_REQUESTS_PER_SECOND} requests in a second`, () => {
    let now = 5000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const own = open();
    const token = hello(own);
    let last = 0;
    for (let n = 0; n < FRAME_MAX_REQUESTS_PER_SECOND; n++) {
      last = request(own, token, 'command.set', { id: 'grid', pressed: n % 2 === 0 });
    }
    expect(responseTo(last)).toMatchObject({ ok: true });
    expect(responseTo(request(own, token, 'command.set', { id: 'grid', pressed: true }))).toMatchObject({ ok: false, error: { code: 'busy' } });
    now += 1000;
    expect(responseTo(request(own, token, 'command.set', { id: 'grid', pressed: true }))).toMatchObject({ ok: true });
  });

  it('answers failed when a handler throws, and the request after it is still answered', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(FramedWorkspace.HANDLERS, 'state.set').mockImplementationOnce(() => {
      throw new Error('a secret of the host');
    });
    const own = open();
    const token = hello(own);
    const response = responseTo(request(own, token, 'state.set', { key: 'a', value: 1 }));
    expect(response).toMatchObject({ ok: false, error: { code: 'failed' } });
    expect(response.error.message).not.toContain('secret');
    expect(responseTo(request(own, token, 'state.set', { key: 'a', value: 1 }))).toMatchObject({ ok: true });
  });

  it('gives an answer that arrives after the frame is gone to nobody', async () => {
    let finish: () => void = () => {};
    vi.spyOn(FramedWorkspace.HANDLERS, 'state.set').mockImplementation(() => new Promise((resolve) => {
      finish = () => resolve({});
    }));
    const own = open();
    request(own, hello(own), 'state.set', { key: 'a', value: 1 });
    workspace.setOpen(false);
    const again = open();
    hello(again);
    sent = [];
    finish();
    await settle();
    expect(sent).toEqual([]);
  });
});

describe('FramedWorkspace: events', () => {
  it('a title bar button pressed reaches the frame as command', () => {
    hello(open());
    ref<HTMLButtonElement>('fit').click();
    ref<HTMLButtonElement>('grid').click();
    expect(events('command')).toEqual([
      envelope({ type: 'event', name: 'command', data: { id: 'fit' } }),
      envelope({ type: 'event', name: 'command', data: { id: 'grid' } }),
    ]);
  });

  it('a theme change reaches the frame as theme, with only the theme\'s three fields', () => {
    hello(open());
    themeListeners.forEach(listener => listener({ ...LIGHT, extra: 'no', vars: { ...LIGHT.vars, color: 'red', '--n': 7 } } as unknown as FrameTheme));
    expect(events('theme')).toEqual([envelope({ type: 'event', name: 'theme', data: LIGHT })]);
  });

  it('an open workspace shown again, a new layout and the restored state reach the frame', () => {
    const own = open({ sheet: 1 });
    const token = hello(own);
    workspace.open({ sheet: 2 });
    expect(frame()!.contentWindow).toBe(own);
    expect(events('show')).toEqual([envelope({ type: 'event', name: 'show', data: { args: { sheet: 2 } } })]);
    workspace.instance.onLayout({ stacked: true, maximized: false });
    expect(events('layout')).toEqual([envelope({ type: 'event', name: 'layout', data: { stacked: true, maximized: false } })]);
    // The host's maximize button pressed: the frame hears only how it is seated now.
    workspace.instance.onLayout({ stacked: true, maximized: true });
    expect(events('layout')).toEqual([
      envelope({ type: 'event', name: 'layout', data: { stacked: true, maximized: false } }),
      envelope({ type: 'event', name: 'layout', data: { stacked: true, maximized: true } }),
    ]);
    request(own, token, 'state.set', { key: 'fold', value: true });
    workspace.instance.onStateRestored();
    expect(events('state')).toEqual([envelope({ type: 'event', name: 'state', data: { state: { fold: true } } })]);
  });

  it('never sends an event that is not in the table, nor one whose permission was not granted', async () => {
    hello(open());
    const tell = (name: string) => (workspace.instance as any).tell(name, { any: 'thing' });
    for (const [name, gate] of Object.entries(FRAME_EVENTS)) {
      sent = [];
      tell(name);
      expect(sent.length, name).toBe(gate.permission === null ? 1 : 0);
    }
    sent = [];
    for (const name of ['init', 'response', 'constructor', '__proto__', 'made-up']) {
      tell(name);
    }
    expect(sent).toEqual([]);
    // With the permission, its events go.
    workspace.dispose();
    await register(['selection']);
    hello(open());
    for (const [name, gate] of Object.entries(FRAME_EVENTS)) {
      sent = [];
      tell(name);
      expect(sent.length, name).toBe(gate.permission === null || gate.permission === 'selection' ? 1 : 0);
    }
  });
});

// ---------------------------------------------------------------------------
// The model, behind permissions (WP 5.3b)
// ---------------------------------------------------------------------------

/** A render with everything a row carries that a frame must never see. */
const RENDER: WorkspaceSceneRender = (() => {
  const shape = {
    shapeId: 'SCENE-SECRET-shape',
    meshes: [{ vertices: [1, 2, 3], normals: [0, 0, 1], indices: [0, 1, 2] }],
    vertices: [1, 2, 3],
    metaData: { note: 'SCENE-SECRET-meta' },
  };
  const base = {
    id: 'SCENE-SECRET-row-1',
    type: 'extrude',
    name: 'SCENE-SECRET Base',
    parentId: null,
    object: { secret: 'SCENE-SECRET-object', run: () => 'not data' },
    sceneShapes: [shape],
    ownShapes: [shape],
    referencedShapes: [shape],
    hiddenShapes: [shape],
    sourceLocation: { filePath: '/ws/parts/SCENE-SECRET-abs.fluid.js', line: 3, column: 0 },
    errorMessage: 'SCENE-SECRET-error',
    package: { name: '@acme/SCENE-SECRET', version: '1.0.0' },
  };
  const fillet = { id: 'SCENE-SECRET-row-2', type: 'fillet', name: 'Fillet 1', parentId: 'SCENE-SECRET-row-1', sceneShapes: [], ownShapes: [] };
  return {
    rows: [base, fillet] as unknown as WorkspaceSceneRender['rows'],
    filePath: '/ws/parts/SCENE-SECRET-bracket.fluid.js',
    complete: true,
    activeRow: fillet as unknown as WorkspaceSceneRender['rows'][number],
  };
})();
/** {@link RENDER} as a frame with `scene:read` is told it. */
const SCENE = {
  filePath: 'parts/SCENE-SECRET-bracket.fluid.js',
  kind: 'part',
  facts: ['SCENE-SECRET-fact'],
  complete: true,
  activeRow: 'SCENE-SECRET-row-2',
  rows: [
    { id: 'SCENE-SECRET-row-1', type: 'extrude', name: 'SCENE-SECRET Base', parentId: null },
    { id: 'SCENE-SECRET-row-2', type: 'fillet', name: 'Fillet 1', parentId: 'SCENE-SECRET-row-1' },
  ],
};

/** Every set of permissions a workspace can be granted. */
const GRANTS: WorkspacePermission[][] = WORKSPACE_PERMISSIONS.reduce<WorkspacePermission[][]>(
  (sets, permission) => [...sets, ...sets.map(set => [...set, permission])], [[]]);
const nameOf = (grant: readonly WorkspacePermission[]) => (grant.length > 0 ? grant.join(' + ') : 'no permission');
const escape = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

/**
 * A workspace granted `grant`, open on a scene whose every part is marked, its
 * frame greeted; the calls counted from here. Opened by a document's tab
 * when `onDocument`, else by its launcher.
 */
async function fresh(grant: readonly WorkspacePermission[], onDocument = false): Promise<{ own: Window; token: string }> {
  workspace.dispose();
  page.file = RENDER.filePath;
  page.facts = ['SCENE-SECRET-fact'];
  page.answer = { flats: ['SCENE-SECRET-answer'] };
  page.selected = [{ shapeId: 'SELECTION-SECRET-selected', sub: { type: 'face', index: 4 } }];
  page.parameters = {
    ...PARAMETERS,
    params: [...PARAMETERS.params, { label: 'SCENE-SECRET-param', kind: 'part', defaultValue: 1, currentValue: 2, controlType: 'number' }],
  };
  await register(grant);
  const own = onDocument ? openOnDocument() : open();
  const token = hello(own);
  forget();
  return { own, token };
}

/** As {@link fresh} with no permission, the frame then given the focus as a click into it gives it. */
async function focused(): Promise<{ own: Window; token: string }> {
  const greeted = await fresh([]);
  frame()!.focus();
  return greeted;
}

/** The answer to a request of `method`, once its handler is done. */
async function asked(own: Window, token: string, method: string, params: unknown): Promise<any> {
  const id = request(own, token, method, params);
  await settle();
  return responseTo(id);
}

/**
 * One case for every row of FRAME_METHODS: params the method takes, what to
 * do first, how the test knows the call reached the page, and whether the
 * workspace is to be opened by a document's tab for it.
 */
const METHOD_CASES: Record<string, {
  params?: unknown;
  before?(own: Window, token: string): void | Promise<void>;
  reached(): boolean;
  onDocument?: true;
}> = {
  'workspace.close': { reached: () => !workspace.isOpen },
  'command.set': { params: { id: 'grid', pressed: true }, reached: () => ref('grid').getAttribute('aria-pressed') === 'true' },
  'state.set': { params: { key: 'fold', value: true }, reached: () => memory().state?.frame?.fold === true },
  'files.list': { params: { scope: 'project', dir: 'quotes' }, reached: () => page.fileCalls.some(call => call.op === 'list' && call.path === 'quotes') },
  'files.read': { params: { scope: 'user', path: 'materials.json' }, reached: () => page.fileCalls.some(call => call.op === 'read') },
  'files.write': {
    params: { scope: 'project', path: 'quotes/new.json', text: '{"total":42}' },
    reached: () => page.files.project['quotes/new.json'] === '{"total":42}',
  },
  'files.delete': { params: { scope: 'project', path: 'quotes/old.json' }, reached: () => !Object.hasOwn(page.files.project, 'quotes/old.json') },
  'files.url': {
    params: { scope: 'user', path: 'thumbs/desk.png' },
    reached: () => responses().some(response => response.ok && response.result?.url === `data:image/png;base64,${btoa('PNG-bytes')}`),
  },
  'session.set': { params: { key: 'zoom', value: 2 }, reached: () => workspace.session().get<any>('frame', null)?.zoom === 2 },
  'outputs.open': { params: { id: '@acme/kerf:cut-list', args: { part: 's1' }, input: { rows: [['Shelf', 600]] } }, reached: () => page.outputs.length === 1 },
  // Each from a click in the workspace: its frame has the focus.
  'files.save': { params: { name: 'cuts.csv', text: 'a,b' }, before: () => frame()!.focus(), reached: () => page.saves.length === 1 },
  'clipboard.write': { params: { text: 'a,b' }, before: () => frame()!.focus(), reached: () => page.copies.length === 1 },
  'page.print': { params: { html: '<p>Quote</p>' }, before: () => frame()!.focus(), reached: () => page.prints.length === 1 },
  'data.query': { params: { provider: 'flat-patterns', args: {} }, reached: () => page.queries.length === 1 },
  'selection.get': { reached: () => page.selectionReads === 1 },
  'selection.clear': { reached: () => page.selectionClears === 1 },
  'model.highlight': { params: { entries: [{ shapeId: 's1', kind: 'face', index: 0 }] }, reached: () => page.draws.length === 1 && page.draws[0].length === 1 },
  // A file the user picked for the workspace, from a click into it: opened with no permission at all.
  'model.open': {
    params: { path: 'parts/bracket.part.js', exportName: 'bracket' },
    before: () => {
      grantPick();
      frame()!.focus();
    },
    reached: () => page.opened.length === 1 && page.opened[0] === '/ws/parts/bracket.part.js',
  },
  // The parts back as the model opens them, from a click into the workspace: with no permission at all.
  'model.resetPose': { before: () => frame()!.focus(), reached: () => page.resets.length === 1 && page.resets[0] === null },
  'model.pick': { params: { hint: 'Click a face' }, reached: () => page.picksStarted === 1 && host.isPicking },
  'model.endPick': {
    params: { pick: 1 },
    before: (own, token) => void request(own, token, 'model.pick', { hint: 'Click a face' }),
    reached: () => page.picksEnded === 1 && !host.isPicking,
  },
  'document.read': { onDocument: true, reached: () => page.documentReads.length === 1 },
  'document.write': { onDocument: true, params: { text: '{}' }, reached: () => page.documentWrites.length === 1 },
  'documents.create': { params: { id: 'quote', name: 'bench', text: '{}' }, reached: () => page.creates.length === 1 },
  // The user clicked into the workspace: its frame has the focus.
  'parts.pick': { params: { multiple: true }, before: () => frame()!.focus(), reached: () => page.pickRequests.length === 1 },
  'parts.describe': {
    params: { path: 'parts/bracket.part.js', exportName: 'bracket' },
    before: async (own, token) => {
      frame()!.focus();
      request(own, token, 'parts.pick', {});
      await settle();
    },
    reached: () => page.describes.length === 1,
  },
  // What the user picked for the workspace before this frame: the frame is told it.
  'parts.picked': {
    before: () => grantPick(),
    reached: () => responses().some(response => response.ok && JSON.stringify(response.result) === JSON.stringify({ picked: PICKED_TOLD })),
  },
  'parts.forget': {
    params: { picks: [{ path: 'parts/bracket.part.js', exportName: 'bracket' }] },
    before: () => grantPick(),
    reached: () => JSON.stringify(picks.list(SHEETS.id, null)) === JSON.stringify([PICKED[1]]),
  },
  'model.screenshot': { params: { width: 320, height: 200, view: 'iso-ftr' }, reached: () => page.pictures.length === 1 },
  'model.screenshots': { params: { width: 64, height: 64, shots: [{ key: 'leg', focus: ['inst-0'] }] }, reached: () => page.pictures.length === 1 },
  'model.parameters': { reached: () => page.parameterReads === 1 },
  'model.materials': { reached: () => page.materialReads === 1 },
  // A part the user picked for the workspace: built with no permission at all.
  'model.build': {
    params: { model: { path: 'parts/bracket.part.js', exportName: 'bracket' }, params: { Length: 80 } },
    before: () => grantPick(),
    reached: () => page.builds.length === 1 && page.builds[0].file === '/ws/parts/bracket.part.js',
  },
  'model.release': {
    params: { model: 1 },
    before: async (own, token) => {
      grantPick();
      request(own, token, 'model.build', { model: { path: 'parts/bracket.part.js', exportName: 'bracket' } });
      await settle();
    },
    reached: () => page.releases === 1,
  },
};

/** What the user picked for the workspace's frame on screen (as the picker grants it): {@link PICKED}. */
function grantPick(document: string | null = null): void {
  picks.grant(SHEETS.id, document, PICKED);
}
/** The first of {@link PICKED} as a frame names it in `model.build`. */
const PICKED_MODEL = { path: 'parts/bracket.part.js', exportName: 'bracket' };

/** One case for every row of FRAME_EVENTS: what happens in the page that the event tells of. */
const EVENT_CASES: Record<string, (own: Window, token: string) => void> = {
  show: () => workspace.open({ sheet: 2 }),
  layout: () => workspace.instance.onLayout({ stacked: true, maximized: false }),
  theme: () => themeListeners.forEach(listener => listener(LIGHT)),
  command: () => ref<HTMLButtonElement>('fit').click(),
  state: () => workspace.instance.onStateRestored(),
  // Not the frame's own write: another window, a git pull.
  'files-changed': () => workspace.instance.filesChanged('user', ['FILES-SECRET-changed.json']),
  session: (own, token) => {
    // Another model file comes on screen, where the workspace kept nothing.
    request(own, token, 'session.set', { key: 'zoom', value: 2 });
    page.file = '/ws/other.fluid.js';
    host.handleSceneRendered({ ...RENDER, filePath: page.file });
  },
  scene: () => host.handleSceneRendered(RENDER),
  'active-row': () => host.handleActiveRow(RENDER.rows[0]),
  selection: () => page.selectionListeners.forEach(listener => listener()),
  hover: () => host.handleModelHover('SELECTION-SECRET-hovered', { type: 'face', index: 2 }),
  pick: (own, token) => {
    request(own, token, 'model.pick', { hint: 'Click a face' });
    host.handleClick('SELECTION-SECRET-clicked', { type: 'face', index: 1 });
  },
  'pick-cancelled': (own, token) => {
    request(own, token, 'model.pick', { hint: 'Click a face' });
    // Esc ends a pick the frame holds; with none armed the host has nothing to cancel.
    escape();
  },
  'parts-picked': () => ref<HTMLButtonElement>('parts').click(),
  // Granted by the page, not by the frame's own pick: the frame is told.
  'picks-changed': () => grantPick(),
  'model-built': (own, token) => {
    grantPick();
    request(own, token, 'model.build', { model: PICKED_MODEL });
  },
  'model-changed': (own, token) => {
    grantPick();
    request(own, token, 'model.build', { model: PICKED_MODEL });
    models.fileChanged('parts/bracket.part.js', '/ws/parts/bracket.part.js');
  },
};

describe('FramedWorkspace: the permission table', () => {
  it('has a case here for every method and every event, so a row added to a table is tested or fails this', () => {
    expect(Object.keys(METHOD_CASES).sort()).toEqual(Object.keys(FRAME_METHODS).sort());
    expect(Object.keys(EVENT_CASES).sort()).toEqual(Object.keys(FRAME_EVENTS).sort());
    for (const gate of [...Object.values(FRAME_METHODS), ...Object.values(FRAME_EVENTS)]) {
      expect(gate.permission === null || WORKSPACE_PERMISSIONS.includes(gate.permission)).toBe(true);
    }
    expect(GRANTS).toHaveLength(2 ** WORKSPACE_PERMISSIONS.length);
  });

  for (const grant of GRANTS) {
    for (const method of Object.keys(FRAME_METHODS)) {
      const allowed = FRAME_METHODS[method].permission === null || grant.includes(FRAME_METHODS[method].permission!);
      it(`${method}, with ${nameOf(grant)}: ${allowed ? 'reaches the page' : 'is denied, and the page is asked nothing'}`, async () => {
        const row = METHOD_CASES[method];
        expect(row, `no case for the method "${method}"`).toBeDefined();
        const { own, token } = await fresh(grant, row.onDocument === true);
        await row.before?.(own, token);
        const id = request(own, token, method, row.params);
        await settle();
        await settle();
        const response = responseTo(id);
        if (allowed) {
          expect(response).toMatchObject({ ok: true });
          expect(row.reached()).toBe(true);
          return;
        }
        const needs = FRAME_METHODS[method].permission;
        expect(response).toEqual(envelope({
          type: 'response', id, ok: false,
          error: { code: 'denied', message: `${method} needs the permission "${needs}", which this workspace does not declare.` },
        }));
        expect(row.reached()).toBe(false);
        expect(modelTouches()).toBe(0);
        expect(page.outputs).toEqual([]);
        // The refusal says the same whatever was asked: it is given before the params are read.
        for (const params of [undefined, null, 7, { made: 'up' }, { provider: 'SCENE-SECRET-row-1' }, 'x'.repeat(FRAME_MAX_MESSAGE_BYTES + 1)]) {
          const again = request(own, token, method, params);
          expect(responseTo(again).error).toEqual(response.error);
        }
        await settle();
        expect(modelTouches()).toBe(0);
        // Nothing but refusals was said to the frame.
        expect(sent.filter(message => message.type !== 'init').every(message => message.type === 'response' && message.ok === false)).toBe(true);
      });
    }

    for (const name of Object.keys(FRAME_EVENTS)) {
      const allowed = FRAME_EVENTS[name].permission === null || grant.includes(FRAME_EVENTS[name].permission!);
      it(`the event ${name}, with ${nameOf(grant)}: ${allowed ? 'reaches the frame' : 'is never sent'}`, async () => {
        const happen = EVENT_CASES[name];
        expect(happen, `no case for the event "${name}"`).toBeDefined();
        const { own, token } = await fresh(grant);
        happen(own, token);
        await settle();
        expect(events(name).length > 0).toBe(allowed);
        // Whatever else that made the workspace say, every event of it is one this workspace may be told.
        for (const message of sent.filter(other => other.type === 'event')) {
          const needs = FRAME_EVENTS[message.name].permission;
          expect(needs === null || grant.includes(needs), `${message.name} was sent`).toBe(true);
        }
      });
    }

    it(`with ${nameOf(grant)}, a frame that asks for everything while everything happens is told only what its permissions cover`, async () => {
      await fresh(grant);
      // A render while the workspace is closed: what the next frame's init carries of it.
      workspace.setOpen(false);
      host.handleSceneRendered(RENDER);
      const again = open();
      const next = hello(again);
      forget();
      const reads = grant.includes('scene:read');
      const selects = grant.includes('selection');
      expect('scene' in sent[0]).toBe(reads);
      for (const [name, happen] of Object.entries(EVENT_CASES)) {
        if (name !== 'session') {
          happen(again, next);
        }
      }
      for (const [method, row] of Object.entries(METHOD_CASES)) {
        if (method !== 'workspace.close') {
          row.before?.(again, next);
          request(again, next, method, row.params);
        }
      }
      await settle();
      const said = JSON.stringify(sent);
      expect(said.includes('SCENE-SECRET')).toBe(reads);
      expect(said.includes('SELECTION-SECRET')).toBe(selects);
      // The package's files, and their changes, only with files.
      expect(said.includes('FILES-SECRET')).toBe(grant.includes('files'));
      if (!grant.includes('files')) {
        expect(page.fileCalls).toEqual([]);
      }
      // Of a row, only its four fields ever cross.
      for (const never of ['SCENE-SECRET-shape', 'SCENE-SECRET-object', 'SCENE-SECRET-meta', 'SCENE-SECRET-abs', 'SCENE-SECRET-error', '@acme/SCENE-SECRET', '/ws/']) {
        expect(said.includes(never), never).toBe(false);
      }
      // A workspace that may not see the selection never listens to it, reads it, clears it, lights the model or takes its clicks.
      if (!selects) {
        expect(page.subscriptions + page.selectionReads + page.selectionClears + page.draws.length + page.picksStarted).toBe(0);
        expect(page.selectionListeners).toEqual([]);
        expect(host.isPicking).toBe(false);
      }
      if (!reads) {
        expect(page.queries).toEqual([]);
      }
    });
  }
});

describe('FramedWorkspace: the scene, with scene:read', () => {
  it('tells a render as scene: a project-relative path, the kind, the facts, and of each row only its id, type, name and parent', async () => {
    const { own } = await fresh(['scene:read']);
    host.handleSceneRendered(RENDER);
    expect(events('scene')).toEqual([envelope({ type: 'event', name: 'scene', data: SCENE })]);
    // Exactly the four fields: no object, no shapes, no mesh.
    for (const row of events('scene')[0].data.rows) {
      expect(Object.keys(row).sort()).toEqual(['id', 'name', 'parentId', 'type']);
    }
    expect(own).toBe(frame()!.contentWindow);
  });

  it('init carries the last render, told while the workspace was closed, with the row made active since', async () => {
    const { own } = await fresh(['scene:read']);
    expect(sent[0].scene).toBeNull();
    workspace.setOpen(false);
    host.handleSceneRendered(RENDER);
    host.handleActiveRow(RENDER.rows[0]);
    expect(own === open()).toBe(false);
    hello(frame()!.contentWindow!);
    expect(sent[0].scene).toEqual({ ...SCENE, activeRow: 'SCENE-SECRET-row-1' });
  });

  it('tells the row the timeline made active as active-row: its id, or null for none', async () => {
    await fresh(['scene:read']);
    host.handleActiveRow(RENDER.rows[0]);
    host.handleActiveRow(null);
    host.handleActiveRow({ sceneShapes: [], ownShapes: [] });
    expect(events('active-row').map(event => event.data)).toEqual([{ id: 'SCENE-SECRET-row-1' }, null, null]);
  });

  it('never tells an absolute path: a file outside the project, and a page that answers with one, are null', async () => {
    await fresh(['scene:read']);
    host.handleSceneRendered({ ...RENDER, filePath: '/elsewhere/part.fluid.js' });
    expect(events('scene')[0].data.filePath).toBeNull();
    workspace.dispose();
    for (const answer of ['/ws/abs.fluid.js', 'C:\\ws\\abs.fluid.js', '\\\\host\\share\\a.js', '../up.fluid.js', 'a/../../up.js', '', 7 as unknown as string]) {
      workspace = host.register(SHEETS, FramedWorkspace.module({
        url: URL, permissions: ['scene:read'], relativePath: () => answer, sceneFile: () => '/ws/parts/bracket.fluid.js', sceneKind: () => 'part', sceneFacts: () => null,
      }));
      hello(open());
      host.handleSceneRendered(RENDER);
      expect(events('scene')[0].data, String(answer)).toMatchObject({ filePath: null, facts: null });
      workspace.dispose();
    }
  });

  it('tells an assembly, which comes with no render, with its kind, facts and the file on screen; and no scene at all as null', async () => {
    await fresh(['scene:read']);
    page.kind = 'assembly';
    page.facts = ['mates'];
    page.file = '/ws/bench.assembly.js';
    host.handleSceneRendered(undefined);
    page.kind = null;
    host.handleSceneRendered(undefined);
    expect(events('scene').map(event => event.data)).toEqual([
      { filePath: 'bench.assembly.js', kind: 'assembly', facts: ['mates'], complete: true, activeRow: null, rows: [] },
      null,
    ]);
  });

  it('tells an assembly outside the project, and one whose file the page does not know, with no file', async () => {
    await fresh(['scene:read']);
    page.kind = 'assembly';
    page.facts = ['mates'];
    page.file = '/elsewhere/bench.assembly.js';
    host.handleSceneRendered(undefined);
    expect(events('scene').map(event => event.data.filePath)).toEqual([null]);
    expect(JSON.stringify(sent).includes('/elsewhere/')).toBe(false);
  });

  it('tells an assembly with no file when the page names none', async () => {
    workspace.dispose();
    workspace = host.register(SHEETS, FramedWorkspace.module({
      url: URL, permissions: ['scene:read'], relativePath: absPath => absPath.slice('/ws/'.length), sceneFile: () => null, sceneKind: () => 'assembly', sceneFacts: () => null,
    }));
    await settle();
    hello(open());
    host.handleSceneRendered(undefined);
    expect(events('scene').map(event => event.data)).toEqual([{ filePath: null, kind: 'assembly', facts: null, complete: true, activeRow: null, rows: [] }]);
  });

  it('init carries an assembly\'s file, told while the workspace was closed, as the scene event does', async () => {
    await fresh(['scene:read']);
    workspace.setOpen(false);
    page.kind = 'assembly';
    page.facts = ['mates'];
    page.file = '/ws/bench.assembly.js';
    host.handleSceneRendered(undefined);
    hello(open());
    expect(sent[0].scene).toEqual({ filePath: 'bench.assembly.js', kind: 'assembly', facts: ['mates'], complete: true, activeRow: null, rows: [] });
  });

  it('a render that names no file is told the file on screen', async () => {
    await fresh(['scene:read']);
    host.handleSceneRendered({ rows: [], filePath: null, complete: true });
    expect(events('scene')[0].data.filePath).toBe('parts/SCENE-SECRET-bracket.fluid.js');
  });

  it('a row with fields of the wrong kind is told with nulls in their place', async () => {
    await fresh(['scene:read']);
    const odd = { id: 7, type: { toString: () => 'x' }, name: ['n'], parentId: undefined, sceneShapes: [], ownShapes: [] };
    host.handleSceneRendered({ rows: [odd as any], filePath: '/ws/parts/bracket.fluid.js', complete: false });
    expect(events('scene')[0].data).toEqual({
      filePath: 'parts/bracket.fluid.js', kind: 'part', facts: ['SCENE-SECRET-fact'], complete: false, activeRow: null,
      rows: [{ id: null, type: null, name: null, parentId: null }],
    });
  });
});

describe('FramedWorkspace: data.query, with scene:read', () => {
  it('asks the provider with the arguments, and answers what it answers', async () => {
    const { own, token } = await fresh(['scene:read']);
    page.answer = [{ part: 'p1', outline: [[0, 0], [10, 0]] }];
    const asked = request(own, token, 'data.query', { provider: '@acme/nest:sheets', args: { fixed: [{ part: 'p1', face: 3 }] } });
    const bare = request(own, token, 'data.query', { provider: 'flat-patterns' });
    await settle();
    expect(page.queries.map(({ id, args }) => ({ id, args }))).toEqual([
      { id: '@acme/nest:sheets', args: { fixed: [{ part: 'p1', face: 3 }] } },
      { id: 'flat-patterns', args: undefined },
    ]);
    expect(responseTo(asked)).toEqual(envelope({ type: 'response', id: asked, ok: true, result: [{ part: 'p1', outline: [[0, 0], [10, 0]] }] }));
    expect(responseTo(bare)).toMatchObject({ ok: true });
    // The answer is a copy: not the page's own object.
    expect(responseTo(asked).result).not.toBe(page.answer);
  });

  it('answers failed with the engine\'s sentence when the engine refuses', async () => {
    const { own, token } = await fresh(['scene:read']);
    page.answer = () => {
      throw new Error('There is no provider "nope". There are: flat-patterns.');
    };
    const refused = request(own, token, 'data.query', { provider: 'nope' });
    await settle();
    expect(responseTo(refused)).toMatchObject({ ok: false, error: { code: 'failed', message: 'There is no provider "nope". There are: flat-patterns.' } });
    page.answer = () => Promise.reject('not an error');
    const odd = request(own, token, 'data.query', { provider: 'nope' });
    await settle();
    expect(responseTo(odd)).toMatchObject({ ok: false, error: { code: 'failed', message: 'The engine could not answer "nope".' } });
  });

  it('answers failed for an answer that is not plain data: nothing of the page\'s own crosses', async () => {
    const { own, token } = await fresh(['scene:read']);
    for (const answer of [{ run: () => 1 }, { at: new Date(0) }, document.createElement('div'), new (class Shape { id = 1; })(), { n: Number.NaN }]) {
      page.answer = answer;
      const asked = request(own, token, 'data.query', { provider: 'flat-patterns' });
      await settle();
      expect(responseTo(asked)).toMatchObject({ ok: false, error: { code: 'failed' } });
    }
  });

  it('aborts the queries a frame waits on when the workspace closes, and when the frame is taken down', async () => {
    const { own, token } = await fresh(['scene:read']);
    page.answer = () => new Promise(() => {});
    request(own, token, 'data.query', { provider: 'flat-patterns' });
    await settle();
    expect(page.queries[0].signal?.aborted).toBe(false);
    workspace.setOpen(false);
    expect(page.queries[0].signal?.aborted).toBe(true);
    const again = open();
    request(again, hello(again), 'data.query', { provider: 'flat-patterns' });
    await settle();
    expect(page.queries[1].signal?.aborted).toBe(false);
    // The document replaced: the frame comes down with the workspace still open.
    say(again, envelope({ type: 'hello', api: 1 }));
    expect(workspace.isOpen).toBe(true);
    expect(page.queries[1].signal?.aborted).toBe(true);
  });

  it('answers bad-params for a provider or arguments it does not read, and asks nothing', async () => {
    const { own, token } = await fresh(['scene:read']);
    const bad: unknown[] = [
      undefined, 'flat-patterns', {}, { provider: '' }, { provider: 7 }, { provider: 'p'.repeat(129) },
      { provider: 'flat-patterns', args: { big: 'x'.repeat(FRAME_MAX_ARGS_BYTES) } },
      { provider: 'flat-patterns', signal: {} },
    ];
    for (const [at, params] of bad.entries()) {
      const asked = request(own, token, 'data.query', params);
      await settle();
      expect(responseTo(asked), `row ${at}`).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    }
    expect(page.queries).toEqual([]);
  });
});

describe('FramedWorkspace: files, with files (WP D2)', () => {
  /** A workspace granted files, its frame greeted; nothing counted yet. */
  async function filesFrame(): Promise<{ own: Window; token: string }> {
    return fresh(['files']);
  }
  const call = (op: string) => page.fileCalls.filter(made => made.op === op);

  it('lists, reads, writes, deletes and answers a data URL in the package\'s folder the scope names, naming no package', async () => {
    const { own, token } = await filesFrame();
    const listed = request(own, token, 'files.list', { scope: 'project' });
    const inQuotes = request(own, token, 'files.list', { scope: 'project', dir: 'quotes' });
    const text = request(own, token, 'files.read', { scope: 'user', path: 'materials.json' });
    const bytes = request(own, token, 'files.read', { scope: 'user', path: 'thumbs/desk.png', as: 'base64' });
    const url = request(own, token, 'files.url', { scope: 'user', path: 'thumbs/desk.png' });
    await settle();
    expect(responseTo(listed)).toMatchObject({ ok: true, result: { entries: [{ path: 'quotes', size: 0, mtimeMs: 1700000000000, dir: true }] } });
    expect(responseTo(inQuotes).result.entries.map((entry: any) => entry.path)).toEqual(['quotes/desk.json', 'quotes/old.json']);
    expect(responseTo(text).result).toEqual({ text: '{"pom":"FILES-SECRET-material"}' });
    expect(responseTo(bytes).result).toEqual({ base64: btoa('PNG-bytes') });
    expect(responseTo(url).result).toEqual({ url: `data:image/png;base64,${btoa('PNG-bytes')}` });

    const written = request(own, token, 'files.write', { scope: 'user', path: 'materials.json', text: '{"pom":1.41}' });
    const picture = request(own, token, 'files.write', { scope: 'project', path: 'thumbs/new.png', base64: btoa('PNG') });
    const deleted = request(own, token, 'files.delete', { scope: 'project', path: 'quotes/old.json' });
    await settle();
    await settle();
    for (const id of [written, picture, deleted]) {
      expect(responseTo(id)).toMatchObject({ ok: true, result: null });
    }
    expect(page.files.user['materials.json']).toBe('{"pom":1.41}');
    expect(page.files.project['thumbs/new.png']).toBe('PNG');
    expect(Object.hasOwn(page.files.project, 'quotes/old.json')).toBe(false);
  });

  it('answers bad-params for a shape it does not read, and asks the store nothing', async () => {
    const { own, token } = await filesFrame();
    const bad: [string, unknown][] = [
      ['files.list', undefined],
      ['files.list', {}],
      ['files.list', { scope: 'global' }],
      ['files.list', { scope: 'project', dir: 7 }],
      ['files.list', { scope: 'project', dir: 'd'.repeat(FRAME_FILE_PATH_MAX_CHARS + 1) }],
      ['files.list', { scope: 'project', package: '@acme/other' }],
      ['files.read', { scope: 'user' }],
      ['files.read', { scope: 'user', path: '' }],
      ['files.read', { scope: 'user', path: 7 }],
      ['files.read', { scope: 'user', path: `${'p'.repeat(FRAME_FILE_PATH_MAX_CHARS)}.json` }],
      ['files.read', { scope: 'user', path: 'a.json', as: 'hex' }],
      ['files.read', { scope: 'user', path: 'a.json', package: '@acme/other' }],
      ['files.write', { scope: 'user', path: 'a.json' }],
      ['files.write', { scope: 'user', path: 'a.json', text: '{}', base64: 'e30=' }],
      ['files.write', { scope: 'user', path: 'a.json', text: 7 }],
      ['files.write', { scope: 'user', path: 'a.json', base64: 'not base64!' }],
      ['files.write', { scope: 'user', path: 'a.json', base64: 'e30' }],
      ['files.write', { scope: 'user', path: 'a.json', text: 'x'.repeat(FRAME_MAX_FILE_BYTES + 1) }],
      ['files.write', { scope: 'user', path: 'a.json', text: 'é'.repeat(FRAME_MAX_FILE_BYTES / 2 + 1) }],
      ['files.write', { scope: 'user', path: 'a.bin', base64: 'A'.repeat(((FRAME_MAX_FILE_BYTES + 3) / 3) * 4) }],
      ['files.write', { scope: 'user', path: 'a.json', text: 'x'.repeat(2 * FRAME_MAX_FILE_BYTES) }],
      ['files.delete', { scope: 'project' }],
      ['files.delete', { scope: 'project', path: 'a.json', text: '{}' }],
      ['files.url', { path: 'a.png' }],
    ];
    for (const [at, [method, params]] of bad.entries()) {
      const response = responseTo(request(own, token, method, params));
      expect(response, `${method}, row ${at}`).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    }
    await settle();
    expect(page.fileCalls).toEqual([]);
  });

  it('takes a file of 8 MB to the byte, as text and as base64', async () => {
    const { own, token } = await filesFrame();
    const text = request(own, token, 'files.write', { scope: 'user', path: 'big.txt', text: 'x'.repeat(FRAME_MAX_FILE_BYTES) });
    const base64 = request(own, token, 'files.write', { scope: 'user', path: 'big.bin', base64: `${'A'.repeat((FRAME_MAX_FILE_BYTES - 2) / 3 * 4)}AAA=` });
    await settle();
    await settle();
    expect(responseTo(text)).toMatchObject({ ok: true });
    expect(responseTo(base64)).toMatchObject({ ok: true });
  });

  it('answers the store\'s refusal with its sentence: a path it refuses is bad-params, anything else failed', async () => {
    const { own, token } = await filesFrame();
    const missing = request(own, token, 'files.read', { scope: 'project', path: 'quotes/none.json' });
    await settle();
    expect(responseTo(missing).error).toEqual({ code: 'failed', message: 'There is no file quotes/none.json in the package\'s folder.' });
    page.fileFailure = Object.assign(new Error('A data file is one of .json, .csv, .txt, .md, … : "run.js" is not.'), { code: 'bad-path' });
    const script = request(own, token, 'files.write', { scope: 'project', path: 'run.js', text: 'alert(1)' });
    await settle();
    await settle();
    expect(responseTo(script).error).toEqual({ code: 'bad-params', message: 'A data file is one of .json, .csv, .txt, .md, … : "run.js" is not.' });
    page.fileFailure = Object.assign(new Error('The package\'s folder would hold 2,001 files; it can hold at most 2,000. Delete the files it no longer needs.'), { code: 'full' });
    const full = request(own, token, 'files.write', { scope: 'project', path: 'one-more.json', text: '{}' });
    const listed = request(own, token, 'files.list', { scope: 'user' });
    await settle();
    await settle();
    expect(responseTo(full).error.code).toBe('failed');
    expect(responseTo(full).error.message).toContain('it can hold at most 2,000');
    expect(responseTo(listed).error.code).toBe('failed');
  });

  it('refuses every method when the page lends no store, as failed', async () => {
    workspace.dispose();
    await register(['files'], SHEETS, { data: false });
    const own = open();
    const token = hello(own);
    const id = request(own, token, 'files.list', { scope: 'project' });
    await settle();
    expect(responseTo(id).error).toEqual({ code: 'failed', message: 'files.list: this workspace cannot keep files here.' });
  });

  it('writes one file at a time in the order asked, another file meanwhile; a read or a listing waits for the writes before it', async () => {
    const { own, token } = await filesFrame();
    page.holdFileWrites = true;
    const first = request(own, token, 'files.write', { scope: 'project', path: 'quotes/desk.json', text: '{"total":3}' });
    const second = request(own, token, 'files.write', { scope: 'project', path: 'quotes/desk.json', text: '{"total":4}' });
    const other = request(own, token, 'files.write', { scope: 'user', path: 'quotes/desk.json', text: '{"user":true}' });
    const read = request(own, token, 'files.read', { scope: 'project', path: 'quotes/desk.json' });
    const listed = request(own, token, 'files.list', { scope: 'project', dir: 'quotes' });
    const elsewhere = request(own, token, 'files.read', { scope: 'user', path: 'materials.json' });
    await settle();
    // The first write of the file, and the other scope's, at once; the second waits; the read of another file does not.
    expect(page.fileCalls.map(made => `${made.op} ${made.scope}:${made.path}`)).toEqual([
      'write project:quotes/desk.json', 'write user:quotes/desk.json', 'read user:materials.json',
    ]);
    expect(responseTo(elsewhere)).toMatchObject({ ok: true });
    expect(responses().filter(response => [first, second, read, listed].includes(response.id))).toEqual([]);
    page.heldFileWrites.shift()!();
    await settle();
    expect(responseTo(first)).toMatchObject({ ok: true });
    expect(call('write').map(made => made.scope)).toEqual(['project', 'user', 'project']);
    page.heldFileWrites.splice(0).forEach(go => go());
    await settle();
    await settle();
    expect(responseTo(second)).toMatchObject({ ok: true });
    expect(responseTo(other)).toMatchObject({ ok: true });
    // What it read and listed is what the writes before them left.
    expect(responseTo(read).result).toEqual({ text: '{"total":4}' });
    expect(responseTo(listed)).toMatchObject({ ok: true });
    expect(page.files.project['quotes/desk.json']).toBe('{"total":4}');
  });

  it('makes a write asked while the frame lived even when the workspace closes before it is done; the answer goes to nobody', async () => {
    const { own, token } = await filesFrame();
    page.holdFileWrites = true;
    request(own, token, 'files.write', { scope: 'user', path: 'materials.json', text: '{"kept":true}' });
    await settle();
    workspace.setOpen(false);
    expect(frame()).toBeNull();
    sent = [];
    page.heldFileWrites.splice(0).forEach(go => go());
    await settle();
    await settle();
    expect(page.files.user['materials.json']).toBe('{"kept":true}');
    expect(sent).toEqual([]);
  });

  it('tells files-changed of what changed on disk, but not the echo of the frame\'s own writes and removals of the last second', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const { own, token } = await filesFrame();
    request(own, token, 'files.write', { scope: 'project', path: 'quotes/desk.json', text: '{}' });
    request(own, token, 'files.delete', { scope: 'project', path: 'quotes/old.json' });
    await settle();
    await settle();
    sent = [];
    // Its own: nothing; with another's in the same change, only the other's.
    workspace.instance.filesChanged('project', ['quotes/desk.json', 'quotes/old.json']);
    expect(events('files-changed')).toEqual([]);
    workspace.instance.filesChanged('project', ['quotes/desk.json', 'quotes/b.json']);
    expect(events('files-changed').map(event => event.data)).toEqual([{ scope: 'project', paths: ['quotes/b.json'] }]);
    // The same path in the other folder is not its own.
    sent = [];
    workspace.instance.filesChanged('user', ['quotes/desk.json']);
    expect(events('files-changed').map(event => event.data)).toEqual([{ scope: 'user', paths: ['quotes/desk.json'] }]);
    // A second later, a change of the file is someone else's.
    sent = [];
    now.mockReturnValue(1_000_000 + FramedWorkspace.OWN_WRITE_MS + 1);
    workspace.instance.filesChanged('project', ['quotes/desk.json']);
    expect(events('files-changed').map(event => event.data)).toEqual([{ scope: 'project', paths: ['quotes/desk.json'] }]);
    // A scope it does not know is told nothing.
    sent = [];
    workspace.instance.filesChanged('global', ['a.json']);
    expect(events('files-changed')).toEqual([]);
  });

  it('tells nothing to a workspace without files, nor while no frame is up', async () => {
    await fresh(['scene:read', 'selection']);
    sent = [];
    workspace.instance.filesChanged('project', ['quotes/desk.json']);
    expect(sent).toEqual([]);
    await filesFrame();
    workspace.setOpen(false);
    workspace.instance.filesChanged('project', ['quotes/desk.json']);
    expect(frame()).toBeNull();
  });
});

describe('FramedWorkspace: outputs.open', () => {
  it('opens the Export dialog on the output, with its arguments, for a workspace with no permission', async () => {
    const { own, token } = await fresh([]);
    expect(responseTo(request(own, token, 'outputs.open', { id: 'flat-pattern', args: { part: 's1' } }))).toMatchObject({ ok: true, result: null });
    expect(responseTo(request(own, token, 'outputs.open', { id: '@acme/nest:sheets' }))).toMatchObject({ ok: true });
    expect(page.outputs).toEqual([{ id: 'flat-pattern', args: { part: 's1' } }, { id: '@acme/nest:sheets', args: undefined }]);
  });

  it('answers bad-params for an id or arguments it does not read, and opens nothing', async () => {
    const { own, token } = await fresh([]);
    const bad: unknown[] = [
      undefined, {}, { id: '' }, { id: 7 }, { id: 'o'.repeat(129) }, { id: 'flat-pattern', args: 'p1' }, { id: 'flat-pattern', args: ['p1'] },
      { id: 'flat-pattern', args: null }, { id: 'flat-pattern', args: { big: 'x'.repeat(FRAME_MAX_ARGS_BYTES) } }, { id: 'flat-pattern', format: 'dxf' },
    ];
    for (const [at, params] of bad.entries()) {
      expect(responseTo(request(own, token, 'outputs.open', params)), `row ${at}`).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    }
    expect(page.outputs).toEqual([]);
  });

  it('hands the dialog the input the page computed, any plain JSON, for the output to write from', async () => {
    const { own, token } = await fresh([]);
    const quote = { unit: 'mm', rows: [{ part: 'Shelf', length: 600, quantity: 2 }], total: 41.5, note: null };
    expect(responseTo(request(own, token, 'outputs.open', { id: '@acme/kerf:cut-list', input: quote }))).toMatchObject({ ok: true, result: null });
    expect(responseTo(request(own, token, 'outputs.open', { id: '@acme/kerf:cut-list', args: { sheet: 2 }, input: ['a', 1, true] }))).toMatchObject({ ok: true });
    expect(responseTo(request(own, token, 'outputs.open', { id: '@acme/kerf:cut-list', input: null }))).toMatchObject({ ok: true });
    // Up to the bound, as JSON: a string's quotes count.
    const most = 'x'.repeat(FRAME_MAX_OUTPUT_INPUT_BYTES - 2);
    expect(responseTo(request(own, token, 'outputs.open', { id: '@acme/kerf:cut-list', input: most }))).toMatchObject({ ok: true });
    expect(page.outputs).toEqual([
      { id: '@acme/kerf:cut-list', args: undefined, input: quote },
      { id: '@acme/kerf:cut-list', args: { sheet: 2 }, input: ['a', 1, true] },
      { id: '@acme/kerf:cut-list', args: undefined, input: null },
      { id: '@acme/kerf:cut-list', args: undefined, input: most },
    ]);
    // One left out is no input at all: the dialog is opened as it always was.
    expect(responseTo(request(own, token, 'outputs.open', { id: 'flat-pattern', input: undefined }))).toMatchObject({ ok: true });
    expect(page.outputs[4]).toEqual({ id: 'flat-pattern', args: undefined });
  });

  it('refuses an input longer than the bound as JSON, and one that is no plain JSON, with bad-params, and opens nothing', async () => {
    const { own, token } = await fresh([]);
    for (const input of ['x'.repeat(FRAME_MAX_OUTPUT_INPUT_BYTES - 1), { rows: ['x'.repeat(FRAME_MAX_OUTPUT_INPUT_BYTES)] }]) {
      expect(responseTo(request(own, token, 'outputs.open', { id: '@acme/kerf:cut-list', input }))).toMatchObject({
        ok: false, error: { code: 'bad-params', message: `outputs.open: "input" is plain JSON of at most ${FRAME_MAX_OUTPUT_INPUT_BYTES} bytes.` },
      });
    }
    // Longer than the row allows at all: the gate refuses it before the handler.
    expect(responseTo(request(own, token, 'outputs.open', { id: '@acme/kerf:cut-list', input: 'x'.repeat(2 * FRAME_MAX_OUTPUT_INPUT_BYTES) }))).toMatchObject({
      ok: false, error: { code: 'bad-params' },
    });
    expect(responseTo(request(own, token, 'outputs.open', { id: '@acme/kerf:cut-list', input: new Date(0) }))).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    expect(FRAME_METHODS['outputs.open'].maxBytes).toBe(2 * FRAME_MAX_OUTPUT_INPUT_BYTES);
    expect(page.outputs).toEqual([]);
  });
});

describe('FramedWorkspace: files.save and clipboard.write', () => {
  /** The bytes of a file handed the user. */
  const bytesOf = async (blob: Blob) => [...new Uint8Array(await blob.arrayBuffer())];

  it('saves text as UTF-8 and base64 as the bytes it holds, under the name, the type and the file types given, with no permission', async () => {
    const { own, token } = await focused();
    const filters = [{ name: 'Spreadsheets', extensions: ['csv', 'tsv'] }, { name: 'Any file', extensions: ['*'] }];
    expect(await asked(own, token, 'files.save', { name: 'cuts.csv', mime: 'text/csv', text: 'Länge,1\n', filters }))
      .toMatchObject({ ok: true, result: { result: 'saved' } });
    expect(await asked(own, token, 'files.save', { name: 'sheet.bin', base64: btoa('\u0000\u00ff\u0010') }))
      .toMatchObject({ ok: true, result: { result: 'saved' } });
    expect(await asked(own, token, 'files.save', { name: 'notes.txt', text: '' })).toMatchObject({ ok: true });
    expect(page.saves.map(({ blob, name, filters: types }) => ({ name, type: blob.type, filters: types }))).toEqual([
      { name: 'cuts.csv', type: 'text/csv', filters },
      { name: 'sheet.bin', type: 'application/octet-stream', filters: [] },
      { name: 'notes.txt', type: 'text/plain;charset=utf-8', filters: [] },
    ]);
    expect(await bytesOf(page.saves[0].blob)).toEqual([...new TextEncoder().encode('Länge,1\n')]);
    expect(await bytesOf(page.saves[1].blob)).toEqual([0, 255, 16]);
    expect(page.saves[2].blob.size).toBe(0);
  });

  it('tells the frame what the Save dialog came to: saved, downloaded or cancelled; a file that was not written is failed', async () => {
    const { own, token } = await focused();
    for (const outcome of ['saved', 'downloaded', 'cancelled'] as const) {
      page.delivery = outcome;
      expect(await asked(own, token, 'files.save', { name: 'a.txt', text: 'a' })).toMatchObject({ ok: true, result: { result: outcome } });
    }
    page.delivery = 'failed';
    expect((await asked(own, token, 'files.save', { name: 'a.txt', text: 'a' })).error)
      .toEqual({ code: 'failed', message: 'files.save: the file could not be written.' });
    page.delivery = () => Promise.reject(new Error('The disk is full.'));
    expect((await asked(own, token, 'files.save', { name: 'a.txt', text: 'a' })).error).toEqual({ code: 'failed', message: 'The disk is full.' });
    expect(page.saves).toHaveLength(5);
  });

  it('offers the name as a base name: no folder, no control character, none a system refuses, cut with its extension kept', async () => {
    const { own, token } = await focused();
    const names: [string, string][] = [
      ['../../etc/passwd', 'passwd'],
      ['C:\\Users\\me\\cuts.csv', 'cuts.csv'],
      ['a\u0000b\u001fc\u007f\u0085.csv', 'abc.csv'],
      ['what? <yes>: "no" | *.csv', 'what_ _yes__ _no_ _ _.csv'],
      ['  report.txt. . ', 'report.txt'],
      ['.gitignore', '.gitignore'],
      ['x\ud800y.txt', 'xy.txt'],
      [`${'n'.repeat(300)}.csv`, `${'n'.repeat(196)}.csv`],
      ['\u{1f600}'.repeat(250), '\u{1f600}'.repeat(200)],
      [`${'n'.repeat(300)}.${'e'.repeat(20)}`, 'n'.repeat(200)],
    ];
    for (const [name] of names) {
      expect(await asked(own, token, 'files.save', { name, text: 'a' }), name).toMatchObject({ ok: true });
    }
    expect(page.saves.map(save => save.name)).toEqual(names.map(([, offered]) => offered));
    // Nothing left to offer is no name.
    for (const name of ['', '   ', '.', '..', 'parts/', 'C:\\', '\u0000', 7, null]) {
      expect((await asked(own, token, 'files.save', { name, text: 'a' })).error.code, String(name)).toBe('bad-params');
    }
    expect(page.saves).toHaveLength(names.length);
  });

  it('saves and copies only while the workspace\'s frame has the focus: otherwise denied, and nothing is handed out', async () => {
    const { own, token } = await fresh([]);
    document.body.appendChild(document.createElement('button')).focus();
    expect((await asked(own, token, 'files.save', { name: 'a.txt', text: 'a' })).error)
      .toEqual({ code: 'denied', message: 'files.save saves only from a click in the workspace.' });
    expect((await asked(own, token, 'clipboard.write', { text: 'a' })).error)
      .toEqual({ code: 'denied', message: 'clipboard.write copies only from a click in the workspace.' });
    // The workspace's own title bar holding the focus is not its frame either.
    ref<HTMLButtonElement>('fit').focus();
    expect((await asked(own, token, 'files.save', { name: 'a.txt', text: 'a' })).error.code).toBe('denied');
    expect(page.saves).toEqual([]);
    expect(page.copies).toEqual([]);
    frame()!.focus();
    expect(await asked(own, token, 'files.save', { name: 'a.txt', text: 'a' })).toMatchObject({ ok: true });
    expect(await asked(own, token, 'clipboard.write', { text: 'a' })).toMatchObject({ ok: true, result: null });
  });

  it('saves one file at a time for the workspace: another while a Save dialog is up is busy', async () => {
    const { own, token } = await focused();
    let finish!: (outcome: DeliveryResult) => void;
    page.delivery = () => new Promise<DeliveryResult>((resolve) => {
      finish = resolve;
    });
    const first = request(own, token, 'files.save', { name: 'a.txt', text: 'a' });
    await settle();
    expect((await asked(own, token, 'files.save', { name: 'b.txt', text: 'b' })).error)
      .toEqual({ code: 'busy', message: 'files.save: a file is being saved already.' });
    expect(responses().some(response => response.id === first)).toBe(false);
    finish('cancelled');
    await settle();
    expect(responseTo(first)).toMatchObject({ ok: true, result: { result: 'cancelled' } });
    page.delivery = 'saved';
    expect(await asked(own, token, 'files.save', { name: 'b.txt', text: 'b' })).toMatchObject({ ok: true, result: { result: 'saved' } });
    expect(page.saves.map(save => save.name)).toEqual(['a.txt', 'b.txt']);
  });

  it('answers bad-params for a file it does not read, and saves nothing', async () => {
    const { own, token } = await focused();
    const type = (fields: object) => ({ name: 'a.txt', text: 'a', ...fields });
    const bad: unknown[] = [
      undefined, {}, { text: 'a' }, { name: 'a.txt' }, { name: 'a.txt', text: 'a', base64: 'YQ==' }, { name: 'a.txt', text: 7 },
      { name: 'a.bin', base64: 'not base64!' }, { name: 'a.bin', base64: 'data:text/plain;base64,YQ==' }, { name: 'a.bin', base64: 7 },
      type({ mime: 'text' }), type({ mime: 7 }), type({ mime: 'text/plain\r\nX-Other: 1' }), type({ path: '/etc' }),
      type({ filters: 'csv' }), type({ filters: Array(FRAME_MAX_FILE_FILTERS + 1).fill({ name: 'A', extensions: ['a'] }) }),
      type({ filters: [{ name: 'CSV', extensions: ['.csv'] }] }), type({ filters: [{ name: 'CSV', extensions: ['*.csv'] }] }),
      type({ filters: [{ name: '', extensions: ['csv'] }] }), type({ filters: [{ name: 'CSV', extensions: [] }] }),
      type({ filters: [{ name: 'CSV', extensions: 'csv' }] }), type({ filters: [{ name: 'CSV', extensions: ['csv'], more: true }] }),
      // More than a file may hold: as UTF-8, and as base64, which is refused before it is decoded.
      { name: 'a.txt', text: '\u00e9'.repeat(FRAME_MAX_SAVE_BYTES / 2 + 1) },
      { name: 'a.bin', base64: 'A'.repeat(Math.ceil(FRAME_MAX_SAVE_BYTES / 3) * 4 + 4) },
    ];
    for (const [at, params] of bad.entries()) {
      expect(await asked(own, token, 'files.save', params), `row ${at}`).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    }
    expect(page.saves).toEqual([]);
    // A type with its parameters, and a file type of several extensions, read.
    expect(await asked(own, token, 'files.save', type({ mime: 'text/csv; charset=utf-8', filters: [{ name: 'Archives', extensions: ['tar.gz', 'zip'] }] })))
      .toMatchObject({ ok: true });
  });

  it('copies the text it is given from the app\'s page; refuses what it does not read, and tells a copy that failed', async () => {
    const { own, token } = await focused();
    expect(await asked(own, token, 'clipboard.write', { text: 'Länge,1\n' })).toMatchObject({ ok: true, result: null });
    expect(page.copies).toEqual(['Länge,1\n']);
    for (const params of [undefined, {}, { text: 7 }, { text: 'a', html: '<b>a</b>' }, { text: '\u00e9'.repeat(FRAME_MAX_CLIPBOARD_BYTES / 2 + 1) }]) {
      expect((await asked(own, token, 'clipboard.write', params)).error.code).toBe('bad-params');
    }
    expect(page.copies).toHaveLength(1);
    // As a browser's clipboard refuses (a DOMException, an Error there; jsdom's is not one).
    page.copying = () => Promise.reject(Object.assign(new Error('Document is not focused.'), { name: 'NotAllowedError' }));
    expect((await asked(own, token, 'clipboard.write', { text: 'a' })).error).toEqual({ code: 'failed', message: 'Document is not focused.' });
  });

  it('refuses both on a page that lends no way out of the frame', async () => {
    workspace.dispose();
    await register([], SHEETS, { out: false });
    const own = open();
    const token = hello(own);
    frame()!.focus();
    expect((await asked(own, token, 'files.save', { name: 'a.txt', text: 'a' })).error)
      .toEqual({ code: 'failed', message: 'files.save: this FluidCAD cannot save files here.' });
    expect((await asked(own, token, 'clipboard.write', { text: 'a' })).error)
      .toEqual({ code: 'failed', message: 'clipboard.write: this FluidCAD cannot copy here.' });
    expect((await asked(own, token, 'page.print', { html: '<p>Quote</p>' })).error)
      .toEqual({ code: 'failed', message: 'page.print: this FluidCAD cannot print here.' });
  });
});

describe('FramedWorkspace: page.print', () => {
  /** A print the page holds open until the test ends it: what it came to, or why it failed. */
  function held(): { end(outcome: PrintOutcome | Error): void } {
    let end!: (outcome: PrintOutcome | Error) => void;
    page.printing = (_request: PrintRequest, signal: AbortSignal) => new Promise<PrintOutcome>((resolve, reject) => {
      end = outcome => (outcome instanceof Error ? reject(outcome) : resolve(outcome));
      signal.addEventListener('abort', () => reject(new Error('The workspace closed before the print was over.')));
    });
    return { end: outcome => end(outcome) };
  }

  it('hands the page\'s print host the document, its title on one line and pdf, and tells the frame what the print came to', async () => {
    const { own, token } = await focused();
    for (const outcome of ['printed', 'cancelled', 'saved', 'closed'] as const) {
      page.printing = outcome;
      expect(await asked(own, token, 'page.print', { html: '<p>Quote</p>', title: 'Quote', pdf: outcome === 'saved' }))
        .toMatchObject({ ok: true, result: { result: outcome } });
    }
    expect(await asked(own, token, 'page.print', { html: '<p>Quote</p>', title: `  Quote\n for\tAcme ${'x'.repeat(300)}` })).toMatchObject({ ok: true });
    expect(await asked(own, token, 'page.print', { html: '<p>Quote</p>', title: ' \n ' })).toMatchObject({ ok: true });
    expect(await asked(own, token, 'page.print', { html: '<p>Quote</p>', title: null })).toMatchObject({ ok: true });
    expect(page.prints.map(print => print.request)).toEqual([
      { html: '<p>Quote</p>', title: 'Quote', pdf: false },
      { html: '<p>Quote</p>', title: 'Quote', pdf: false },
      { html: '<p>Quote</p>', title: 'Quote', pdf: true },
      { html: '<p>Quote</p>', title: 'Quote', pdf: false },
      { html: '<p>Quote</p>', title: `Quote for Acme ${'x'.repeat(300)}`.slice(0, 200), pdf: false },
      { html: '<p>Quote</p>', title: null, pdf: false },
      { html: '<p>Quote</p>', title: null, pdf: false },
    ]);
  });

  it('prints only while the workspace\'s frame has the focus: otherwise denied, and nothing is printed', async () => {
    const { own, token } = await fresh([]);
    document.body.appendChild(document.createElement('button')).focus();
    expect((await asked(own, token, 'page.print', { html: '<p>Quote</p>' })).error)
      .toEqual({ code: 'denied', message: 'page.print prints only from a click in the workspace.' });
    ref<HTMLButtonElement>('fit').focus();
    expect((await asked(own, token, 'page.print', { html: '<p>Quote</p>' })).error.code).toBe('denied');
    expect(page.prints).toEqual([]);
  });

  it('answers bad-params for a document it does not read, and prints nothing', async () => {
    const { own, token } = await focused();
    const bad: unknown[] = [
      undefined, {}, { html: '' }, { html: ' \n ' }, { html: 7 }, { html: '<p>a</p>', title: 7 }, { html: '<p>a</p>', pdf: 'yes' },
      { html: '<p>a</p>', script: 'print()' }, { html: '\u00e9'.repeat(FRAME_MAX_PRINT_BYTES / 2 + 1) },
    ];
    for (const [at, params] of bad.entries()) {
      expect(await asked(own, token, 'page.print', params), `row ${at}`).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    }
    expect(page.prints).toEqual([]);
  });

  it('prints one document at a time for the workspace, answers when the dialog closes, and gives the keyboard back to the frame', async () => {
    const { own, token } = await focused();
    const print = held();
    const first = request(own, token, 'page.print', { html: '<p>One</p>' });
    await settle();
    expect((await asked(own, token, 'page.print', { html: '<p>Two</p>' })).error).toEqual({ code: 'busy', message: 'page.print: a print is open already.' });
    expect(responses().some(response => response.id === first)).toBe(false);
    // The print dialog took the keyboard.
    document.body.appendChild(document.createElement('button')).focus();
    print.end('closed');
    await settle();
    expect(responseTo(first)).toMatchObject({ ok: true, result: { result: 'closed' } });
    expect(document.activeElement).toBe(frame());
    page.printing = 'printed';
    expect(await asked(own, token, 'page.print', { html: '<p>Two</p>' })).toMatchObject({ ok: true, result: { result: 'printed' } });
    expect(page.prints.map(({ request: { html } }) => html)).toEqual(['<p>One</p>', '<p>Two</p>']);
  });

  it('tells a print that failed as failed, with its sentence, and prints again after', async () => {
    const { own, token } = await focused();
    const print = held();
    const id = request(own, token, 'page.print', { html: '<p>One</p>' });
    await settle();
    print.end(new Error('The print did not start in 60 seconds.'));
    await settle();
    expect(responseTo(id).error).toEqual({ code: 'failed', message: 'The print did not start in 60 seconds.' });
    page.printing = 'printed';
    expect(await asked(own, token, 'page.print', { html: '<p>Two</p>' })).toMatchObject({ ok: true });
  });

  it('ends the print when the workspace closes; opened again, it prints anew', async () => {
    const { own, token } = await focused();
    held();
    request(own, token, 'page.print', { html: '<p>One</p>' });
    await settle();
    const { signal } = page.prints[0];
    expect(signal.aborted).toBe(false);
    workspace.setOpen(false);
    expect(signal.aborted).toBe(true);
    await settle();
    const again = open();
    const next = hello(again);
    frame()!.focus();
    page.printing = 'printed';
    expect(await asked(again, next, 'page.print', { html: '<p>Two</p>' })).toMatchObject({ ok: true, result: { result: 'printed' } });
  });
});

describe('FramedWorkspace: the selection, with selection', () => {
  it('selection.get answers the faces and edges selected, as plain data; selection.clear selects nothing', async () => {
    const { own, token } = await fresh(['selection']);
    page.selected = [
      { shapeId: 's1', sub: { type: 'face', index: 4 } },
      { shapeId: 's2', sub: { type: 'edge', index: 1 }, instanceId: 'i7' },
      { shapeId: 's3', sub: { type: 'vertex', index: 0 } },
    ];
    expect(responseTo(request(own, token, 'selection.get')).result).toEqual([
      { shapeId: 's1', sub: { type: 'face', index: 4 }, instanceId: null },
      { shapeId: 's2', sub: { type: 'edge', index: 1 }, instanceId: 'i7' },
    ]);
    expect(responseTo(request(own, token, 'selection.clear'))).toMatchObject({ ok: true, result: null });
    expect(page.selectionClears).toBe(1);
    expect(responseTo(request(own, token, 'selection.get', {}))).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    expect(responseTo(request(own, token, 'selection.clear', { all: true }))).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    expect(page.selectionClears).toBe(1);
  });

  it('tells the frame the selection when the user changes it, while the frame lives', async () => {
    await fresh(['selection']);
    expect(page.selectionListeners).toHaveLength(1);
    page.selected = [{ shapeId: 's1', sub: { type: 'face', index: 4 } }];
    page.selectionListeners.forEach(listener => listener());
    expect(events('selection')).toEqual([
      envelope({ type: 'event', name: 'selection', data: [{ shapeId: 's1', sub: { type: 'face', index: 4 }, instanceId: null }] }),
    ]);
    workspace.setOpen(false);
    expect(page.selectionListeners).toEqual([]);
  });

  it('tells what is under the pointer as hover, when it changes: the shape, and of what was hit its type and index only', async () => {
    await fresh(['selection']);
    const vertex = { type: 'vertex' as const, index: 3, position: { x: 1, y: 2, z: 3 }, alternates: [{ shapeId: 'other', index: 9 }] };
    host.handleModelHover('s1', { type: 'face', index: 2 });
    host.handleModelHover('s1', { type: 'face', index: 2 });
    host.handleModelHover('s1', vertex);
    host.handleModelHover(null, null);
    host.handleModelHover(null, null);
    expect(events('hover').map(event => event.data)).toEqual([
      { shapeId: 's1', sub: { type: 'face', index: 2 } },
      { shapeId: 's1', sub: { type: 'vertex', index: 3 } },
      { shapeId: null, sub: null },
    ]);
  });
});

describe('FramedWorkspace: model.highlight, with selection', () => {
  it('lights the entries, each made of the fields a highlight has, and an empty list clears them', async () => {
    const { own, token } = await fresh(['selection']);
    const entries = [
      { shapeId: 's1', kind: 'face', index: 0 },
      { shapeId: 's2', kind: 'edge', index: 12, instanceId: 'i7', color: '#e5484d', dim: true },
      // A shape the scene does not have lights nothing, and is answered as any other.
      { shapeId: 'no-such-shape', kind: 'face', index: 999999 },
    ];
    expect(responseTo(request(own, token, 'model.highlight', { entries }))).toEqual(envelope({ type: 'response', id: ids, ok: true, result: null }));
    expect(page.draws).toEqual([entries]);
    expect(responseTo(request(own, token, 'model.highlight', { entries: [] }))).toMatchObject({ ok: true });
    expect(page.draws[1]).toEqual([]);
  });

  it('lights a whole solid: kind "solid" with no index, in an instance, in a colour, faint; each counted as one entry', async () => {
    const { own, token } = await fresh(['selection']);
    const entries = [
      { shapeId: 's1', kind: 'solid' },
      { shapeId: 's2', kind: 'solid', instanceId: 'i7', color: '#2f6ff0', dim: true },
      { shapeId: 's2', kind: 'face', index: 3 },
    ];
    expect(responseTo(request(own, token, 'model.highlight', { entries }))).toMatchObject({ ok: true });
    // Handed to the viewport as they came: the host draws a solid as every face of its mesh.
    expect(page.draws).toEqual([entries]);
    const solid = { shapeId: 's1', kind: 'solid' };
    expect(responseTo(request(own, token, 'model.highlight', { entries: Array.from({ length: FRAME_MAX_HIGHLIGHTS }, () => solid) }))).toMatchObject({ ok: true });
    expect(responseTo(request(own, token, 'model.highlight', { entries: Array.from({ length: FRAME_MAX_HIGHLIGHTS + 1 }, () => solid) })))
      .toMatchObject({ ok: false, error: { code: 'bad-params' } });
  });

  it('refuses a solid with an index, and an index with no face or edge, and lights nothing', async () => {
    const { own, token } = await fresh(['selection']);
    for (const entry of [
      { shapeId: 's1', kind: 'solid', index: 0 },
      { shapeId: 's1', kind: 'solid', index: null },
      { shapeId: 's1', kind: 'face' },
      { shapeId: 's1', kind: 'edge' },
      { shapeId: '', kind: 'solid' },
      { kind: 'solid' },
      { shapeId: 's1', kind: 'solid', instanceId: '' },
      { shapeId: 's1', kind: 'solid', color: 'blue' },
      { shapeId: 's1', kind: 'solid', dim: 'yes' },
      { shapeId: 's1', kind: 'solid', faces: [0, 1] },
      { shapeId: 's1', kind: 'body' },
    ]) {
      expect(responseTo(request(own, token, 'model.highlight', { entries: [entry] })), JSON.stringify(entry)).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    }
    expect(page.draws).toEqual([]);
  });

  it('answers bad-params for a field a highlight does not have, and for any other shape, and lights nothing', async () => {
    const { own, token } = await fresh(['selection']);
    const good = { shapeId: 's1', kind: 'face', index: 0 };
    const bad: unknown[] = [
      undefined, [good], {}, { entries: good }, { entries: [good], more: 1 },
      { entries: [{ ...good, opacity: 0.5 }] },
      { entries: [{ ...good, object: {} }] },
      { entries: [good, 'face'] },
      { entries: [[good]] },
      { entries: [{ kind: 'face', index: 0 }] },
      { entries: [{ ...good, shapeId: '' }] },
      { entries: [{ ...good, shapeId: 's'.repeat(129) }] },
      { entries: [{ ...good, kind: 'vertex' }] },
      { entries: [{ ...good, index: -1 }] },
      { entries: [{ ...good, index: 1.5 }] },
      { entries: [{ ...good, index: '0' }] },
      { entries: [{ ...good, instanceId: 7 }] },
      { entries: [{ ...good, color: 'red' }] },
      { entries: [{ ...good, color: 'url(https://elsewhere)' }] },
      { entries: [{ ...good, dim: 1 }] },
      { entries: Array.from({ length: FRAME_MAX_HIGHLIGHTS + 1 }, () => good) },
    ];
    for (const [at, params] of bad.entries()) {
      expect(responseTo(request(own, token, 'model.highlight', params)), `row ${at}`).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    }
    expect(page.draws).toEqual([]);
    expect(responseTo(request(own, token, 'model.highlight', { entries: Array.from({ length: FRAME_MAX_HIGHLIGHTS }, () => good) }))).toMatchObject({ ok: true });
  });

  it('what a frame lit goes out with the frame: the workspace closed, and the document replaced with the workspace still open', async () => {
    const { own, token } = await fresh(['selection']);
    request(own, token, 'model.highlight', { entries: [{ shapeId: 's1', kind: 'face', index: 0 }] });
    workspace.setOpen(false);
    expect(page.draws.at(-1)).toEqual([]);
    const again = open();
    request(again, hello(again), 'model.highlight', { entries: [{ shapeId: 's1', kind: 'face', index: 0 }] });
    forget();
    say(again, envelope({ type: 'hello', api: 1 }));
    expect(workspace.isOpen).toBe(true);
    expect(page.draws).toEqual([[]]);
    // A frame that lit nothing clears nothing: another workspace's light stays.
    hidden(ref('left')) || ref<HTMLButtonElement>('left-reload').click();
    hello(listen());
    forget();
    say(frame()!.contentWindow, envelope({ type: 'hello', api: 1 }));
    expect(page.draws).toEqual([]);
  });
});

describe('FramedWorkspace: model.open, a picked file\'s tab', () => {
  /** The workspace open with no permission, greeted, holding {@link PICKED}; its frame given the focus unless `focus` is false. */
  async function holding(focus = true): Promise<{ own: Window; token: string }> {
    const { own, token } = await fresh([]);
    grantPick();
    if (focus) {
      frame()!.focus();
    }
    return { own, token };
  }

  it('opens the tab of a project file the user picked, by its path and export or its path alone, from a click; answers nothing', async () => {
    const { own, token } = await holding();
    const id = request(own, token, 'model.open', { path: 'parts/bracket.part.js', exportName: 'bracket' });
    await settle();
    expect(responseTo(id)).toEqual(envelope({ type: 'response', id, ok: true, result: null }));
    // The page is handed the pick's own absolute path, which the frame never named nor is told.
    expect(page.opened).toEqual(['/ws/parts/bracket.part.js']);
    const bare = request(own, token, 'model.open', { path: 'parts/bracket.part.js' });
    await settle();
    expect(responseTo(bare)).toMatchObject({ ok: true, result: null });
    expect(page.opened).toEqual(['/ws/parts/bracket.part.js', '/ws/parts/bracket.part.js']);
    expect(JSON.stringify(sent).includes('/ws/')).toBe(false);
  });

  it('opens only while the workspace\'s frame has the focus: otherwise denied, before the picks are looked at', async () => {
    const { own, token } = await holding(false);
    document.body.appendChild(document.createElement('button')).focus();
    for (const path of ['parts/bracket.part.js', 'parts/never-picked.part.js']) {
      const refused = responseTo(request(own, token, 'model.open', { path, exportName: 'bracket' }));
      expect(refused.error).toEqual({ code: 'denied', message: 'model.open opens a file only while the workspace has the focus: call it from a click in the workspace.' });
    }
    await settle();
    expect(page.opened).toEqual([]);
  });

  it('refuses a file not picked for this workspace, whether it exists or not, and an export the pick is not of', async () => {
    const { own, token } = await holding();
    const denied = { code: 'denied', message: 'model.open: that file was not chosen for this workspace in the part picker.' };
    for (const params of [
      { path: 'parts/plate.part.js', exportName: 'plate' },
      { path: 'parts/bracket.part.js', exportName: 'other' },
      { path: '/ws/parts/bracket.part.js', exportName: 'bracket' },
      { path: '../outside.part.js' },
      { path: 'parts/bracket.fluid.js' },
    ]) {
      expect(responseTo(request(own, token, 'model.open', params)).error, JSON.stringify(params)).toEqual(denied);
    }
    // A pick held for another document, or by another workspace, is not this frame's.
    picks.forget(SHEETS.id, null, null);
    picks.grant(SHEETS.id, JOB, PICKED);
    picks.grant('@acme/other:workspace', null, PICKED);
    expect(responseTo(request(own, token, 'model.open', { path: 'parts/bracket.part.js', exportName: 'bracket' })).error).toEqual(denied);
    await settle();
    expect(page.opened).toEqual([]);
  });

  it('refuses a pick of an installed package, which is read-only and has no tab', async () => {
    const { own, token } = await holding();
    const refused = responseTo(request(own, token, 'model.open', { path: '@acme/kit/spacer.part.js', exportName: 'spacer' }));
    expect(refused.error).toEqual({ code: 'failed', message: 'model.open: installed packages are read-only and have no tab.' });
    await settle();
    expect(page.opened).toEqual([]);
  });

  it('answers bad-params for any other shape, and failed when the page opens no tab or cannot open the file', async () => {
    const { own, token } = await holding();
    for (const params of [undefined, null, 7, {}, { path: '' }, { path: 3 }, { path: 'parts/bracket.part.js', exportName: '' },
      { path: 'parts/bracket.part.js', exportName: 4 }, { path: 'parts/bracket.part.js', line: 3 }]) {
      expect(responseTo(request(own, token, 'model.open', params)), JSON.stringify(params)).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    }
    page.openAnswer = async () => {
      throw new Error('The file is not there.');
    };
    const id = request(own, token, 'model.open', { path: 'parts/bracket.part.js', exportName: 'bracket' });
    await settle();
    expect(responseTo(id).error).toEqual({ code: 'failed', message: 'The file is not there.' });

    // A page with no tabs (no editor): refused, nothing opened.
    workspace.dispose();
    await register([], SHEETS, { openModel: false });
    const again = open();
    const next = hello(again);
    grantPick();
    frame()!.focus();
    forget();
    const none = request(again, next, 'model.open', { path: 'parts/bracket.part.js', exportName: 'bracket' });
    await settle();
    expect(responseTo(none).error).toEqual({ code: 'failed', message: 'model.open: this FluidCAD cannot open files here.' });
    expect(page.opened).toEqual([]);
  });
});

describe('FramedWorkspace: model.resetPose, the assembly back as it opens', () => {
  /** The workspace open with no permission, greeted; its frame given the focus unless `focus` is false. */
  async function ready(focus = true): Promise<{ own: Window; token: string }> {
    const { own, token } = await fresh([]);
    if (focus) {
      frame()!.focus();
    }
    return { own, token };
  }

  it('puts every instance back, or the ones it names, from a click; answers nothing', async () => {
    const { own, token } = await ready();
    const all = await asked(own, token, 'model.resetPose', undefined);
    expect(all).toMatchObject({ ok: true, result: null });
    const some = await asked(own, token, 'model.resetPose', { instances: ['inst-0', 'asm-0/inst-1'] });
    expect(some).toMatchObject({ ok: true, result: null });
    expect(page.resets).toEqual([null, ['inst-0', 'asm-0/inst-1']]);
  });

  it('moves the parts only while the workspace\'s frame has the focus', async () => {
    const { own, token } = await ready(false);
    document.body.appendChild(document.createElement('button')).focus();
    const refused = await asked(own, token, 'model.resetPose', {});
    expect(refused.error).toEqual({ code: 'denied', message: 'model.resetPose moves the parts only while the workspace has the focus: call it from a click in the workspace.' });
    expect(page.resets).toEqual([]);
  });

  it('refuses a list that is not one of instance ids, before anything moves', async () => {
    const { own, token } = await ready();
    for (const instances of ['inst-0', [], [''], [7], Array.from({ length: 2001 }, (_, i) => `inst-${i}`)]) {
      expect(await asked(own, token, 'model.resetPose', { instances }), JSON.stringify(instances).slice(0, 40)).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    }
    expect(page.resets).toEqual([]);
  });

  it('says so when no assembly is on screen, when a part is being dragged, and where the page cannot move parts', async () => {
    const { own, token } = await ready();
    page.resetAnswer = 'none';
    expect((await asked(own, token, 'model.resetPose', {})).error).toEqual({ code: 'failed', message: 'model.resetPose: the model on screen is not an assembly.' });
    page.resetAnswer = 'busy';
    expect((await asked(own, token, 'model.resetPose', {})).error).toEqual({ code: 'failed', message: 'model.resetPose: a part is being dragged.' });

    workspace.dispose();
    await register([], SHEETS, { resetPose: false });
    const again = open();
    const next = hello(again);
    frame()!.focus();
    forget();
    expect((await asked(again, next, 'model.resetPose', {})).error).toEqual({ code: 'failed', message: 'model.resetPose: this FluidCAD cannot move the parts here.' });
  });
});

describe('FramedWorkspace: a pick, with selection', () => {
  it('model.pick arms a pick under the workspace\'s name and answers its number; clicks come as pick, of what was hit the type and index only', async () => {
    const { own, token } = await fresh(['selection']);
    expect(responseTo(request(own, token, 'model.pick', { hint: '  Click\n a\tface \u0007 to lay flat ' })).result).toEqual({ pick: 1 });
    expect(host.isPicking).toBe(true);
    expect(pickHint()!.textContent).toBe('Sheets: Click a face to lay flat');
    host.handleClick('s1', { type: 'face', index: 3 });
    host.handleClick('s2', { type: 'vertex', index: 1, position: { x: 1, y: 2, z: 3 } });
    host.handleClick(null, null);
    expect(events('pick').map(event => event.data)).toEqual([
      { pick: 1, shapeId: 's1', sub: { type: 'face', index: 3 } },
      { pick: 1, shapeId: 's2', sub: { type: 'vertex', index: 1 } },
      { pick: 1, shapeId: null, sub: null },
    ]);
    // The pick stays armed over a click.
    expect(host.isPicking).toBe(true);
  });

  it('cuts the hint to its limit, and refuses one that is not a line of text', async () => {
    const { own, token } = await fresh(['selection']);
    request(own, token, 'model.pick', { hint: 'x'.repeat(FRAME_HINT_MAX_CHARS + 300) });
    expect(pickHint()!.textContent).toBe(`Sheets: ${'x'.repeat(FRAME_HINT_MAX_CHARS)}`);
    request(own, token, 'model.endPick', { pick: 1 });
    forget();
    for (const [at, params] of [undefined, {}, { hint: '' }, { hint: ' \n\t ' }, { hint: 7 }, { hint: ['Click'] }, { hint: 'Click', html: '<b>' }].entries()) {
      expect(responseTo(request(own, token, 'model.pick', params)), `row ${at}`).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    }
    expect(page.picksStarted).toBe(0);
    expect(host.isPicking).toBe(false);
  });

  it('Esc ends the pick and the frame is told pick-cancelled; clicks after it are not the frame\'s', async () => {
    const { own, token } = await fresh(['selection']);
    request(own, token, 'model.pick', { hint: 'Click a face' });
    escape();
    expect(host.isPicking).toBe(false);
    expect(events('pick-cancelled')).toEqual([envelope({ type: 'event', name: 'pick-cancelled', data: { pick: 1 } })]);
    host.handleClick('s1', { type: 'face', index: 3 });
    expect(events('pick')).toEqual([]);
    // Ending a pick that ended already is answered, and does nothing.
    expect(responseTo(request(own, token, 'model.endPick', { pick: 1 }))).toMatchObject({ ok: true });
  });

  it('model.endPick ends the frame\'s pick, and refuses a number the frame was never given', async () => {
    const { own, token } = await fresh(['selection']);
    request(own, token, 'model.pick', { hint: 'Click a face' });
    for (const [at, params] of [undefined, {}, { pick: 2 }, { pick: 0 }, { pick: -1 }, { pick: '1' }, { pick: 1.5 }, { pick: 1, all: true }].entries()) {
      expect(responseTo(request(own, token, 'model.endPick', params)), `row ${at}`).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    }
    expect(host.isPicking).toBe(true);
    expect(responseTo(request(own, token, 'model.endPick', { pick: 1 }))).toMatchObject({ ok: true, result: null });
    expect(host.isPicking).toBe(false);
    expect(pickHint()!.classList.contains('hidden')).toBe(true);
    expect(events('pick-cancelled')).toEqual([]);
    expect(responseTo(request(own, token, 'model.endPick', { pick: 1 }))).toMatchObject({ ok: true });
    expect(page.picksEnded).toBe(1);
  });

  it('one pick a frame: a second model.pick ends the first, and the clicks are the second\'s', async () => {
    const { own, token } = await fresh(['selection']);
    request(own, token, 'model.pick', { hint: 'One' });
    expect(responseTo(request(own, token, 'model.pick', { hint: 'Two' })).result).toEqual({ pick: 2 });
    expect(page.picksEnded).toBe(1);
    expect(pickHint()!.textContent).toBe('Sheets: Two');
    host.handleClick('s1', { type: 'face', index: 3 });
    expect(events('pick').map(event => event.data.pick)).toEqual([2]);
    // Ending the first again leaves the second armed.
    expect(responseTo(request(own, token, 'model.endPick', { pick: 1 }))).toMatchObject({ ok: true });
    expect(host.isPicking).toBe(true);
  });

  it('the pick ends with the frame: the workspace closed, the document replaced, the page reloaded after no hello', async () => {
    const { own, token } = await fresh(['selection']);
    request(own, token, 'model.pick', { hint: 'Click a face' });
    workspace.setOpen(false);
    expect(host.isPicking).toBe(false);
    expect(page.picksEnded).toBe(1);

    const second = open();
    request(second, hello(second), 'model.pick', { hint: 'Click a face' });
    expect(host.isPicking).toBe(true);
    say(second, envelope({ type: 'hello', api: 1 }));
    expect(workspace.isOpen).toBe(true);
    expect(frame()).toBeNull();
    expect(host.isPicking).toBe(false);
    // What the dead frame's pick would have said goes nowhere.
    host.handleClick('s1', { type: 'face', index: 3 });
    escape();

    ref<HTMLButtonElement>('left-reload').click();
    const third = listen();
    request(third, hello(third), 'model.pick', { hint: 'Click a face' });
    expect(host.isPicking).toBe(true);
    workspace.dispose();
    expect(host.isPicking).toBe(false);
    expect(sent.filter(message => message.type === 'event')).toEqual([]);
  });

  it('another workspace\'s pick takes the clicks: the frame is told pick-cancelled, and hears no more clicks', async () => {
    const { own, token } = await fresh(['selection']);
    let other: any;
    host.register({ id: 'steps', title: 'Steps', slot: 'bottom' }, {
      mount: (context) => {
        other = context;
        return {};
      },
    });
    request(own, token, 'model.pick', { hint: 'Click a face' });
    const theirs = vi.fn();
    other.model.pick({ hint: 'Theirs', onPick: theirs });
    expect(events('pick-cancelled').map(event => event.data)).toEqual([{ pick: 1 }]);
    host.handleClick('s1', { type: 'face', index: 3 });
    expect(theirs).toHaveBeenCalledTimes(1);
    expect(events('pick')).toEqual([]);
    // The frame ending its ended pick leaves the other workspace's armed.
    expect(responseTo(request(own, token, 'model.endPick', { pick: 1 }))).toMatchObject({ ok: true });
    expect(host.isPicking).toBe(true);
    workspace.setOpen(false);
    expect(host.isPicking).toBe(true);
  });
});

describe('FramedWorkspace: the session values follow the file on screen', () => {
  // WP 5.9: a split workspace belongs to the models it was opened on. Open on
  // two, it is one workspace whose frame stays up as they come and go, told each
  // one's values; open on one, it is closed on the other, its frame down.
  it('tells the frame session when a render brings another model it is open on, and nothing while the file stays', async () => {
    const { own, token } = await fresh([]);
    host.handleSceneRendered(RENDER);
    request(own, token, 'session.set', { key: 'zoom', value: 2 });
    host.handleSceneRendered(RENDER);
    expect(events('session')).toEqual([]);
    // Opened on the other model too.
    page.file = '/ws/other.fluid.js';
    host.handleSceneRendered({ ...RENDER, filePath: page.file });
    const other = open({ sheet: 'b' });
    const otherToken = hello(other);
    expect(sent.find(message => message.type === 'init').sessionValues).toEqual({});
    request(other, otherToken, 'session.set', { key: 'zoom', value: 5 });
    host.handleSceneRendered({ ...RENDER, filePath: page.file });
    expect(events('session')).toEqual([]);
    // Back on the first: the same frame, told that model's values, then what it was shown there.
    page.file = RENDER.filePath;
    host.handleSceneRendered(RENDER);
    expect(frame()!.contentWindow).toBe(other);
    expect(events('session').map(event => event.data)).toEqual([{ sessionValues: { zoom: 2 } }]);
    expect(events('show').map(event => event.data)).toEqual([{ args: null }]);
    page.file = '/ws/other.fluid.js';
    host.handleSceneRendered({ ...RENDER, filePath: page.file });
    expect(events('session').map(event => event.data)).toEqual([{ sessionValues: { zoom: 2 } }, { sessionValues: { zoom: 5 } }]);
    expect(events('show').map(event => event.data)).toEqual([{ args: null }, { args: { sheet: 'b' } }]);
    // A workspace with no permission is told its own values, and nothing of the render.
    expect(events('scene')).toEqual([]);
    expect(JSON.stringify(sent)).not.toContain('SCENE-SECRET');
  });

  it('is taken down on a model it is not open on, running nothing there, and built again on its model with that model\'s values and arguments', async () => {
    workspace.dispose();
    page.file = RENDER.filePath;
    await register([]);
    host.handleSceneRendered(RENDER);
    const own = open({ command: 'nest', args: { sheet: 2 } });
    const token = hello(own);
    request(own, token, 'session.set', { key: 'zoom', value: 2 });
    page.file = '/ws/other.fluid.js';
    host.handleSceneRendered({ ...RENDER, filePath: page.file });
    expect(workspace.isOpen).toBe(false);
    expect(frame()).toBeNull();
    expect(themeListeners).toEqual([]);
    // What the gone frame asks is heard by no one.
    sent = [];
    request(own, token, 'session.set', { key: 'zoom', value: 9 });
    expect(sent).toEqual([]);
    page.file = RENDER.filePath;
    host.handleSceneRendered(RENDER);
    expect(workspace.isOpen).toBe(true);
    const again = listen();
    // A detached frame's window can't be printed: compared as a flag.
    expect(again === own).toBe(false);
    hello(again);
    const init = sent.find(message => message.type === 'init');
    expect(init.token).not.toBe(token);
    expect(init.sessionValues).toEqual({ zoom: 2 });
    expect(init.show).toEqual({ args: { command: 'nest', args: { sheet: 2 } } });
  });
});

describe('FramedWorkspace: the page\'s errors', () => {
  it('shows what the frame reported as a badge in the title bar, as text, and starts clean on a new frame', () => {
    const own = open();
    hello(own);
    say(own, envelope({ type: 'error', message: '<img src=x onerror=alert(1)>' }));
    say(own, envelope({ type: 'error', message: 'second' }));
    const badge = ref<HTMLButtonElement>('errors');
    expect(workspace.surface.header.contains(badge)).toBe(true);
    expect(hidden(badge)).toBe(false);
    expect(badge.textContent).toBe('2 errors');
    const list = ref('error-list');
    expect(hidden(list)).toBe(true);
    badge.click();
    expect(hidden(list)).toBe(false);
    expect([...list.children].map(item => item.textContent)).toEqual(['<img src=x onerror=alert(1)>', 'second']);
    expect(list.querySelector('img')).toBeNull();
    workspace.setOpen(false);
    open();
    expect(hidden(ref('errors'))).toBe(true);
  });
});

describe('FramedWorkspace: the document whose tab opened the workspace', () => {
  it('shows the frame where the document and its model are, from the project\'s root, never the absolute path', async () => {
    const own = openOnDocument();
    hello(own);
    expect(sent[0].show).toEqual({ args: JOB_ARGS });
    expect(JSON.stringify(sent)).not.toContain('/ws/');
  });

  it('reads the document\'s text, and writes it whole, through the page', async () => {
    const own = openOnDocument();
    const token = hello(own);
    const read = request(own, token, 'document.read');
    await settle();
    expect(responseTo(read)).toEqual(envelope({ type: 'response', id: read, ok: true, result: { text: '{"model":"../parts/bracket.fluid.js"}' } }));
    expect(page.documentReads).toEqual([JOB]);
    const write = request(own, token, 'document.write', { text: '{"model":"../parts/plate.fluid.js"}' });
    await settle();
    await settle();
    expect(responseTo(write)).toMatchObject({ ok: true });
    expect(page.documentWrites).toEqual([{ absPath: JOB, text: '{"model":"../parts/plate.fluid.js"}' }]);
    // The answers carried no path.
    expect(JSON.stringify(sent)).not.toContain('/ws/');
  });

  it('writes one at a time, in the order the frame asked', async () => {
    const own = openOnDocument();
    const token = hello(own);
    const ids = ['1', '2', '3'].map(text => request(own, token, 'document.write', { text }));
    for (let i = 0; i < 6; i += 1) {
      await settle();
    }
    expect(page.documentWrites.map(write => write.text)).toEqual(['1', '2', '3']);
    expect(ids.map(id => responseTo(id).ok)).toEqual([true, true, true]);
  });

  it('refuses both for a workspace its launcher opened, naming no file', async () => {
    const own = open();
    const token = hello(own);
    const read = request(own, token, 'document.read');
    const write = request(own, token, 'document.write', { text: 'x' });
    await settle();
    expect(responseTo(read).error).toEqual({ code: 'failed', message: 'document.read: this workspace was not opened on a document.' });
    expect(responseTo(write).error).toEqual({ code: 'failed', message: 'document.write: this workspace was not opened on a document.' });
    expect(page.documentReads).toEqual([]);
    expect(page.documentWrites).toEqual([]);
  });

  it('refuses both on a page that lends no way to reach the document', async () => {
    workspace.dispose();
    await register([], SHEETS, { documents: false });
    const own = openOnDocument();
    const token = hello(own);
    const read = request(own, token, 'document.read');
    await settle();
    expect(responseTo(read).error).toEqual({ code: 'failed', message: 'document.read: this workspace was not opened on a document.' });
  });

  it('refuses params that are not the text, and a text over the cap; a text longer than a request\'s usual cap is taken', async () => {
    const own = openOnDocument();
    const token = hello(own);
    const cases = [undefined, null, 'text', { text: 7 }, { text: 'x', more: 1 }];
    const ids = cases.map(params => request(own, token, 'document.write', params));
    const tooLong = request(own, token, 'document.write', { text: 'é'.repeat(FRAME_MAX_DOCUMENT_BYTES / 2 + 1) });
    const readWithParams = request(own, token, 'document.read', { path: '/etc/passwd' });
    const long = request(own, token, 'document.write', { text: 'x'.repeat(FRAME_MAX_MESSAGE_BYTES + 10) });
    for (let i = 0; i < 4; i += 1) {
      await settle();
    }
    for (const id of ids) {
      expect(responseTo(id).error.code).toBe('bad-params');
    }
    expect(responseTo(tooLong).error).toEqual({ code: 'bad-params', message: `document.write: "text" is at most ${FRAME_MAX_DOCUMENT_BYTES} bytes as UTF-8.` });
    expect(responseTo(readWithParams).error).toEqual({ code: 'bad-params', message: 'document.read takes no params.' });
    expect(responseTo(long)).toMatchObject({ ok: true });
    expect(page.documentWrites.map(write => write.text.length)).toEqual([FRAME_MAX_MESSAGE_BYTES + 10]);
    expect(page.documentReads).toEqual([]);
  });

  it('tells the frame why the page could not read or write', async () => {
    page.documents = {};
    const own = openOnDocument();
    const token = hello(own);
    const read = request(own, token, 'document.read');
    await settle();
    expect(responseTo(read).error).toEqual({ code: 'failed', message: 'The file is not there.' });
  });

  it('builds another frame for another document, whose reads reach that one; the first frame reaches nothing any more', async () => {
    const first = openOnDocument();
    const firstToken = hello(first);
    const firstFrame = frame();
    page.documents['/ws/cuts/other.job.json'] = '{}';
    const second = openOnDocument('/ws/cuts/other.job.json', { document: 'cuts/other.job.json', subject: null });
    expect(frame()).not.toBe(firstFrame);
    const secondToken = hello(second);
    expect(sent[0].show).toEqual({ args: { document: 'cuts/other.job.json', subject: null } });
    request(first, firstToken, 'document.read');
    const read = request(second, secondToken, 'document.read');
    await settle();
    expect(responseTo(read)).toMatchObject({ ok: true, result: { text: '{}' } });
    expect(page.documentReads).toEqual(['/ws/cuts/other.job.json']);
  });

  it('the same document shown again tells the frame up, and builds none', async () => {
    const own = openOnDocument();
    hello(own);
    const built = frame();
    host.openForDocument({ workspace: workspace.spec.id, subject: 'field' }, JOB, { ...JOB_ARGS, subject: null });
    expect(frame()).toBe(built);
    expect(events('show')).toEqual([envelope({ type: 'event', name: 'show', data: { args: { ...JOB_ARGS, subject: null } } })]);
  });

  it('writes asked for before the tab was left are made, to that document; one asked after is refused', async () => {
    const own = openOnDocument();
    const token = hello(own);
    request(own, token, 'document.write', { text: 'first' });
    request(own, token, 'document.write', { text: 'second' });
    host.leaveDocument();
    for (let i = 0; i < 6; i += 1) {
      await settle();
    }
    expect(page.documentWrites).toEqual([{ absPath: JOB, text: 'first' }, { absPath: JOB, text: 'second' }]);
    // The workspace is closed and its frame gone: nothing it says is heard.
    expect(frame()).toBeNull();
  });
});

describe('FramedWorkspace: documents.create (WP D3)', () => {
  /** A workspace granted files, its frame greeted, the model on screen `file`. */
  async function maker(file: string | null = '/ws/shop/bench.part.js', options: Parameters<typeof register>[2] = {}): Promise<{ own: Window; token: string }> {
    workspace.dispose();
    page.file = file;
    await register(['files'], SHEETS, options);
    const own = open();
    return { own, token: hello(own) };
  }

  it('makes <name><suffix> of the package\'s own kind beside the model on screen, and answers its path from the project\'s root', async () => {
    const { own, token } = await maker();
    const id = request(own, token, 'documents.create', { id: 'quote', name: 'bench', text: '{"model":"shop/bench.part.js","total":42}' });
    await settle();
    await settle();
    expect(page.creates).toEqual([{ path: 'shop/bench.quote.json', text: '{"model":"shop/bench.part.js","total":42}' }]);
    expect(responseTo(id)).toEqual(envelope({ type: 'response', id, ok: true, result: { path: 'shop/bench.quote.json' } }));
    expect(page.openedTabs).toEqual([]);
    expect(JSON.stringify(sent)).not.toContain('/ws/');
  });

  it('answers the numbered path the page made it at when the name was taken', async () => {
    const { own, token } = await maker();
    page.createdAt = 'shop/bench-2.quote.json';
    const id = request(own, token, 'documents.create', { id: 'quote', name: 'bench', text: '{}' });
    await settle();
    await settle();
    expect(responseTo(id).result).toEqual({ path: 'shop/bench-2.quote.json' });
  });

  it('makes it at the project\'s root with no model on screen, one at the root, or one outside the project', async () => {
    for (const file of [null, '/ws/bench.part.js', '/elsewhere/bench.part.js']) {
      const { own, token } = await maker(file);
      page.creates = [];
      request(own, token, 'documents.create', { id: 'cut', name: 'plate cut 1', text: 'export default {};' });
      await settle();
      expect(page.creates.map(made => made.path), String(file)).toEqual(['plate cut 1.cut.js']);
    }
  });

  it('with open: true opens the file\'s tab once the frame has its answer', async () => {
    const { own, token } = await maker();
    page.createdAt = 'shop/bench-3.quote.json';
    const before = responses().length;
    const id = request(own, token, 'documents.create', { id: 'quote', name: 'bench', text: '{}', open: true });
    await settle();
    await settle();
    expect(responseTo(id)).toMatchObject({ ok: true, result: { path: 'shop/bench-3.quote.json' } });
    expect(page.openedTabs).toEqual([{ absPath: '/ws/shop/bench-3.quote.json', answers: before + 1 }]);
  });

  it('makes the file but opens no tab when the workspace closed before it was made', async () => {
    const { own, token } = await maker();
    request(own, token, 'documents.create', { id: 'quote', name: 'bench', text: '{}', open: true });
    workspace.setOpen(false);
    await settle();
    await settle();
    expect(page.creates).toHaveLength(1);
    expect(page.openedTabs).toEqual([]);
  });

  it('answers bad-params for a shape it does not read, a kind its package does not declare, or JSON that is not, and makes nothing', async () => {
    const { own, token } = await maker();
    const bad: unknown[] = [
      undefined,
      { name: 'bench', text: '{}' },
      { id: 7, name: 'bench', text: '{}' },
      { id: '', name: 'bench', text: '{}' },
      { id: 'q'.repeat(FRAME_ID_MAX_CHARS + 1), name: 'bench', text: '{}' },
      { id: 'quote', text: '{}' },
      { id: 'quote', name: '', text: '{}' },
      { id: 'quote', name: 7, text: '{}' },
      { id: 'quote', name: 'shop/bench', text: '{}' },
      { id: 'quote', name: '../bench', text: '{}' },
      { id: 'quote', name: 'shop\\bench', text: '{}' },
      { id: 'quote', name: '.bench', text: '{}' },
      { id: 'quote', name: 'bench.', text: '{}' },
      { id: 'quote', name: 'bench ', text: '{}' },
      { id: 'quote', name: '   ', text: '{}' },
      { id: 'quote', name: 'C:bench', text: '{}' },
      { id: 'quote', name: 'bench?', text: '{}' },
      { id: 'quote', name: 'bench\u0000', text: '{}' },
      { id: 'quote', name: 'b'.repeat(FRAME_DOCUMENT_NAME_MAX_CHARS + 1), text: '{}' },
      { id: 'quote', name: 'bench' },
      { id: 'quote', name: 'bench', text: 7 },
      { id: 'cut', name: 'bench', text: 'x'.repeat(FRAME_MAX_DOCUMENT_BYTES + 1) },
      { id: 'cut', name: 'bench', text: 'é'.repeat(FRAME_MAX_DOCUMENT_BYTES / 2 + 1) },
      { id: 'quote', name: 'bench', text: '{}', open: 'yes' },
      { id: 'quote', name: 'bench', text: '{}', folder: 'shop' },
      { id: 'quote', name: 'bench', text: '{}', package: '@acme/other' },
      { id: 'invoice', name: 'bench', text: '{}' },
      { id: '@acme/other:quote', name: 'bench', text: '{}' },
      { id: 'quote', name: 'bench', text: 'total: 42' },
      { id: 'quote', name: 'bench', text: '' },
    ];
    for (const [at, params] of bad.entries()) {
      expect(responseTo(request(own, token, 'documents.create', params)), `row ${at}`).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    }
    await settle();
    expect(page.creates).toEqual([]);
    // Only a .json kind is held to JSON; a name may hold spaces, dots and other letters.
    const id = request(own, token, 'documents.create', { id: 'cut', name: 'plaque v1.2 ünï', text: 'total: 42' });
    await settle();
    expect(responseTo(id)).toMatchObject({ ok: true, result: { path: 'shop/plaque v1.2 ünï.cut.js' } });
  });

  it('says what the page refused, as failed; and refuses when the page lends no way to make documents', async () => {
    const { own, token } = await maker();
    page.createFailure = new Error('shop/bench.quote.json and its numbered names up to 1000 already exist.');
    const id = request(own, token, 'documents.create', { id: 'quote', name: 'bench', text: '{}' });
    await settle();
    await settle();
    expect(responseTo(id).error).toEqual({ code: 'failed', message: 'shop/bench.quote.json and its numbered names up to 1000 already exist.' });
    const bare = await maker('/ws/shop/bench.part.js', { newDocuments: false });
    const refused = request(bare.own, bare.token, 'documents.create', { id: 'quote', name: 'bench', text: '{}' });
    await settle();
    expect(responseTo(refused).error).toEqual({ code: 'failed', message: 'documents.create: this workspace cannot make documents here.' });
  });
});

// ---------------------------------------------------------------------------
// The part picker (WP 5.10)
// ---------------------------------------------------------------------------

describe('FramedWorkspace: the part picker, from the page', () => {
  /** The workspace open and greeted, as a launcher opens it; the frame given the focus unless `focus` is false. */
  function greeted(focus = true): { own: Window; token: string } {
    const own = open();
    const token = hello(own);
    if (focus) {
      frame()!.focus();
    }
    return { own, token };
  }

  it('opens only while the workspace\'s frame has the focus: otherwise denied, and the picker never opens', async () => {
    const { own, token } = greeted(false);
    const outside = document.body.appendChild(document.createElement('button'));
    outside.focus();
    const refused = responseTo(request(own, token, 'parts.pick', {}));
    expect(refused).toEqual(envelope({
      type: 'response', id: refused.id, ok: false,
      error: { code: 'denied', message: 'parts.pick opens the picker only while the workspace has the focus: call it from a click in the workspace.' },
    }));
    // The workspace's own title bar holding the focus is not its frame either.
    ref<HTMLButtonElement>('fit').focus();
    expect(responseTo(request(own, token, 'parts.pick', {})).error.code).toBe('denied');
    expect(page.pickRequests).toEqual([]);
    // A click into the frame gives it the focus: now it opens.
    frame()!.focus();
    const id = request(own, token, 'parts.pick', {});
    await settle();
    expect(page.pickRequests).toHaveLength(1);
    expect(responseTo(id)).toMatchObject({ ok: true, result: { picked: PICKED_TOLD } });
  });

  it('answers each pick as its frame is told it: a path from the project\'s root, the export, the kind and the name; never the absolute path or the package', async () => {
    const { own, token } = greeted();
    const id = request(own, token, 'parts.pick', { multiple: true });
    await settle();
    expect(responseTo(id).result).toEqual({ picked: PICKED_TOLD });
    const said = JSON.stringify(sent);
    for (const never of ['/ws/', '/lib/', 'absPath', '0.1.0']) {
      expect(said.includes(never), never).toBe(false);
    }
    // The keyboard goes back to the frame the user clicked in.
    expect(document.activeElement).toBe(frame());
  });

  it('asks the picker for what the workspace asks, under the workspace\'s title: kinds, several, counts, and the hint on one line and cut', async () => {
    const { own, token } = greeted();
    page.picked = [{ ...PICKED[0], quantity: 3 }];
    const id = request(own, token, 'parts.pick', {
      kinds: ['assembly', 'assembly'], multiple: true, quantities: true, hint: `Choose\n the\tparts   to nest ${'x'.repeat(300)}`,
    });
    await settle();
    expect(page.pickRequests).toEqual([{
      workspace: 'Sheets', kinds: ['assembly'], multiple: true, quantities: true,
      hint: `Choose the parts to nest ${'x'.repeat(300)}`.slice(0, FRAME_HINT_MAX_CHARS),
    }]);
    expect(responseTo(id).result).toEqual({ picked: [{ ...PICKED_TOLD[0], quantity: 3 }] });
    // No params, or an empty object, is every default: both kinds, one export, no counts, no hint.
    for (const params of [undefined, {}, { hint: '  \n ' }]) {
      page.pickRequests = [];
      request(own, token, 'parts.pick', params);
      await settle();
      expect(page.pickRequests).toEqual([{ workspace: 'Sheets', kinds: ['part', 'assembly'], multiple: false, quantities: false, hint: null }]);
    }
  });

  it('answers null when the user cancels, and grants nothing', async () => {
    const { own, token } = greeted();
    page.picked = null;
    const id = request(own, token, 'parts.pick', {});
    await settle();
    expect(responseTo(id)).toMatchObject({ ok: true, result: null });
    expect(picks.list(SHEETS.id, null)).toEqual([]);
    const described = request(own, token, 'parts.describe', { path: 'parts/bracket.part.js', exportName: 'bracket' });
    await settle();
    expect(responseTo(described).error.code).toBe('denied');
  });

  it('answers bad-params for options it does not read, and opens nothing', async () => {
    const { own, token } = greeted();
    for (const params of [
      7, 'parts', [], { kinds: [] }, { kinds: ['sketch'] }, { kinds: 'part' }, { kinds: ['part', 3] },
      { multiple: 'yes' }, { quantities: 1 }, { hint: 7 }, { hint: '<b>x</b>', html: true },
    ]) {
      expect(responseTo(request(own, token, 'parts.pick', params)).error.code, JSON.stringify(params)).toBe('bad-params');
    }
    await settle();
    expect(page.pickRequests).toEqual([]);
  });

  it('one picker at a time: busy while this frame\'s is open, and while another workspace\'s is', async () => {
    const { own, token } = greeted();
    page.holdPicker = true;
    const first = request(own, token, 'parts.pick', {});
    expect(responseTo(request(own, token, 'parts.pick', {}))).toMatchObject({ ok: false, error: { code: 'busy', message: 'parts.pick: a part picker is open already.' } });
    page.picker!.answer([PICKED[0]]);
    await settle();
    expect(responseTo(first).result).toEqual({ picked: [PICKED_TOLD[0]] });
    // Another workspace's picker on screen.
    page.picker = { answer: () => {} };
    expect(responseTo(request(own, token, 'parts.pick', {})).error.code).toBe('busy');
    expect(page.pickRequests).toHaveLength(1);
  });

  it('closes the picker the frame opened when the frame is taken down; its answer reaches nobody and grants nothing', async () => {
    const { own, token } = greeted();
    page.holdPicker = true;
    request(own, token, 'parts.pick', {});
    workspace.setOpen(false);
    expect(page.pickerCancels).toBe(1);
    expect(page.picker).toBeNull();
    await settle();
    expect(responses()).toEqual([]);
    expect(picks.list(SHEETS.id, null)).toEqual([]);
  });

  it('refuses both methods on a page that lends no picker', async () => {
    workspace.dispose();
    await register([], SHEETS, { parts: false });
    const { own, token } = greeted();
    expect(responseTo(request(own, token, 'parts.pick', {})).error).toEqual({ code: 'failed', message: 'parts.pick: this FluidCAD has no part picker here.' });
    const described = request(own, token, 'parts.describe', { path: 'a.part.js', exportName: 'a' });
    await settle();
    expect(responseTo(described).error.code).toBe('denied');
  });
});

describe('FramedWorkspace: parts.describe', () => {
  /** The workspace open, greeted, and given {@link PICKED} by the user. */
  async function picked(onDocument = false): Promise<{ own: Window; token: string }> {
    const own = onDocument ? openOnDocument() : open();
    const token = hello(own);
    frame()!.focus();
    request(own, token, 'parts.pick', { multiple: true });
    await settle();
    return { own, token };
  }

  it('answers a pick the frame was told: the pick, its package, the unit, the parameters at their defaults, the configuration rows and a PNG', async () => {
    const { own, token } = await picked();
    const id = request(own, token, 'parts.describe', { path: '@acme/kit/spacer.part.js', exportName: 'spacer' });
    await settle();
    expect(page.describes).toEqual([PICKED[1]]);
    expect(responseTo(id).result).toEqual({
      path: '@acme/kit/spacer.part.js', exportName: 'spacer', kind: 'part', name: 'Spacer',
      package: { name: '@acme/kit', version: '0.1.0' },
      unit: 'mm',
      parameters: [{ name: 'Length', value: 50, type: 'number', min: 10 }, { name: 'Holes', value: true, type: 'checkbox' }],
      configurations: [{ name: 'Long', values: { Length: 80 } }],
      thumbnail: 'data:image/png;base64,iVBORw0KGgo=',
    });
    expect(JSON.stringify(sent).includes('/lib/')).toBe(false);
  });

  it('refuses a part the frame was not told it picked, and asks the page nothing', async () => {
    const { own, token } = await picked();
    for (const params of [
      { path: 'parts/frame.part.js', exportName: 'frame' },
      { path: 'parts/bracket.part.js', exportName: 'other' },
      { path: '/ws/parts/bracket.part.js', exportName: 'bracket' },
      { path: '../ws/parts/bracket.part.js', exportName: 'bracket' },
    ]) {
      const id = request(own, token, 'parts.describe', params);
      await settle();
      expect(responseTo(id).error, JSON.stringify(params))
        .toEqual({ code: 'denied', message: 'parts.describe: that part was not chosen for this workspace in the part picker.' });
    }
    for (const params of [null, {}, { path: 'parts/bracket.part.js' }, { path: 7, exportName: 'bracket' }, { path: 'parts/bracket.part.js', exportName: 'bracket', kind: 'part' }]) {
      const id = request(own, token, 'parts.describe', params);
      await settle();
      expect(responseTo(id).error.code, JSON.stringify(params)).toBe('bad-params');
    }
    expect(page.describes).toEqual([]);
  });

  it('a pick outlives the frame: the next frame of the workspace on the same document holds it; a frame on another document holds none of it', async () => {
    let { own, token } = await picked();
    const first = request(own, token, 'parts.describe', { path: 'parts/bracket.part.js', exportName: 'bracket' });
    await settle();
    expect(responseTo(first)).toMatchObject({ ok: true });
    expect(page.describes).toHaveLength(1);
    workspace.setOpen(false);
    own = open();
    token = hello(own);
    const again = request(own, token, 'parts.describe', { path: 'parts/bracket.part.js', exportName: 'bracket' });
    await settle();
    expect(responseTo(again)).toMatchObject({ ok: true });
    // Picked on a document: the frame of another document holds nothing of it, and the document keeps its own.
    ({ own, token } = await picked(true));
    expect(picks.list(SHEETS.id, JOB).map(pick => pick.exportName)).toEqual(['bracket', 'spacer']);
    const other = openOnDocument('/ws/cuts/other.job.json', { document: 'cuts/other.job.json', subject: null });
    const otherToken = hello(other);
    expect(picks.list(SHEETS.id, JOB).map(pick => pick.exportName)).toEqual(['bracket', 'spacer']);
    const elsewhere = request(other, otherToken, 'parts.describe', { path: 'parts/bracket.part.js', exportName: 'bracket' });
    await settle();
    expect(responseTo(elsewhere).error.code).toBe('denied');
  });

  it('answers failed with the page\'s sentence when the part cannot be described', async () => {
    const { own, token } = await picked();
    page.description = () => {
      throw new Error('parts/bracket.part.js no longer exports the part bracket.');
    };
    const id = request(own, token, 'parts.describe', { path: 'parts/bracket.part.js', exportName: 'bracket' });
    await settle();
    expect(responseTo(id).error).toEqual({ code: 'failed', message: 'parts/bracket.part.js no longer exports the part bracket.' });
  });

  it('makes the answer anew: a field the page added is not sent, and a picture that is not a PNG data URL is null', async () => {
    const { own, token } = await picked();
    page.description = { ...DESCRIPTION, thumbnail: 'https://example.com/x.png', secret: 'PAGE-SECRET', parameters: [{ name: 'L', value: 1, type: 'number', run: 'PAGE-SECRET' }] };
    const id = request(own, token, 'parts.describe', { path: 'parts/bracket.part.js', exportName: 'bracket' });
    await settle();
    expect(responseTo(id).result.thumbnail).toBeNull();
    expect(responseTo(id).result.parameters).toEqual([{ name: 'L', value: 1, type: 'number' }]);
    expect(JSON.stringify(sent).includes('PAGE-SECRET')).toBe(false);
  });
});

describe('FramedWorkspace: a title bar button that opens the part picker', () => {
  it('opens the picker with what the manifest asks, and the frame is told parts-picked, never command', async () => {
    const own = open();
    const token = hello(own);
    ref<HTMLButtonElement>('parts').click();
    await settle();
    expect(page.pickRequests).toEqual([{ workspace: 'Sheets', kinds: ['part', 'assembly'], multiple: true, quantities: false, hint: 'Parts to nest' }]);
    expect(events('parts-picked')).toEqual([envelope({ type: 'event', name: 'parts-picked', data: { button: 'parts', picked: PICKED_TOLD } })]);
    expect(events('command')).toEqual([]);
    // What the button picked is the frame's: it can describe it.
    const id = request(own, token, 'parts.describe', { path: 'parts/bracket.part.js', exportName: 'bracket' });
    await settle();
    expect(responseTo(id)).toMatchObject({ ok: true });
  });

  it('tells nothing on a cancel, and does nothing before the frame\'s hello or while a picker is up', async () => {
    let own = open();
    ref<HTMLButtonElement>('parts').click();
    await settle();
    expect(page.pickRequests).toEqual([]);
    hello(own);
    page.picked = null;
    ref<HTMLButtonElement>('parts').click();
    await settle();
    expect(page.pickRequests).toHaveLength(1);
    expect(events('parts-picked')).toEqual([]);
    page.picker = { answer: () => {} };
    ref<HTMLButtonElement>('parts').click();
    await settle();
    expect(page.pickRequests).toHaveLength(1);
    // A picker the button opened closes with the frame.
    page.picker = null;
    page.holdPicker = true;
    ref<HTMLButtonElement>('parts').click();
    workspace.setOpen(false);
    expect(page.pickerCancels).toBe(1);
    own = open();
    hello(own);
    await settle();
    expect(events('parts-picked')).toEqual([]);
  });

  it('reads a manifest\'s pick leniently: what it holds of each field, both kinds when it names none it knows', () => {
    expect(FramedWorkspace.buttonPickOf({ kinds: ['assembly', 'sketch'], multiple: true, quantities: 'yes', hint: ' Pick\nparts ' }))
      .toEqual({ kinds: ['assembly'], multiple: true, quantities: false, hint: 'Pick parts' });
    expect(FramedWorkspace.buttonPickOf({ kinds: ['sketch'] })).toEqual({ kinds: ['part', 'assembly'], multiple: false, quantities: false, hint: null });
    expect(FramedWorkspace.buttonPickOf({})).toEqual({ kinds: ['part', 'assembly'], multiple: false, quantities: false, hint: null });
    for (const raw of [null, true, 'pick', [], undefined]) {
      expect(FramedWorkspace.buttonPickOf(raw)).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// Picks kept past the frame (WP 5.12)
// ---------------------------------------------------------------------------

describe('FramedWorkspace: picks kept past the frame (WP 5.12)', () => {
  /** The workspace open by its launcher and greeted, its frame given the focus. */
  function greeted(): { own: Window; token: string } {
    const own = open();
    const token = hello(own);
    frame()!.focus();
    return { own, token };
  }
  /** Turns of the event loop until `condition` holds. */
  async function until(condition: () => boolean): Promise<void> {
    for (let turn = 0; turn < 200 && !condition(); turn++) {
      await settle();
    }
    expect(condition()).toBe(true);
  }
  const changes = () => events('picks-changed').map(event => event.data);
  const rows = () => [...workspace.surface.root.querySelectorAll<HTMLElement>('[data-ref="workspace-pick"]')].map(row => [
    row.querySelector('[data-ref="workspace-pick-name"]')!.textContent,
    row.querySelector('[data-ref="workspace-pick-file"]')!.textContent,
  ]);
  const removeRow = (at: number) => workspace.surface.root.querySelectorAll<HTMLButtonElement>('[data-ref="workspace-pick-remove"]')[at].click();
  const menu = () => workspace.surface.root.querySelector<HTMLElement>('[data-ref="workspace-picks-menu"]');
  /** A part of the project, as the picker grants it. */
  const part = (name: string): PartPick => ({ absPath: `/ws/parts/${name}.part.js`, path: `parts/${name}.part.js`, exportName: name, kind: 'part', name });

  it('parts.picked answers what the workspace holds for the frame\'s document, as a frame is told it: not another workspace\'s, not another document\'s', async () => {
    grantPick();
    picks.grant(SHEETS.id, JOB, [part('job')]);
    picks.grant('@acme/nest:other', null, [part('theirs')]);
    const { own, token } = greeted();
    expect(responseTo(request(own, token, 'parts.picked')).result).toEqual({ picked: PICKED_TOLD });
    for (const never of ['/ws/', '/lib/', '0.1.0', 'absPath', 'job', 'theirs']) {
      expect(JSON.stringify(sent).includes(never), never).toBe(false);
    }
    for (const params of [{}, 7, { picks: [] }]) {
      expect(responseTo(request(own, token, 'parts.picked', params)).error, JSON.stringify(params))
        .toEqual({ code: 'bad-params', message: 'parts.picked takes no params.' });
    }
    // The frame of the workspace opened on the document holds the document's.
    const onJob = openOnDocument();
    const jobToken = hello(onJob);
    expect(responseTo(request(onJob, jobToken, 'parts.picked')).result).toEqual({ picked: [{ path: 'parts/job.part.js', exportName: 'job', kind: 'part', name: 'job' }] });
  });

  it('the frame taken down keeps the picks and releases its models: the next frame of the workspace lists them and builds them again', async () => {
    let { own, token } = greeted();
    request(own, token, 'parts.pick', { multiple: true });
    await settle();
    request(own, token, 'model.build', { model: PICKED_MODEL });
    await until(() => events('model-built').length === 1);
    workspace.setOpen(false);
    expect(page.releases).toBe(1);
    expect(picks.list(SHEETS.id, null)).toEqual(PICKED);
    ({ own, token } = greeted());
    // The handle was the last frame's.
    expect(responseTo(request(own, token, 'model.release', { model: 1 })).error.code).toBe('bad-params');
    expect(responseTo(request(own, token, 'parts.picked')).result).toEqual({ picked: PICKED_TOLD });
    const id = request(own, token, 'model.build', { model: { path: '@acme/kit/spacer.part.js', exportName: 'spacer' } });
    expect(responseTo(id).result).toEqual({ model: 1 });
    // From what the host kept: the version the user picked.
    expect(page.builds.at(-1)).toEqual({ file: '/lib/@acme/kit/0.1.0/spacer.part.js', exportName: 'spacer', base: 'literals' });
    await until(() => events('model-built').length === 1);
    // Nothing of its own was told it as a change.
    expect(changes()).toEqual([]);
  });

  it('parts.forget removes the picks named, or every one with none named; one not held is passed over; the frame is not told of its own', async () => {
    grantPick();
    const { own, token } = greeted();
    const id = request(own, token, 'parts.forget', {
      picks: [{ path: 'parts/bracket.part.js', exportName: 'bracket' }, { path: 'parts/none.part.js', exportName: 'none' }],
    });
    expect(responseTo(id)).toMatchObject({ ok: true, result: null });
    expect(picks.list(SHEETS.id, null)).toEqual([PICKED[1]]);
    // A forgotten pick is the workspace's no more.
    const built = request(own, token, 'model.build', { model: PICKED_MODEL });
    expect(responseTo(built).error.code).toBe('denied');
    expect(responseTo(request(own, token, 'parts.forget', { picks: [] }))).toMatchObject({ ok: true });
    expect(picks.list(SHEETS.id, null)).toEqual([PICKED[1]]);
    for (const params of [undefined, {}]) {
      grantPick();
      expect(responseTo(request(own, token, 'parts.forget', params))).toMatchObject({ ok: true });
      expect(picks.list(SHEETS.id, null)).toEqual([]);
    }
    for (const params of [7, { picks: 'all' }, { picks: [{ path: 'a.part.js' }] }, { picks: [{ path: 'a.part.js', exportName: 'a', kind: 'part' }] }, { picks: [7] }, { all: true }]) {
      expect(responseTo(request(own, token, 'parts.forget', params)).error.code, JSON.stringify(params)).toBe('bad-params');
    }
    // Only the page's own grants were told (grantPick above, the first after the spacer it still held), never the frame's forgets.
    expect(changes()).toEqual([{ picked: [PICKED_TOLD[1], PICKED_TOLD[0]] }, { picked: PICKED_TOLD }]);
  });

  it('picks-changed: told when the user removes picks in the title bar, one or all; never for the frame\'s own pick or another workspace\'s change', async () => {
    const { own, token } = greeted();
    request(own, token, 'parts.pick', { multiple: true });
    await settle();
    // The title bar's pick button: the frame is told parts-picked, not a change.
    ref<HTMLButtonElement>('parts').click();
    await settle();
    expect(events('parts-picked')).toHaveLength(1);
    picks.grant('@acme/nest:other', null, [part('theirs')]);
    picks.grant(SHEETS.id, JOB, [part('job')]);
    expect(changes()).toEqual([]);
    ref<HTMLButtonElement>('workspace-picks').click();
    expect(rows()).toEqual([['Bracket', 'parts/bracket.part.js'], ['Spacer', '@acme/kit/spacer.part.js (0.1.0)']]);
    removeRow(0);
    expect(changes()).toEqual([{ picked: [PICKED_TOLD[1]] }]);
    // The list stays open, one row less.
    expect(rows()).toEqual([['Spacer', '@acme/kit/spacer.part.js (0.1.0)']]);
    ref<HTMLButtonElement>('workspace-picks-remove-all').click();
    expect(changes()).toEqual([{ picked: [PICKED_TOLD[1]] }, { picked: [] }]);
    expect(picks.list(SHEETS.id, null)).toEqual([]);
    // Nothing left: the list closes, the button hides; the other workspace's and document's stay.
    expect(menu()).toBeNull();
    expect(hidden(ref('workspace-picks'))).toBe(true);
    expect(picks.list('@acme/nest:other', null)).toHaveLength(1);
    expect(picks.list(SHEETS.id, JOB)).toHaveLength(1);
  });

  it('picks-changed: told when a picked file is renamed (its pick is of the new path) or deleted (it is gone), and when it is back on disk', async () => {
    const { own, token } = greeted();
    request(own, token, 'parts.pick', { multiple: true });
    await settle();
    picks.fileRenamed('/ws/parts/bracket.part.js', '/ws/parts/plate.part.js');
    const renamed = { ...PICKED_TOLD[0], path: 'parts/plate.part.js' };
    expect(changes()).toEqual([{ picked: [renamed, PICKED_TOLD[1]] }]);
    // Built from the new file; the old path is no pick now.
    expect(responseTo(request(own, token, 'model.build', { model: PICKED_MODEL })).error.code).toBe('denied');
    request(own, token, 'model.build', { model: { path: 'parts/plate.part.js', exportName: 'bracket' } });
    expect(page.builds.at(-1)).toMatchObject({ file: '/ws/parts/plate.part.js', exportName: 'bracket' });
    picks.fileRemoved('/ws/parts/plate.part.js');
    expect(changes().at(-1)).toEqual({ picked: [PICKED_TOLD[1]] });
    // A package's file is never the page's to rename or delete: its pick stays as picked.
    picks.fileRemoved('/lib/@acme/kit/0.1.0/spacer.part.js');
    picks.fileRenamed('/lib/@acme/kit/0.1.0/spacer.part.js', '/lib/@acme/kit/0.1.0/other.part.js');
    expect(changes()).toHaveLength(2);
    // The deleted file back on disk (a checkout): its pick is back where it was.
    picks.fileAdded('/ws/parts/plate.part.js');
    expect(changes().at(-1)).toEqual({ picked: [renamed, PICKED_TOLD[1]] });
  });

  it('a workspace\'s document renamed carries its picks to the new name; deleted, they are gone, and the frame on it is told', async () => {
    const own = openOnDocument();
    const token = hello(own);
    frame()!.focus();
    request(own, token, 'parts.pick', { multiple: true });
    await settle();
    picks.fileRenamed(JOB, '/ws/cuts/sheet.job.json');
    expect(picks.list(SHEETS.id, JOB)).toEqual([]);
    expect(picks.list(SHEETS.id, '/ws/cuts/sheet.job.json')).toEqual(PICKED);
    // The page enters the document again under its new name: the workspace's next frame holds the picks.
    const renamed = openOnDocument('/ws/cuts/sheet.job.json', { document: 'cuts/sheet.job.json', subject: null });
    const renamedToken = hello(renamed);
    expect(responseTo(request(renamed, renamedToken, 'parts.picked')).result).toEqual({ picked: PICKED_TOLD });
    picks.fileRemoved('/ws/cuts/sheet.job.json');
    expect(changes()).toEqual([{ picked: [] }]);
    expect(picks.list(SHEETS.id, '/ws/cuts/sheet.job.json')).toEqual([]);
  });

  it(`holds at most ${WorkspacePicks.MAX} picks for a document: a pick past that is refused busy, nothing granted; from the title bar its list opens, saying so`, async () => {
    const many = Array.from({ length: WorkspacePicks.MAX - 1 }, (_, at) => part(`p${at}`));
    expect(picks.grant(SHEETS.id, null, many)).toBe(true);
    const { own, token } = greeted();
    const id = request(own, token, 'parts.pick', { multiple: true });
    await settle();
    expect(responseTo(id).error).toEqual({
      code: 'busy',
      message: `parts.pick: Sheets can use at most ${WorkspacePicks.MAX} parts here, and these would take it past that: `
        + 'remove some first (parts.forget, or the list in the workspace\'s title bar), then pick again.',
    });
    expect(picks.list(SHEETS.id, null)).toHaveLength(WorkspacePicks.MAX - 1);
    // The keyboard is back in the frame.
    expect(document.activeElement).toBe(frame());
    // One that fits: the last place.
    page.picked = [PICKED[0]];
    const fits = request(own, token, 'parts.pick', {});
    await settle();
    expect(responseTo(fits).result).toEqual({ picked: [PICKED_TOLD[0]] });
    expect(picks.list(SHEETS.id, null)).toHaveLength(WorkspacePicks.MAX);
    // Chosen again, one held already takes no place.
    frame()!.focus();
    const again = request(own, token, 'parts.pick', {});
    await settle();
    expect(responseTo(again)).toMatchObject({ ok: true });
    // From the title bar: the frame is told nothing, and the list says why.
    page.picked = [PICKED[1]];
    ref<HTMLButtonElement>('parts').click();
    await settle();
    expect(events('parts-picked')).toEqual([]);
    expect(ref('workspace-picks-note').textContent).toBe(`Sheets can use at most ${WorkspacePicks.MAX} parts here. Remove some, then choose again.`);
    expect(picks.list(SHEETS.id, null)).toHaveLength(WorkspacePicks.MAX);
  });

  it('the title bar shows how many parts the workspace can use for its document, and lists them by name and file, as text only', async () => {
    const button = ref<HTMLButtonElement>('workspace-picks');
    expect(hidden(button)).toBe(true);
    expect(button.hasAttribute('aria-label')).toBe(false);
    grantPick();
    expect(hidden(button)).toBe(false);
    expect(ref('workspace-picks-count').textContent).toBe('2');
    expect(button.title).toBe('Parts Sheets can use');
    expect(button.getAttribute('aria-label')).toBe('Parts Sheets can use: 2');
    open();
    button.click();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(ref('workspace-picks-heading').textContent).toBe('Sheets can read these and build them with other values');
    expect(rows()).toEqual([['Bracket', 'parts/bracket.part.js'], ['Spacer', '@acme/kit/spacer.part.js (0.1.0)']]);
    // A name is the project's text: never markup.
    picks.grant(SHEETS.id, null, [{ ...part('odd'), name: '<img src=x onerror="window.__picked = 1">', quantity: 3 }]);
    expect(menu()!.querySelector('img')).toBeNull();
    expect(rows()[2]).toEqual(['<img src=x onerror="window.__picked = 1"> × 3', 'parts/odd.part.js']);
    expect(ref('workspace-picks-count').textContent).toBe('3');
    // Esc closes it, once the press that opened it is past.
    await settle();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu()).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    // A press outside closes it too; the button toggles it.
    button.click();
    button.click();
    expect(menu()).toBeNull();
    button.click();
    await settle();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu()).toBeNull();
    // The workspace closed, its list is closed too.
    button.click();
    expect(menu()).not.toBeNull();
    workspace.setOpen(false);
    expect(menu()).toBeNull();
    // On a document: the document's picks, none here.
    openOnDocument();
    expect(hidden(button)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The model on screen: its pictures and its parameters (WP 5.11a)
// ---------------------------------------------------------------------------

describe('FramedWorkspace: model.screenshot, with scene:read', () => {
  async function granted(options: { model?: boolean } = {}): Promise<{ own: Window; token: string }> {
    workspace.dispose();
    await register(['scene:read'], SHEETS, options);
    const own = open();
    const token = hello(own);
    forget();
    return { own, token };
  }

  it('asks the page for the picture asked for, and answers it as { png }: the user\'s view when no view is named, nothing left out by default', async () => {
    const { own, token } = await granted();
    const one = request(own, token, 'model.screenshot', { width: 640, height: 480 });
    const two = request(own, token, 'model.screenshot', { width: FRAME_PICTURE_MIN_SIDE, height: FRAME_PICTURE_MAX_SIDE, view: 'top', transparent: true, fitToModel: true });
    const three = request(own, token, 'model.screenshot', { width: 100, height: 100, view: null, transparent: false });
    await settle();
    await settle();
    expect(page.pictures).toEqual([
      { width: 640, height: 480, view: null, transparent: false, fitToModel: false, ...WHOLE },
      { width: FRAME_PICTURE_MIN_SIDE, height: FRAME_PICTURE_MAX_SIDE, view: 'top', transparent: true, fitToModel: true, ...WHOLE },
      { width: 100, height: 100, view: null, transparent: false, fitToModel: false, ...WHOLE },
    ]);
    for (const id of [one, two, three]) {
      expect(responseTo(id)).toEqual(envelope({ type: 'response', id, ok: true, result: { png: PNG } }));
    }
    // Every named view is taken.
    for (const view of FRAME_VIEW_NAMES) {
      request(own, token, 'model.screenshot', { width: 64, height: 64, view });
    }
    await settle();
    await settle();
    expect(page.pictures.slice(3).map(picture => picture.view)).toEqual([...FRAME_VIEW_NAMES]);
  });

  it('hands the page what a picture is about, by shape and instance ids, and refuses a fitTo the page finds nothing to frame for, telling no ids', async () => {
    const { own, token } = await granted();
    const most = Array.from({ length: FRAME_MAX_PICTURE_IDS }, (_, at) => `s${at}`);
    const one = request(own, token, 'model.screenshot', { width: 320, height: 200, view: 'iso-ftr', focus: ['inst-0'], fitTo: { shapes: ['inst-0'] } });
    const two = request(own, token, 'model.screenshot', { width: 320, height: 200, hide: most, focus: null, fitTo: { shapes: ['s0'], margin: FRAME_FIT_MARGIN_MAX } });
    const three = request(own, token, 'model.screenshot', { width: 64, height: 64, hide: null, fitTo: { shapes: ['s0'], margin: FRAME_FIT_MARGIN_MIN } });
    await settle();
    await settle();
    expect(page.pictures).toEqual([
      { width: 320, height: 200, view: 'iso-ftr', transparent: false, fitToModel: false, hide: [], focus: ['inst-0'], fitTo: { shapes: ['inst-0'], margin: null } },
      { width: 320, height: 200, view: null, transparent: false, fitToModel: false, hide: most, focus: [], fitTo: { shapes: ['s0'], margin: FRAME_FIT_MARGIN_MAX } },
      { width: 64, height: 64, view: null, transparent: false, fitToModel: false, hide: [], focus: [], fitTo: { shapes: ['s0'], margin: FRAME_FIT_MARGIN_MIN } },
    ]);
    for (const id of [one, two, three]) {
      expect(responseTo(id)).toEqual(envelope({ type: 'response', id, ok: true, result: { png: PNG } }));
    }
    // None of fitTo's shapes is drawn: no picture, and the refusal names none of them.
    page.png = () => null;
    const none = request(own, token, 'model.screenshot', { width: 320, height: 200, fitTo: { shapes: ['gone-1', 'gone-2'] } });
    await settle();
    await settle();
    expect(responseTo(none)).toEqual(envelope({
      type: 'response', id: none, ok: false, error: { code: 'failed', message: 'model.screenshot: none of the shapes to frame is in the model on screen.' },
    }));
  });

  it('refuses what a picture is about when it does not read, as the agent\'s screenshot does, asking the page nothing', async () => {
    const { own, token } = await granted();
    const size = { width: 100, height: 100 };
    const list = (name: string) => `model.screenshot: "${name}" is a list of 1 to ${FRAME_MAX_PICTURE_IDS} shape or instance ids, each a string of 1 to ${FRAME_ID_MAX_CHARS} characters.`;
    const fit = 'model.screenshot: "fitTo" is { shapes, margin? }: the shape or instance ids to frame.';
    const margin = `model.screenshot: "fitTo.margin" is a number from ${FRAME_FIT_MARGIN_MIN} to ${FRAME_FIT_MARGIN_MAX}: 1 frames the shapes flush with the picture's edge.`;
    const cases: [unknown, string][] = [
      [{ ...size, hide: [] }, list('hide')],
      [{ ...size, focus: 'inst-0' }, list('focus')],
      [{ ...size, hide: Array.from({ length: FRAME_MAX_PICTURE_IDS + 1 }, (_, at) => `s${at}`) }, list('hide')],
      [{ ...size, hide: [''] }, list('hide')],
      [{ ...size, focus: ['x'.repeat(FRAME_ID_MAX_CHARS + 1)] }, list('focus')],
      [{ ...size, focus: [7] }, list('focus')],
      [{ ...size, hide: ['s1'], focus: ['s2'] }, 'model.screenshot: "hide" and "focus" are exclusive: hide leaves shapes out of the picture, focus draws everything else faint.'],
      [{ ...size, fitTo: ['s1'] }, fit],
      [{ ...size, fitTo: 's1' }, fit],
      [{ ...size, fitTo: {} }, list('fitTo.shapes')],
      [{ ...size, fitTo: { shapes: [] } }, list('fitTo.shapes')],
      [{ ...size, fitTo: { shapes: ['s1'], margin: FRAME_FIT_MARGIN_MIN - 0.5 } }, margin],
      [{ ...size, fitTo: { shapes: ['s1'], margin: FRAME_FIT_MARGIN_MAX + 1 } }, margin],
      [{ ...size, fitTo: { shapes: ['s1'], margin: '2' } }, margin],
      [{ ...size, fitTo: { shapes: ['s1'], padding: 2 } }, 'A field this method does not read: "padding".'],
    ];
    for (const [params, message] of cases) {
      const id = request(own, token, 'model.screenshot', params);
      expect(responseTo(id), JSON.stringify(params)).toEqual(envelope({ type: 'response', id, ok: false, error: { code: 'bad-params', message } }));
    }
    await settle();
    expect(page.pictures).toEqual([]);
  });

  it('refuses sizes that are not whole pixels within the limits, a view it does not know, flags that are not true or false, and fields it does not read, asking the page nothing', async () => {
    const { own, token } = await granted();
    const sides = `model.screenshot: "width" and "height" are whole numbers of pixels, ${FRAME_PICTURE_MIN_SIDE} to ${FRAME_PICTURE_MAX_SIDE}.`;
    const cases: [unknown, string][] = [
      [undefined, 'An object was expected: "params", or an entry of a list in it.'],
      [{}, sides],
      [{ width: 100 }, sides],
      [{ width: FRAME_PICTURE_MIN_SIDE - 1, height: 100 }, sides],
      [{ width: 100, height: FRAME_PICTURE_MAX_SIDE + 1 }, sides],
      [{ width: 100.5, height: 100 }, sides],
      [{ width: '100', height: 100 }, sides],
      [{ width: 100, height: -100 }, sides],
      [{ width: 100, height: 100, view: 'iso' }, `model.screenshot: "view" is one of ${FRAME_VIEW_NAMES.join(', ')}; left out, the picture looks the way the user does.`],
      [{ width: 100, height: 100, view: { kind: 'named', name: 'top' } }, `model.screenshot: "view" is one of ${FRAME_VIEW_NAMES.join(', ')}; left out, the picture looks the way the user does.`],
      [{ width: 100, height: 100, transparent: 'yes' }, 'model.screenshot: "transparent" and "fitToModel" are true or false.'],
      [{ width: 100, height: 100, fitToModel: 1 }, 'model.screenshot: "transparent" and "fitToModel" are true or false.'],
      // A capture's other options are the agent's, not a workspace's.
      [{ width: 100, height: 100, highlight: [] }, 'A field this method does not read: "highlight".'],
      [{ width: 100, height: 100, configuration: 'Long' }, 'A field this method does not read: "configuration".'],
    ];
    for (const [params, message] of cases) {
      const id = request(own, token, 'model.screenshot', params);
      expect(responseTo(id), JSON.stringify(params)).toEqual(envelope({ type: 'response', id, ok: false, error: { code: 'bad-params', message } }));
    }
    await settle();
    expect(page.pictures).toEqual([]);
  });

  it('passes the page\'s refusal on, and refuses what is not a PNG or is too long to send', async () => {
    const { own, token } = await granted();
    page.png = () => {
      throw new Error('No model is on screen.');
    };
    const refused = request(own, token, 'model.screenshot', { width: 100, height: 100 });
    await settle();
    expect(responseTo(refused)).toMatchObject({ ok: false, error: { code: 'failed', message: 'No model is on screen.' } });
    page.png = 'data:image/jpeg;base64,AAAA';
    const jpeg = request(own, token, 'model.screenshot', { width: 100, height: 100 });
    await settle();
    expect(responseTo(jpeg)).toMatchObject({ ok: false, error: { code: 'failed', message: 'model.screenshot: the picture could not be drawn.' } });
    page.png = `data:image/png;base64,${'A'.repeat(FRAME_MAX_OUT_BYTES)}`;
    const long = request(own, token, 'model.screenshot', { width: 100, height: 100 });
    await settle();
    expect(responseTo(long)).toMatchObject({
      ok: false, error: { code: 'failed', message: `model.screenshot: the picture is longer than ${FRAME_MAX_OUT_BYTES} bytes; ask for a smaller one.` },
    });
  });

  it('draws the pictures one after the other, and none the frame asked for once it is down', async () => {
    const { own, token } = await granted();
    const waiting: ((png: string) => void)[] = [];
    page.png = () => new Promise<string>((resolve) => {
      waiting.push(resolve);
    });
    const first = request(own, token, 'model.screenshot', { width: 100, height: 100 });
    const second = request(own, token, 'model.screenshot', { width: 200, height: 200 });
    await settle();
    // The second waits for the first to be written out.
    expect(page.pictures.map(picture => picture.width)).toEqual([100]);
    waiting[0](PNG);
    await settle();
    await settle();
    expect(responseTo(first)).toMatchObject({ ok: true, result: { png: PNG } });
    expect(page.pictures.map(picture => picture.width)).toEqual([100, 200]);
    waiting[1](PNG);
    await settle();
    expect(responseTo(second)).toMatchObject({ ok: true, result: { png: PNG } });
    // Closed while one is drawn: the next one it asked for is never started.
    request(own, token, 'model.screenshot', { width: 300, height: 300 });
    request(own, token, 'model.screenshot', { width: 400, height: 400 });
    await settle();
    workspace.setOpen(false);
    waiting[2](PNG);
    await settle();
    await settle();
    expect(page.pictures.map(picture => picture.width)).toEqual([100, 200, 300]);
  });

  it('model.screenshots draws the batch\'s shots in their order, the batch\'s size and view with each shot\'s ids, and answers once, under their keys', async () => {
    const { own, token } = await granted();
    const shots = [
      { key: 'leg', focus: ['inst-0'], fitTo: { shapes: ['inst-0'], margin: 1.5 } },
      { key: 'top', hide: ['s1'] },
      { key: 'whole' },
    ];
    const id = request(own, token, 'model.screenshots', { width: 128, height: FRAME_BATCH_PICTURE_MAX_SIDE, view: 'iso-ftr', transparent: true, shots });
    await vi.waitFor(() => responseTo(id));
    const drawn = { width: 128, height: FRAME_BATCH_PICTURE_MAX_SIDE, view: 'iso-ftr', transparent: true, fitToModel: false };
    expect(page.pictures).toEqual([
      { ...drawn, hide: [], focus: ['inst-0'], fitTo: { shapes: ['inst-0'], margin: 1.5 } },
      { ...drawn, hide: ['s1'], focus: [], fitTo: null },
      { ...drawn, ...WHOLE },
    ]);
    expect(responseTo(id)).toEqual(envelope({
      type: 'response', id, ok: true, result: { pictures: [{ key: 'leg', png: PNG }, { key: 'top', png: PNG }, { key: 'whole', png: PNG }] },
    }));
    // No shots: no pictures, and the page is asked nothing.
    forget();
    const empty = request(own, token, 'model.screenshots', { width: 64, height: 64, shots: [] });
    await vi.waitFor(() => responseTo(empty));
    expect(responseTo(empty).result).toEqual({ pictures: [] });
    expect(page.pictures).toEqual([]);
  });

  it('model.screenshots: a shot that cannot be drawn carries its sentence, and the shots after it are drawn all the same', async () => {
    const { own, token } = await granted();
    page.png = (picture: FramedWorkspacePicture) => {
      if (picture.fitTo) {
        return null;
      }
      if (picture.hide.length > 0) {
        throw new Error('The picture could not be read back.');
      }
      return picture.focus.length > 0 ? 'data:image/jpeg;base64,AAAA' : PNG;
    };
    const shots = [{ key: 'gone', fitTo: { shapes: ['gone'] } }, { key: 'broken', hide: ['s1'] }, { key: 'jpeg', focus: ['s2'] }, { key: 'fine' }];
    const id = request(own, token, 'model.screenshots', { width: 64, height: 64, shots });
    await vi.waitFor(() => responseTo(id));
    expect(page.pictures.map(picture => picture.fitTo?.shapes[0] ?? picture.hide[0] ?? picture.focus[0] ?? 'whole')).toEqual(['gone', 's1', 's2', 'whole']);
    expect(responseTo(id).result).toEqual({
      pictures: [
        { key: 'gone', error: 'model.screenshots: none of the shapes to frame is in the model on screen.' },
        { key: 'broken', error: 'The picture could not be read back.' },
        { key: 'jpeg', error: 'model.screenshots: the picture could not be drawn.' },
        { key: 'fine', png: PNG },
      ],
    });
  });

  it('model.screenshots: a picture that would take the answer past its limit carries a sentence instead, and a smaller one after it still fits', async () => {
    const { own, token } = await granted();
    const large = `data:image/png;base64,${'A'.repeat(Math.floor(FRAME_MAX_OUT_BYTES * 0.6))}`;
    page.png = (picture: FramedWorkspacePicture) => (picture.focus[0] === 'large' ? large : PNG);
    const shots = [{ key: 'a', focus: ['large'] }, { key: 'b', focus: ['large'] }, { key: 'c' }];
    const id = request(own, token, 'model.screenshots', { width: 64, height: 64, shots });
    await vi.waitFor(() => responseTo(id));
    const { pictures } = responseTo(id).result;
    expect(pictures.map((picture: any) => [picture.key, 'png' in picture])).toEqual([['a', true], ['b', false], ['c', true]]);
    expect(pictures[1]).toEqual({ key: 'b', error: `model.screenshots: the pictures are longer than ${FRAME_MAX_OUT_BYTES} bytes together; ask for fewer or smaller ones.` });
    expect(JSON.stringify(responseTo(id).result).length).toBeLessThanOrEqual(FRAME_MAX_OUT_BYTES);
  });

  it('model.screenshots refuses a batch that does not read, whole, asking the page nothing: the sizes, the shots, their keys and their ids', async () => {
    const { own, token } = await granted();
    const shot = { key: 'a' };
    const cases: [unknown, string][] = [
      [{ width: 64, height: 64 }, `model.screenshots: "shots" is a list of at most ${FRAME_MAX_PICTURES} { key, hide?, focus?, fitTo? }.`],
      [{ width: 64, height: 64, shots: shot }, `model.screenshots: "shots" is a list of at most ${FRAME_MAX_PICTURES} { key, hide?, focus?, fitTo? }.`],
      [{ width: 64, height: 64, shots: Array.from({ length: FRAME_MAX_PICTURES + 1 }, (_, at) => ({ key: `k${at}` })) },
        `model.screenshots: "shots" is a list of at most ${FRAME_MAX_PICTURES} { key, hide?, focus?, fitTo? }.`],
      [{ width: FRAME_BATCH_PICTURE_MAX_SIDE + 1, height: 64, shots: [shot] },
        `model.screenshots: "width" and "height" are whole numbers of pixels, ${FRAME_PICTURE_MIN_SIDE} to ${FRAME_BATCH_PICTURE_MAX_SIDE}.`],
      [{ width: 64, height: 64, view: 'iso', shots: [shot] }, `model.screenshots: "view" is one of ${FRAME_VIEW_NAMES.join(', ')}; left out, the picture looks the way the user does.`],
      [{ width: 64, height: 64, shots: [shot, {}] }, `model.screenshots: shots[1]: "key" is a string of 1 to ${FRAME_KEY_MAX_CHARS} characters, the page's name for its picture.`],
      [{ width: 64, height: 64, shots: [{ key: 7 }] }, `model.screenshots: shots[0]: "key" is a string of 1 to ${FRAME_KEY_MAX_CHARS} characters, the page's name for its picture.`],
      [{ width: 64, height: 64, shots: [{ key: 'k'.repeat(FRAME_KEY_MAX_CHARS + 1) }] },
        `model.screenshots: shots[0]: "key" is a string of 1 to ${FRAME_KEY_MAX_CHARS} characters, the page's name for its picture.`],
      [{ width: 64, height: 64, shots: [shot, { key: 'b', hide: [] }] },
        `model.screenshots: shots[1]: "hide" is a list of 1 to ${FRAME_MAX_PICTURE_IDS} shape or instance ids, each a string of 1 to ${FRAME_ID_MAX_CHARS} characters.`],
      [{ width: 64, height: 64, shots: [{ key: 'a', hide: ['s1'], focus: ['s2'] }] },
        'model.screenshots: shots[0]: "hide" and "focus" are exclusive: hide leaves shapes out of the picture, focus draws everything else faint.'],
      // A shot is about its shapes; how it is drawn is the batch's.
      [{ width: 64, height: 64, shots: [{ key: 'a', view: 'top' }] }, 'A field this method does not read: "view".'],
      [{ width: 64, height: 64, shots: [shot], hide: ['s1'] }, 'A field this method does not read: "hide".'],
    ];
    for (const [params, message] of cases) {
      const id = request(own, token, 'model.screenshots', params);
      expect(responseTo(id), JSON.stringify(params).slice(0, 200)).toEqual(envelope({ type: 'response', id, ok: false, error: { code: 'bad-params', message } }));
    }
    await settle();
    expect(page.pictures).toEqual([]);
  });

  it('model.screenshots waits its turn on the line of pictures, and a frame gone mid-batch draws no more', async () => {
    const { own, token } = await granted();
    const waiting: ((png: string) => void)[] = [];
    page.png = () => new Promise<string>((resolve) => {
      waiting.push(resolve);
    });
    const shots = [{ key: 'a' }, { key: 'b' }];
    const single = request(own, token, 'model.screenshot', { width: 100, height: 100 });
    const batch = request(own, token, 'model.screenshots', { width: 64, height: 64, shots });
    const after = request(own, token, 'model.screenshot', { width: 300, height: 300 });
    await settle();
    expect(page.pictures.map(picture => picture.width)).toEqual([100]);
    for (const at of [0, 1, 2, 3]) {
      await vi.waitFor(() => expect(waiting).toHaveLength(at + 1));
      waiting[at](PNG);
    }
    await vi.waitFor(() => responseTo(after));
    // The batch's two between the picture asked before it and the one asked after.
    expect(page.pictures.map(picture => picture.width)).toEqual([100, 64, 64, 300]);
    for (const id of [single, batch, after]) {
      expect(responseTo(id)).toMatchObject({ ok: true });
    }
    // Closed while the first of a batch is drawn: the second is never started, and nobody is answered.
    forget();
    const gone = request(own, token, 'model.screenshots', { width: 64, height: 64, shots });
    await vi.waitFor(() => expect(waiting).toHaveLength(5));
    workspace.setOpen(false);
    waiting[4](PNG);
    await settle();
    await settle();
    expect(page.pictures).toHaveLength(1);
    expect(responses().filter(response => response.id === gone)).toEqual([]);
  });

  it('is refused on a page that lends no way to draw the model', async () => {
    const { own, token } = await granted({ model: false });
    const id = request(own, token, 'model.screenshot', { width: 100, height: 100 });
    const batch = request(own, token, 'model.screenshots', { width: 100, height: 100, shots: [{ key: 'a' }] });
    await settle();
    expect(responseTo(id)).toMatchObject({ ok: false, error: { code: 'failed', message: 'model.screenshot: this FluidCAD cannot take pictures of the model here.' } });
    expect(responseTo(batch)).toMatchObject({ ok: false, error: { code: 'failed', message: 'model.screenshots: this FluidCAD cannot take pictures of the model here.' } });
  });
});

describe('FramedWorkspace: model.parameters, with scene:read', () => {
  async function granted(options: { model?: boolean } = {}): Promise<{ own: Window; token: string }> {
    workspace.dispose();
    await register(['scene:read'], SHEETS, options);
    const own = open();
    const token = hello(own);
    forget();
    return { own, token };
  }

  it('answers the parameters of the model on screen, made anew: values as the user sees them, the rows and the one showing, the project\'s parameters; no source, no absolute path', async () => {
    const { own, token } = await granted();
    const id = request(own, token, 'model.parameters');
    await settle();
    expect(page.parameterReads).toBe(1);
    expect(responseTo(id)).toEqual(envelope({ type: 'response', id, ok: true, result: PARAMETERS_TOLD }));
    const said = JSON.stringify(sent);
    for (const never of ['NEVER', '/ws/', 'sourceLocation', 'configuredValue', 'expression', 'line', 'tables']) {
      expect(said.includes(never), never).toBe(false);
    }
  });

  it('takes no params, or an empty object; anything else is refused before the page is asked', async () => {
    const { own, token } = await granted();
    const none = request(own, token, 'model.parameters', null);
    const empty = request(own, token, 'model.parameters', {});
    await settle();
    expect(responseTo(none)).toMatchObject({ ok: true });
    expect(responseTo(empty)).toMatchObject({ ok: true });
    expect(page.parameterReads).toBe(2);
    for (const [params, message] of [
      // A model the frame built is read by its handle: this frame holds none.
      [{ model: 1 }, 'model.parameters: "model" is not a model this workspace holds: a number model.build answered it, not released since.'],
      [{ other: 1 }, 'A field this method does not read: "other".'],
      [7, 'An object was expected: "params", or an entry of a list in it.'],
      [[], 'An object was expected: "params", or an entry of a list in it.'],
    ] as const) {
      const id = request(own, token, 'model.parameters', params);
      await settle();
      expect(responseTo(id)).toMatchObject({ ok: false, error: { code: 'bad-params', message } });
    }
    expect(page.parameterReads).toBe(2);
  });

  it('with no model on screen, no table and no project parameters listed: no file, no kind, Default, globals null', async () => {
    const { own, token } = await granted();
    page.parameters = { file: null, kind: null, unit: null, params: [], configurations: null, globals: null };
    const id = request(own, token, 'model.parameters');
    await settle();
    expect(responseTo(id).result).toEqual({
      file: null, kind: null, unit: null, parameters: [], configuration: 'Default', configurations: [], globals: null,
    });
    // A file outside the project is not named; a params file whose path climbs is left out.
    page.parameters = {
      ...PARAMETERS,
      file: '/elsewhere/a.fluid.js',
      globals: { projectUnit: 'cm', files: [{ ...PARAMETERS.globals!.files[0], relPath: '../outside.params.js' }] },
    };
    const outside = request(own, token, 'model.parameters');
    await settle();
    expect(responseTo(outside).result).toMatchObject({ file: null, globals: { unit: 'cm', parameters: [] } });
  });

  it('passes the page\'s refusal on, and is refused on a page that lends no model', async () => {
    const { own, token } = await granted();
    page.parameters = () => {
      throw new Error('The engine is restarting.');
    };
    const refused = request(own, token, 'model.parameters');
    await settle();
    expect(responseTo(refused)).toMatchObject({ ok: false, error: { code: 'failed', message: 'The engine is restarting.' } });
    const { own: again, token: next } = await granted({ model: false });
    const id = request(again, next, 'model.parameters');
    await settle();
    expect(responseTo(id)).toMatchObject({ ok: false, error: { code: 'failed', message: 'model.parameters: this FluidCAD cannot read the model\'s parameters here.' } });
  });
});

describe('FramedWorkspace: model.materials, with scene:read', () => {
  async function granted(options: { model?: boolean } = {}): Promise<{ own: Window; token: string }> {
    workspace.dispose();
    await register(['scene:read'], SHEETS, options);
    const own = open();
    const token = hello(own);
    forget();
    return { own, token };
  }

  it('answers the table the page read, each material made anew with its five fields', async () => {
    const { own, token } = await granted();
    page.materials = [
      ...MATERIALS,
      { id: 'oak', name: 'Oak', density: 0.75, densityUnit: 'g/cm³', source: 'project', filePath: '/ws/fluidcad.json' },
      { id: 'fog', name: 'Fog' },
      'not a material',
    ];
    const id = request(own, token, 'model.materials');
    await settle();
    expect(page.materialReads).toBe(1);
    expect(responseTo(id)).toEqual(envelope({
      type: 'response', id, ok: true,
      result: { materials: [...MATERIALS, { id: 'oak', name: 'Oak', density: 0.75, densityUnit: 'g/cm³', source: 'project' }] },
    }));
    expect(JSON.stringify(sent).includes('/ws/')).toBe(false);
  });

  it('takes no params; any is refused before the page is asked', async () => {
    const { own, token } = await granted();
    for (const params of [{}, { model: 1 }, 7]) {
      const id = request(own, token, 'model.materials', params);
      await settle();
      expect(responseTo(id)).toMatchObject({ ok: false, error: { code: 'bad-params', message: 'model.materials takes no params.' } });
    }
    expect(page.materialReads).toBe(0);
  });

  it('passes the page\'s refusal on, and is refused on a page that lends no model', async () => {
    const { own, token } = await granted();
    page.materials = () => {
      throw new Error('The materials could not be read.');
    };
    const refused = request(own, token, 'model.materials');
    await settle();
    expect(responseTo(refused)).toMatchObject({ ok: false, error: { code: 'failed', message: 'The materials could not be read.' } });
    const { own: again, token: next } = await granted({ model: false });
    const id = request(again, next, 'model.materials');
    await settle();
    expect(responseTo(id)).toMatchObject({ ok: false, error: { code: 'failed', message: 'model.materials: this FluidCAD cannot read the materials here.' } });
  });
});

describe('FramedWorkspace: models built off screen (model.build)', () => {
  /** A workspace granted `grant`, open by its launcher on the bracket, its frame greeted; the calls counted from here. */
  async function ready(grant: readonly WorkspacePermission[] = []): Promise<{ own: Window; token: string }> {
    workspace.dispose();
    page.file = '/ws/parts/bracket.fluid.js';
    await register(grant);
    const own = open();
    const token = hello(own);
    forget();
    return { own, token };
  }
  /** Turns of the event loop until `condition` holds. */
  async function until(condition: () => boolean): Promise<void> {
    for (let turn = 0; turn < 200 && !condition(); turn++) {
      await settle();
    }
    expect(condition()).toBe(true);
  }
  const answered = (id: number) => responses().some(response => response.id === id);
  const built = () => events('model-built').map(event => event.data);

  it('builds a part the user picked with no permission, from the pick the host keeps: its absolute path, its own values; a number at once, the outcome as model-built', async () => {
    const { own, token } = await ready();
    grantPick();
    const id = request(own, token, 'model.build', { model: PICKED_MODEL, params: { Length: 80 }, configuration: 'Long', queries: [{ provider: 'flat-patterns' }] });
    // Answered at once, before the build has run.
    expect(responseTo(id)).toEqual(envelope({ type: 'response', id, ok: true, result: { model: 1 } }));
    expect(page.builds).toEqual([{
      file: '/ws/parts/bracket.part.js', exportName: 'bracket', base: 'literals', params: { Length: 80 }, configuration: 'Long', queries: [{ provider: 'flat-patterns' }],
    }]);
    await until(() => built().length === 1);
    expect(page.posted).toEqual([{
      file: '/ws/parts/bracket.part.js', exportName: 'bracket', base: 'literals', params: { Length: 80 }, configuration: 'Long', queries: [{ provider: 'flat-patterns' }],
    }]);
    expect(built()).toEqual([{
      model: 1, state: 'rendered', kind: 'part', unit: 'mm', facts: ['sheetMetal'], complete: true, configuration: 'Long', unusedParams: [],
      bounds: { min: [0, 0, 0], max: [80, 40, 2] }, solidCount: 1, durationMs: 42, errors: [],
    }]);
    // The answer went before the event.
    expect(sent.findIndex(message => message.type === 'response' && message.id === id))
      .toBeLessThan(sent.findIndex(message => message.type === 'event' && message.name === 'model-built'));

    // A package's part: the version the user picked, by the path the page kept.
    const spacer = request(own, token, 'model.build', { model: { path: '@acme/kit/spacer.part.js', exportName: 'spacer' } });
    expect(responseTo(spacer).result).toEqual({ model: 2 });
    expect(page.builds[1]).toEqual({ file: '/lib/@acme/kit/0.1.0/spacer.part.js', exportName: 'spacer', base: 'literals' });
    await until(() => built().length === 2);
    // Nothing of the screen was asked.
    expect(page.queries).toEqual([]);
    expect(page.pictures).toEqual([]);
    expect(page.parameterReads).toBe(0);
  });

  it('builds the model on screen with other values under scene:read, from what the user sees; without it, denied and nothing built', async () => {
    let { own, token } = await ready();
    for (const params of [undefined, null, {}, { params: { Length: 80 } }, { configuration: 'Long' }]) {
      const id = request(own, token, 'model.build', params);
      expect(responseTo(id), JSON.stringify(params)).toMatchObject({ ok: false, error: { code: 'denied' } });
      expect(responseTo(id).error.message).toContain('"scene:read"');
    }
    expect(page.builds).toEqual([]);

    ({ own, token } = await ready(['scene:read']));
    const id = request(own, token, 'model.build', { params: { Length: 80 }, configuration: 'Long' });
    expect(responseTo(id).result).toEqual({ model: 1 });
    expect(page.builds).toEqual([{ file: '/ws/parts/bracket.fluid.js', base: 'session', params: { Length: 80 }, configuration: 'Long' }]);
    await until(() => built().length === 1);
    expect(built()[0]).toMatchObject({ model: 1, state: 'rendered', configuration: 'Long' });
    // Its parameters name the file on screen from the project's root.
    const parameters = request(own, token, 'model.parameters', { model: 1 });
    await until(() => answered(parameters));
    expect(responseTo(parameters).result).toMatchObject({ file: 'parts/bracket.fluid.js', configuration: 'Long', globals: null });

    // No model on screen: refused by the page, told as the outcome.
    page.file = null;
    const none = request(own, token, 'model.build', {});
    expect(responseTo(none).result).toEqual({ model: 2 });
    await until(() => built().length === 2);
    expect(built()[1]).toEqual({ model: 2, state: 'refused', message: 'No model is on screen to build.' });
  });

  it('denies a named model the user did not pick for this workspace, with or without scene:read: never a path the frame sends', async () => {
    for (const grant of [[], ['scene:read']] as WorkspacePermission[][]) {
      const { own, token } = await ready(grant);
      grantPick();
      // A pick of the same workspace for a document this frame was not opened on, and another workspace's, grant nothing here.
      picks.grant(SHEETS.id, JOB, [{ ...PICKED[0], path: 'parts/job.part.js', exportName: 'job' }]);
      picks.grant('@acme/nest:other', null, [{ ...PICKED[0], path: 'parts/theirs.part.js', exportName: 'theirs' }]);
      for (const model of [
        { path: 'parts/other.part.js', exportName: 'other' },
        { path: 'parts/bracket.part.js', exportName: 'other' },
        // A file alone was never picked: a pick is of one export.
        { path: 'parts/bracket.part.js' },
        // The absolute path the page keeps, and paths that climb or wander to the picked file.
        { path: '/ws/parts/bracket.part.js', exportName: 'bracket' },
        { path: '../ws/parts/bracket.part.js', exportName: 'bracket' },
        { path: 'parts/../parts/bracket.part.js', exportName: 'bracket' },
        { path: './parts/bracket.part.js', exportName: 'bracket' },
        { path: 'parts/job.part.js', exportName: 'job' },
        { path: 'parts/theirs.part.js', exportName: 'theirs' },
        { path: '@acme/kit/0.1.0/spacer.part.js', exportName: 'spacer' },
      ]) {
        const id = request(own, token, 'model.build', { model });
        expect(responseTo(id), `${grant.join()} ${JSON.stringify(model)}`).toEqual(envelope({
          type: 'response', id, ok: false,
          error: { code: 'denied', message: 'model.build: that model was not chosen for this workspace in the part picker.' },
        }));
      }
      await settle();
      expect(page.builds).toEqual([]);
      expect(page.posted).toEqual([]);
    }
  });

  it('refuses what it does not read before any request leaves the page: source, text, shapes and sizes', async () => {
    const { own, token } = await ready(['scene:read']);
    grantPick();
    const many = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, at) => [`p${at}`, at]));
    const bad: unknown[] = [
      7, 'parts/bracket.part.js', [],
      { model: PICKED_MODEL, source: 'export const bracket = 1;' },
      { source: 'export const bracket = 1;' },
      { model: 'parts/bracket.part.js' },
      { model: { path: 'parts/bracket.part.js', exportName: 'bracket', source: 'x' } },
      { model: { path: 'parts/bracket.part.js', exportName: 'bracket', absPath: '/ws/elsewhere.part.js' } },
      { model: { path: 7, exportName: 'bracket' } },
      { model: { path: '', exportName: 'bracket' } },
      { model: { path: 'parts/bracket.part.js', exportName: '' } },
      { model: null },
      { model: PICKED_MODEL, params: [] },
      { model: PICKED_MODEL, params: 'Length=80' },
      { model: PICKED_MODEL, params: { Length: {} } },
      { model: PICKED_MODEL, params: { Length: null } },
      { model: PICKED_MODEL, params: { Holes: [1, true] } },
      { model: PICKED_MODEL, params: { '': 1 } },
      { model: PICKED_MODEL, params: { ['x'.repeat(301)]: 1 } },
      { model: PICKED_MODEL, params: many(FRAME_MAX_MODEL_PARAMS + 1) },
      { model: PICKED_MODEL, configuration: '' },
      { model: PICKED_MODEL, configuration: 7 },
      { model: PICKED_MODEL, configuration: 'c'.repeat(301) },
      { model: PICKED_MODEL, queries: { provider: 'flat-patterns' } },
      { model: PICKED_MODEL, queries: Array.from({ length: FRAME_MAX_MODEL_QUERIES + 1 }, (_, at) => ({ provider: `p${at}` })) },
      { model: PICKED_MODEL, queries: [{ provider: '' }] },
      { model: PICKED_MODEL, queries: [{ provider: 'p'.repeat(129) }] },
      { model: PICKED_MODEL, queries: [{ provider: 'flat-patterns', args: { big: 'x'.repeat(FRAME_MAX_ARGS_BYTES) } }] },
      { model: PICKED_MODEL, queries: [{ provider: 'flat-patterns', source: 'x' }] },
      { model: PICKED_MODEL, queries: ['flat-patterns'] },
    ];
    for (const [at, params] of bad.entries()) {
      const id = request(own, token, 'model.build', params);
      expect(responseTo(id), `row ${at}`).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    }
    await settle();
    expect(page.builds).toEqual([]);
    expect(page.posted).toEqual([]);
    // At the limits, taken.
    const id = request(own, token, 'model.build', {
      model: PICKED_MODEL,
      params: { ...many(FRAME_MAX_MODEL_PARAMS - 1), Holes: [1, 'two'] },
      configuration: 'c'.repeat(300),
      queries: Array.from({ length: FRAME_MAX_MODEL_QUERIES }, (_, at) => ({ provider: `p${at}`, args: { at } })),
    });
    expect(responseTo(id)).toMatchObject({ ok: true, result: { model: 1 } });
    expect(page.builds[0].params?.Holes).toEqual([1, 'two']);
    expect(page.builds[0].queries).toHaveLength(FRAME_MAX_MODEL_QUERIES);
  });

  it(`holds at most ${FRAME_MAX_MODELS} models and ${FRAME_MAX_WAITING_MODELS} waiting builds a frame: one more is busy`, async () => {
    const { own, token } = await ready();
    grantPick();
    page.holdBuilds = true;
    for (let n = 1; n <= FRAME_MAX_WAITING_MODELS; n++) {
      expect(responseTo(request(own, token, 'model.build', { model: PICKED_MODEL, params: { Length: n } })).result).toEqual({ model: n });
    }
    const waiting = request(own, token, 'model.build', { model: PICKED_MODEL });
    expect(responseTo(waiting)).toEqual(envelope({
      type: 'response', id: waiting, ok: false,
      error: { code: 'busy', message: `model.build: ${FRAME_MAX_WAITING_MODELS} of this workspace's models wait to be built already; ask again once one is.` },
    }));
    expect(page.builds).toHaveLength(FRAME_MAX_WAITING_MODELS);
    // Built, they wait no more: more may be asked, up to the handles a frame may hold.
    page.holdBuilds = false;
    page.heldBuilds.splice(0).forEach(answer => answer());
    await until(() => built().length === FRAME_MAX_WAITING_MODELS);
    while (page.builds.length < FRAME_MAX_MODELS) {
      const batch = Math.min(FRAME_MAX_WAITING_MODELS, FRAME_MAX_MODELS - page.builds.length);
      for (let n = 0; n < batch; n++) {
        expect(responseTo(request(own, token, 'model.build', { model: PICKED_MODEL }))).toMatchObject({ ok: true });
      }
      const want = page.builds.length;
      await until(() => built().length === want);
    }
    const over = request(own, token, 'model.build', { model: PICKED_MODEL });
    expect(responseTo(over)).toEqual(envelope({
      type: 'response', id: over, ok: false,
      error: { code: 'busy', message: `model.build: this workspace holds ${FRAME_MAX_MODELS} models already; release one with model.release first.` },
    }));
    // One released: one more may be built, under a number never answered before.
    expect(responseTo(request(own, token, 'model.release', { model: 3 }))).toMatchObject({ ok: true });
    expect(responseTo(request(own, token, 'model.build', { model: PICKED_MODEL })).result).toEqual({ model: FRAME_MAX_MODELS + 1 });
  });

  it('tells a model-built only the fields the plan lists: never a path, an id, the files read, the parameters, or a compile error\'s source', async () => {
    const { own, token } = await ready();
    grantPick();
    // The grant, made by the page, is told the frame; what follows is about the builds alone.
    expect(events('picks-changed')).toHaveLength(1);
    sent = [];
    page.buildAnswer = (body) => {
      if (body.configuration === 'Broken') {
        return [200, {
          state: 'compile-error', file: '/ws/NEVER-abs/bracket.part.js', exportName: 'bracket', durationMs: 3,
          message: 'Unexpected token (3:12)', excerpt: 'NEVER-source const x = ;', frame: '> 3 | NEVER-frame', sourceLocation: { filePath: '/ws/NEVER-loc' },
        }];
      }
      if (body.configuration === 'Missing') {
        return [422, { error: 'Unknown configuration \'Missing\': the rows are Long.', configurations: ['NEVER-row-list'] }];
      }
      return [200, builtAnswer(body, {
        state: 'build-error', file: '/ws/NEVER-abs/bracket.part.js', reused: true, instanceCount: 3, sourceLocation: { filePath: '/ws/NEVER-loc' },
        params: [{ label: 'NEVER-param', kind: 'part', defaultValue: 1, currentValue: 1, controlType: 'number' }],
        configurations: { active: 'Default', names: ['NEVER-row'], rows: { 'NEVER-row': {} } },
        exports: [{ exportName: 'bracket', kind: 'part', name: 'NEVER-export', rootId: 'NEVER-root' }],
        reads: ['NEVER-helpers/sizes.js'],
        errors: Array.from({ length: 25 }, (_, at) => ({ row: `Fillet ${at}`, message: 'y'.repeat(1500), stack: 'NEVER-stack' })),
        extra: 'NEVER-extra',
      })];
    };
    request(own, token, 'model.build', { model: PICKED_MODEL });
    request(own, token, 'model.build', { model: PICKED_MODEL, configuration: 'Broken' });
    request(own, token, 'model.build', { model: PICKED_MODEL, configuration: 'Missing' });
    await until(() => built().length === 3);
    const [failed, broken, missing] = built();
    expect(Object.keys(failed).sort()).toEqual(
      ['bounds', 'complete', 'configuration', 'durationMs', 'errors', 'facts', 'kind', 'model', 'solidCount', 'state', 'unit', 'unusedParams']);
    expect(failed).toMatchObject({ model: 1, state: 'build-error', kind: 'part', unit: 'mm', complete: true });
    expect(failed.errors).toHaveLength(FRAME_MAX_MODEL_ERRORS);
    expect(failed.errors[0]).toEqual({ row: 'Fillet 0', message: 'y'.repeat(FRAME_MESSAGE_MAX_CHARS) });
    expect(broken).toEqual({ model: 2, state: 'compile-error', message: 'Unexpected token (3:12)' });
    expect(missing).toEqual({ model: 3, state: 'refused', message: 'Unknown configuration \'Missing\': the rows are Long.' });
    const said = JSON.stringify(sent);
    for (const never of ['NEVER', '/ws/', 'reads', 'rootId', 'reused', 'instanceCount', '00000000-0000-4000', 'exportName']) {
      expect(said.includes(never), never).toBe(false);
    }
  });

  it('asks a model it built for its picture, its parameters and its providers\' answers, with no permission: the handle is the grant', async () => {
    const { own, token } = await ready();
    grantPick();
    request(own, token, 'model.build', { model: PICKED_MODEL, params: { Length: 80 }, configuration: 'Long', queries: [{ provider: 'flat-patterns' }] });
    await until(() => built().length === 1);

    // Its picture, drawn off screen: the export built alone by its root, iso-ftr when no view is named.
    const picture = request(own, token, 'model.screenshot', { model: 1, width: 320, height: 200 });
    const top = request(own, token, 'model.screenshot', { model: 1, width: 64, height: 48, view: 'top', transparent: false, fitToModel: false });
    await until(() => answered(picture) && answered(top));
    expect(responseTo(picture)).toEqual(envelope({ type: 'response', id: picture, ok: true, result: { png: PNG } }));
    expect(responseTo(top).result).toEqual({ png: PNG });
    expect(renderer.render.mock.calls.map(call => [call[1], call[2]])).toEqual([
      ['root-1', { width: 320, height: 200, view: 'iso-ftr', hide: [], focus: [], fitTo: null }],
      ['root-1', { width: 64, height: 48, view: 'top', hide: [], focus: [], fitTo: null }],
    ]);
    // Its sizes are checked as the screen's are.
    const tiny = request(own, token, 'model.screenshot', { model: 1, width: 8, height: 8 });
    expect(responseTo(tiny)).toMatchObject({ ok: false, error: { code: 'bad-params' } });

    // Its parameters, in the shape the screen's are told, with the values it was built with.
    const parameters = request(own, token, 'model.parameters', { model: 1 });
    await until(() => answered(parameters));
    expect(responseTo(parameters).result).toEqual({
      file: 'parts/bracket.part.js',
      kind: 'part',
      unit: 'mm',
      parameters: [{ name: 'Length', body: 'Bracket', value: 80, default: 50, type: 'number', min: 10 }],
      configuration: 'Long',
      configurations: [{ name: 'Long', values: { Length: 80 } }],
      globals: null,
    });

    // A query named when it was built costs no build.
    const flat = request(own, token, 'data.query', { provider: 'flat-patterns', model: 1 });
    await until(() => answered(flat));
    expect(responseTo(flat).result).toEqual([{ partName: 'Bracket', bends: 2 }]);
    expect(page.posted).toHaveLength(1);
    // One not named builds the model again with it added.
    page.answers = [{ provider: 'flat-patterns', value: [{ partName: 'Bracket', bends: 2 }] }, { provider: 'bend-table', args: { k: 0.4 }, value: { rows: 3 } }];
    const bends = request(own, token, 'data.query', { provider: 'bend-table', args: { k: 0.4 }, model: 1 });
    await until(() => answered(bends));
    expect(responseTo(bends).result).toEqual({ rows: 3 });
    expect(page.posted).toHaveLength(2);
    expect(page.posted[1]).toEqual({ ...page.posted[0], queries: [{ provider: 'flat-patterns' }, { provider: 'bend-table', args: { k: 0.4 } }] });
    // Nothing of it reached the screen, and the frame was told no second outcome.
    expect(page.queries).toEqual([]);
    expect(page.pictures).toEqual([]);
    expect(page.parameterReads).toBe(0);
    expect(built()).toHaveLength(1);
  });

  it('answers no picture and no parameters of a model that did not build, and null to its queries', async () => {
    const { own, token } = await ready();
    grantPick();
    page.buildAnswer = () => [200, { state: 'compile-error', file: 'parts/bracket.part.js', exportName: 'bracket', durationMs: 2, message: 'Unexpected token' }];
    request(own, token, 'model.build', { model: PICKED_MODEL });
    await until(() => built().length === 1);
    const picture = request(own, token, 'model.screenshot', { model: 1, width: 64, height: 64 });
    const parameters = request(own, token, 'model.parameters', { model: 1 });
    const query = request(own, token, 'data.query', { provider: 'flat-patterns', model: 1 });
    await until(() => answered(picture) && answered(parameters) && answered(query));
    expect(responseTo(picture)).toMatchObject({
      ok: false, error: { code: 'failed', message: 'model.screenshot: that model has nothing to draw: it did not build, built no shape, or holds none of the shapes to frame.' },
    });
    expect(responseTo(parameters)).toMatchObject({ ok: false, error: { code: 'failed', message: 'model.parameters: that model did not build: it has no parameters to read.' } });
    expect(responseTo(query)).toMatchObject({ ok: true, result: null });
  });

  it('draws a model it built about some of its shapes, by the build\'s own ids, singly and in a batch, and a shot with nothing to frame carries its sentence', async () => {
    const { own, token } = await ready();
    grantPick();
    request(own, token, 'model.build', { model: PICKED_MODEL });
    await until(() => built().length === 1);
    renderer.render.mockClear();
    // The renderer draws nothing for a fitTo whose shapes the build does not hold.
    renderer.render.mockImplementationOnce(() => PNG).mockImplementationOnce(() => PNG).mockImplementationOnce(() => null).mockImplementationOnce(() => PNG);
    const single = request(own, token, 'model.screenshot', { model: 1, width: 64, height: 64, hide: ['s-9'] });
    await until(() => answered(single));
    expect(responseTo(single).result).toEqual({ png: PNG });
    const shots = [{ key: 'leg', focus: ['s-1'], fitTo: { shapes: ['s-1'], margin: 1.5 } }, { key: 'gone', fitTo: { shapes: ['old-id'] } }, { key: 'whole' }];
    const batch = request(own, token, 'model.screenshots', { model: 1, width: 128, height: 96, view: 'top', shots });
    await until(() => answered(batch));
    expect(responseTo(batch)).toEqual(envelope({
      type: 'response', id: batch, ok: true, result: {
        pictures: [
          { key: 'leg', png: PNG },
          { key: 'gone', error: 'model.screenshots: that model has nothing to draw: it did not build, built no shape, or holds none of the shapes to frame.' },
          { key: 'whole', png: PNG },
        ],
      },
    }));
    expect(renderer.render.mock.calls.map(call => call[2])).toEqual([
      { width: 64, height: 64, view: 'iso-ftr', hide: ['s-9'], focus: [], fitTo: null },
      { width: 128, height: 96, view: 'top', hide: [], focus: ['s-1'], fitTo: { shapes: ['s-1'], margin: 1.5 } },
      { width: 128, height: 96, view: 'top', hide: [], focus: [], fitTo: { shapes: ['old-id'] } },
      { width: 128, height: 96, view: 'top', hide: [], focus: [], fitTo: null },
    ]);
    // The batch's sizes are checked as on screen, and a number the frame does not hold is bad-params.
    const large = request(own, token, 'model.screenshots', { model: 1, width: FRAME_BATCH_PICTURE_MAX_SIDE + 1, height: 64, shots: [] });
    expect(responseTo(large)).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    const other = request(own, token, 'model.screenshots', { model: 7, width: 64, height: 64, shots: [] });
    expect(responseTo(other)).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    // The page's own pictures of the screen were never asked for.
    expect(page.pictures).toEqual([]);
  });

  it('is the one exception to the gate: only data.query, model.screenshot, model.screenshots and model.parameters, only with model, the handle checked instead', async () => {
    // A picture, a batch of them, the parameters and the providers' answers of what the frame built reach no more than the build did.
    expect([...FRAME_HANDLE_METHODS].sort()).toEqual(['data.query', 'model.parameters', 'model.screenshot', 'model.screenshots']);
    for (const method of FRAME_HANDLE_METHODS) {
      expect(FRAME_METHODS[method].permission).toBe('scene:read');
    }
    const { own, token } = await ready();
    // Every other method a permission gates is denied, a model or not.
    for (const [method, gate] of Object.entries(FRAME_METHODS)) {
      if (gate.permission !== null && !FRAME_HANDLE_METHODS.includes(method)) {
        expect(responseTo(request(own, token, method, { model: 1 })), method).toMatchObject({ ok: false, error: { code: 'denied' } });
      }
    }
    // The four: denied about the screen; past the gate with a model, where a number the frame does not hold is bad-params.
    const cases: [string, Record<string, unknown> | null][] = [
      ['data.query', { provider: 'flat-patterns' }],
      ['model.screenshot', { width: 64, height: 64 }],
      ['model.screenshots', { width: 64, height: 64, shots: [{ key: 'a' }] }],
      ['model.parameters', null],
    ];
    for (const [method, params] of cases) {
      expect(responseTo(request(own, token, method, params)), method).toMatchObject({ ok: false, error: { code: 'denied' } });
      expect(responseTo(request(own, token, method, { ...params, model: undefined })), method).toMatchObject({ ok: false, error: { code: 'denied' } });
      for (const model of [1, 0, '1', null, { id: 1 }]) {
        const id = request(own, token, method, { ...params, model });
        await settle();
        expect(responseTo(id), `${method} ${JSON.stringify(model)}`).toMatchObject({ ok: false, error: { code: 'bad-params' } });
      }
    }
    // Params whose model is gone by the time they are read (a getter: no real message carries one) are a call about the screen: denied.
    let reads = 0;
    const tricky = { provider: 'flat-patterns', get model() {
      reads += 1;
      return reads === 1 ? 1 : undefined;
    } };
    expect(responseTo(request(own, token, 'data.query', tricky))).toMatchObject({ ok: false, error: { code: 'denied' } });
    await settle();
    expect(modelTouches()).toBe(0);
  });

  it('tells model-changed when a file the model was built from changes: its own, or a helper it read; not for another, not once released', async () => {
    const { own, token } = await ready();
    grantPick();
    request(own, token, 'model.build', { model: PICKED_MODEL });
    await until(() => built().length === 1);
    models.fileChanged('helpers/sizes.js', '/ws/helpers/sizes.js');
    expect(events('model-changed')).toEqual([envelope({ type: 'event', name: 'model-changed', data: { model: 1 } })]);
    models.fileChanged('parts/bracket.part.js', '/ws/parts/bracket.part.js');
    expect(events('model-changed')).toHaveLength(2);
    models.fileChanged('parts/other.part.js', '/ws/parts/other.part.js');
    expect(events('model-changed')).toHaveLength(2);
    request(own, token, 'model.release', { model: 1 });
    models.fileChanged('helpers/sizes.js', '/ws/helpers/sizes.js');
    expect(events('model-changed')).toHaveLength(2);
  });

  it('releases a model: a waiting build is dropped and told nothing; again does nothing; a number never answered is bad-params', async () => {
    const { own, token } = await ready();
    grantPick();
    page.holdBuilds = true;
    request(own, token, 'model.build', { model: PICKED_MODEL, params: { Length: 1 } });
    request(own, token, 'model.build', { model: PICKED_MODEL, params: { Length: 2 } });
    await settle();
    expect(page.posted).toHaveLength(1);
    expect(responseTo(request(own, token, 'model.release', { model: 2 }))).toMatchObject({ ok: true });
    expect(responseTo(request(own, token, 'model.release', { model: 2 }))).toMatchObject({ ok: true });
    expect(page.releases).toBe(1);
    for (const model of [3, 0, -1, 1.5, '1', null]) {
      expect(responseTo(request(own, token, 'model.release', { model })), JSON.stringify(model)).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    }
    expect(responseTo(request(own, token, 'model.release', {}))).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    // The one running: its request is aborted, its answer goes nowhere.
    request(own, token, 'model.release', { model: 1 });
    expect(page.releases).toBe(2);
    page.heldBuilds.splice(0).forEach(answer => answer());
    await settle();
    await settle();
    expect(page.posted).toHaveLength(1);
    expect(built()).toEqual([]);
    expect(models.stats()).toMatchObject({ held: 0, waiting: 0 });
    // Asked after: not the frame's any more.
    expect(responseTo(request(own, token, 'model.screenshot', { model: 1, width: 64, height: 64 }))).toMatchObject({ ok: false, error: { code: 'bad-params' } });
  });

  it('releases every model with the frame, a waiting build dropped: the workspace closed, the document replaced; the next frame holds none', async () => {
    let { own, token } = await ready();
    grantPick();
    page.holdBuilds = true;
    for (let n = 0; n < 3; n++) {
      request(own, token, 'model.build', { model: PICKED_MODEL, params: { Length: n } });
    }
    await settle();
    expect(models.stats()).toMatchObject({ held: 3, waiting: 2, running: true });
    workspace.setOpen(false);
    expect(page.releases).toBe(3);
    expect(models.stats()).toMatchObject({ held: 0, waiting: 0 });
    page.heldBuilds.splice(0).forEach(answer => answer());
    own = open();
    token = hello(own);
    await settle();
    expect(page.posted).toHaveLength(1);
    expect(built()).toEqual([]);
    const lost = request(own, token, 'model.parameters', { model: 1 });
    await settle();
    expect(responseTo(lost)).toMatchObject({ ok: false, error: { code: 'bad-params' } });
    // The next frame picks again, builds, and loses it when its document is replaced.
    page.holdBuilds = false;
    grantPick();
    request(own, token, 'model.build', { model: PICKED_MODEL });
    await until(() => built().length === 1);
    say(own, envelope({ type: 'hello', api: 1 }));
    expect(page.releases).toBe(4);
    expect(models.stats()).toMatchObject({ held: 0 });
  });

  it('answers bad-params for another frame\'s model: another workspace\'s, and the last frame\'s of this one', async () => {
    const { own, token } = await ready();
    grantPick();
    for (let n = 0; n < 3; n++) {
      request(own, token, 'model.build', { model: PICKED_MODEL });
    }
    await until(() => built().length === 3);
    // Another workspace on the same page (under the model, so both stay open), with its own frame and nothing built.
    const other = host.register({ id: '@acme/nest:other', title: 'Other', slot: 'bottom' }, FramedWorkspace.module({
      url: URL, permissions: ['scene:read'], picks, relativePath: () => null, sceneFile: () => page.file, sceneKind: () => page.kind, sceneFacts: () => page.facts,
    }));
    await settle();
    other.open();
    const otherFrame = other.surface.root.querySelector<HTMLIFrameElement>('[data-ref="frame"]')!;
    const theirs: any[] = [];
    vi.spyOn(otherFrame.contentWindow!, 'postMessage').mockImplementation(((data: unknown) => void theirs.push(data)) as typeof window.postMessage);
    say(otherFrame.contentWindow, envelope({ type: 'hello', api: 1 }));
    const otherToken = theirs.find(message => message.type === 'init').token;
    say(otherFrame.contentWindow, envelope({ type: 'request', id: 900, token: otherToken, method: 'model.screenshot', params: { model: 2, width: 64, height: 64 } }));
    say(otherFrame.contentWindow, envelope({ type: 'request', id: 901, token: otherToken, method: 'model.release', params: { model: 2 } }));
    expect(theirs.filter(message => message.type === 'response').map(message => [message.id, message.error?.code])).toEqual([[900, 'bad-params'], [901, 'bad-params']]);
    // This frame still holds its own.
    expect(workspace.isOpen).toBe(true);
    expect(page.releases).toBe(0);
    const mine = request(own, token, 'model.parameters', { model: 2 });
    await until(() => answered(mine));
    expect(responseTo(mine)).toMatchObject({ ok: true });
    other.dispose();
    // This workspace's next frame: the numbers were the last frame's.
    workspace.setOpen(false);
    const again = open();
    const next = hello(again);
    const stale = request(again, next, 'data.query', { provider: 'flat-patterns', model: 2 });
    await settle();
    expect(responseTo(stale)).toMatchObject({ ok: false, error: { code: 'bad-params' } });
  });
});

describe('WorkspacePicks: what the host holds of workspaces\' picks', () => {
  it('keeps picks by workspace and by document, replaces one of the same file and export, and hands out copies', () => {
    const store = new WorkspacePicks();
    store.grant('@acme/nest:sheets', null, [PICKED[0]]);
    store.grant('@acme/nest:sheets', null, [{ ...PICKED[0], quantity: 4 }, PICKED[1]]);
    store.grant('@acme/nest:sheets', JOB, [PICKED[1]]);
    store.grant('@acme/nest:other', null, [PICKED[1]]);
    expect(store.list('@acme/nest:sheets', null)).toEqual([{ ...PICKED[0], quantity: 4 }, PICKED[1]]);
    expect(store.list('@acme/nest:sheets', JOB)).toEqual([PICKED[1]]);
    expect(store.find('@acme/nest:sheets', JOB, 'parts/bracket.part.js', 'bracket')).toBeNull();
    const found = store.find('@acme/nest:sheets', null, 'parts/bracket.part.js', 'bracket')!;
    found.exportName = 'changed';
    expect(store.find('@acme/nest:sheets', null, 'parts/bracket.part.js', 'bracket')).not.toBeNull();
    store.clear('@acme/nest:sheets', null);
    expect(store.list('@acme/nest:sheets', null)).toEqual([]);
    expect(store.list('@acme/nest:sheets', JOB)).toHaveLength(1);
    expect(store.list('@acme/nest:other', null)).toHaveLength(1);
  });

  it('is the host\'s: a framed workspace keeps what its frame picked there, with the absolute path, and keeps it when the frame goes', async () => {
    const own = open();
    const token = hello(own);
    frame()!.focus();
    request(own, token, 'parts.pick', {});
    await settle();
    expect(picks.list(SHEETS.id, null)).toEqual(PICKED);
    workspace.setOpen(false);
    expect(picks.list(SHEETS.id, null)).toEqual(PICKED);
    workspace.dispose();
    expect(picks.list(SHEETS.id, null)).toEqual(PICKED);
  });
});

describe('the frame bridge', () => {
  it('reads hello and request, and still drops every other shape', () => {
    expect(FrameBridge.parse(envelope({ type: 'hello', api: 1 }))).toEqual({ type: 'hello', api: 1 });
    expect(FrameBridge.parse(envelope({ type: 'request', id: 0, token: 't', method: 'workspace.close' })))
      .toEqual({ type: 'request', id: 0, token: 't', method: 'workspace.close', params: undefined });
    expect(FrameBridge.parse(envelope({ type: 'request', id: 3, token: 't', method: 'state.set', params: { key: 'a', value: 1 }, extra: 'dropped' })))
      .toEqual({ type: 'request', id: 3, token: 't', method: 'state.set', params: { key: 'a', value: 1 } });
    for (const data of [
      envelope({ type: 'hello' }), envelope({ type: 'hello', api: '1' }), envelope({ type: 'hello', api: 0 }), envelope({ type: 'hello', api: 1.5 }),
      envelope({ type: 'request', token: 't', method: 'm' }), envelope({ type: 'request', id: -1, token: 't', method: 'm' }),
      envelope({ type: 'request', id: Number.NaN, token: 't', method: 'm' }), envelope({ type: 'request', id: 1, token: '', method: 'm' }),
      envelope({ type: 'request', id: 1, token: 't', method: '' }), envelope({ type: 'request', id: 1, token: 't'.repeat(65), method: 'm' }),
      // What only the host says is never read from a frame.
      envelope({ type: 'init', token: 't' }), envelope({ type: 'response', id: 1, ok: true }), envelope({ type: 'event', name: 'theme' }),
      { type: 'hello', api: 1 }, { ...envelope({ type: 'hello', api: 1 }), version: 2 },
    ]) {
      expect(FrameBridge.parse(data), JSON.stringify(data)).toBeNull();
    }
  });

  it('posts to the frame\'s window with the envelope and target *, and nothing once disposed', () => {
    const element = document.createElement('iframe');
    document.body.appendChild(element);
    const posted: unknown[][] = [];
    vi.spyOn(element.contentWindow!, 'postMessage').mockImplementation(((...args: unknown[]) => {
      posted.push(args);
    }) as any);
    const bridge = new FrameBridge(element, {});
    expect(bridge.post({ type: 'event', name: 'layout', data: { stacked: true } })).toBe(true);
    expect(posted).toEqual([[{ channel: FRAME_CHANNEL, version: 1, type: 'event', name: 'layout', data: { stacked: true } }, '*']]);
    bridge.dispose();
    expect(bridge.post({ type: 'event', name: 'layout' })).toBe(false);
    expect(posted).toHaveLength(1);
  });

  it('names every method and event of the protocol once, each with its permission', () => {
    expect(Object.fromEntries(Object.entries(FRAME_METHODS).map(([name, gate]) => [name, gate.permission]))).toEqual({
      'workspace.close': null, 'command.set': null, 'state.set': null,
      'files.list': 'files', 'files.read': 'files', 'files.write': 'files', 'files.delete': 'files', 'files.url': 'files',
      'session.set': null, 'outputs.open': null,
      'files.save': null, 'clipboard.write': null, 'page.print': null,
      'data.query': 'scene:read',
      'selection.get': 'selection', 'selection.clear': 'selection', 'model.highlight': 'selection', 'model.pick': 'selection', 'model.endPick': 'selection',
      'model.open': null, 'model.resetPose': null,
      'document.read': null, 'document.write': null, 'documents.create': 'files',
      'parts.pick': null, 'parts.describe': null, 'parts.picked': null, 'parts.forget': null,
      'model.screenshot': 'scene:read', 'model.screenshots': 'scene:read', 'model.parameters': 'scene:read', 'model.materials': 'scene:read',
      'model.build': null, 'model.release': null,
    });
    expect(Object.fromEntries(Object.entries(FRAME_EVENTS).map(([name, gate]) => [name, gate.permission]))).toEqual({
      show: null, layout: null, theme: null, command: null, state: null, 'files-changed': 'files', session: null,
      scene: 'scene:read', 'active-row': 'scene:read',
      selection: 'selection', hover: 'selection', pick: 'selection', 'pick-cancelled': 'selection',
      'parts-picked': null, 'picks-changed': null, 'model-built': null, 'model-changed': null,
    });
    // No prototype: a name like "constructor" finds no row.
    expect('constructor' in FRAME_METHODS).toBe(false);
    expect('toString' in FRAME_EVENTS).toBe(false);
    // Every handler answers a row of the table, and every row has its handler.
    expect(Object.keys(FramedWorkspace.HANDLERS).sort()).toEqual(Object.keys(FRAME_METHODS).sort());
  });

  it('names the views a picture may be taken from as the agent\'s screenshot names them', () => {
    expect([...FRAME_VIEW_NAMES].sort()).toEqual(Object.keys(NAMED_VIEW_DIRECTIONS).sort());
  });
});

describe('FrameJson', () => {
  it('copies plain JSON, leaving undefined out as JSON does', () => {
    const value = { a: 1, b: 'two', c: [true, null, undefined, { d: -0.5 }], e: undefined, f: {} };
    const read = FrameJson.read(value, 1000)!;
    expect(read.value).toEqual({ a: 1, b: 'two', c: [true, null, null, { d: -0.5 }], f: {} });
    expect(read.value).not.toBe(value);
    expect(Object.hasOwn(read.value as object, 'e')).toBe(false);
    expect(FrameJson.read(undefined, 10)).toEqual({ value: null });
    expect(FrameJson.read(Object.assign(Object.create(null), { a: 1 }), 100)).toEqual({ value: { a: 1 } });
  });

  it('refuses what JSON does not hold', () => {
    const cyclic: unknown[] = [];
    cyclic.push(cyclic);
    let deep: unknown = 1;
    for (let n = 0; n < 40; n++) {
      deep = [deep];
    }
    class Thing {
      x = 1;
    }
    for (const value of [
      new Map(), new Set(), new Date(), /x/, () => 1, Symbol('s'), 1n, Number.NaN, Number.POSITIVE_INFINITY,
      new Thing(), new Uint8Array(4), cyclic, deep, { nested: [new Map()] }, JSON.parse('{"a":{"__proto__":1}}'),
    ]) {
      expect(FrameJson.read(value, 1_000_000), String(value)).toBeNull();
    }
  });

  it('refuses what is longer than the limit, counting bytes', () => {
    expect(FrameJson.read('x'.repeat(98), 100)).not.toBeNull();
    expect(FrameJson.read('x'.repeat(99), 100)).toBeNull();
    // Two bytes a character, three a character, and an escape.
    expect(FrameJson.read('é'.repeat(49), 100)).not.toBeNull();
    expect(FrameJson.read('é'.repeat(50), 100)).toBeNull();
    expect(FrameJson.read('€'.repeat(33), 100)).toBeNull();
    expect(FrameJson.read('"'.repeat(50), 100)).toBeNull();
    expect(FrameJson.read(new Array(200).fill(null), 100)).toBeNull();
    expect(FrameJson.size({ a: 'b' }, 100)).toBeGreaterThanOrEqual(JSON.stringify({ a: 'b' }).length);
    expect(FrameJson.size({ a: 'x'.repeat(200) }, 100)).toBe(-1);
    // Never under what JSON.stringify writes.
    const sample = { list: [1, 2.5, -3e10, 'tab\there', 'é€😀'], flag: false, none: null, nested: { k: 'v' } };
    expect(FrameJson.size(sample, 10_000)).toBeGreaterThanOrEqual(new TextEncoder().encode(JSON.stringify(sample)).length);
  });
});

describe('FrameThemes', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('style');
  });

  it('reads the theme\'s name, whether it is dark, and the colour variables the page defines', () => {
    const root = document.documentElement;
    root.setAttribute('data-theme', 'fluidcad-light');
    root.style.setProperty('--color-base-100', ' #fafafa ');
    root.style.setProperty('--color-primary', '#0969da');
    root.style.setProperty('--scene-face-color', '#969696');
    const read = FrameThemes.read();
    expect(read.name).toBe('fluidcad-light');
    expect(read.scheme).toBe('light');
    expect(read.vars).toEqual({ '--color-base-100': '#fafafa', '--color-primary': '#0969da' });
    root.setAttribute('data-theme', 'fluidcad-dark');
    expect(FrameThemes.read().scheme).toBe('dark');
    root.removeAttribute('data-theme');
    expect(FrameThemes.read()).toMatchObject({ name: 'fluidcad-dark', scheme: 'dark' });
    // What the theme says of itself wins over its name.
    root.setAttribute('data-theme', 'acme-light');
    root.style.setProperty('color-scheme', 'dark');
    expect(FrameThemes.read().scheme).toBe('dark');
    for (const variable of FrameThemes.VARIABLES) {
      expect(variable.startsWith('--color-'), variable).toBe(true);
    }
  });

  it('tells a listener the theme when data-theme changes, until it is unsubscribed, and a real workspace passes it to its frame', async () => {
    const seen: FrameTheme[] = [];
    const stop = FrameThemes.observe(next => seen.push(next));
    document.documentElement.setAttribute('data-theme', 'fluidcad-light');
    await settle();
    expect(seen.map(next => next.name)).toEqual(['fluidcad-light']);
    stop();
    document.documentElement.setAttribute('data-theme', 'fluidcad-dark');
    await settle();
    expect(seen).toHaveLength(1);

    // The workspace with the page's own theme, not the fake.
    workspace.dispose();
    workspace = host.register(SHEETS, FramedWorkspace.module({ url: URL, permissions: [] }));
    await settle();
    hello(open());
    expect(sent[0].theme).toMatchObject({ name: 'fluidcad-dark', scheme: 'dark' });
    document.documentElement.setAttribute('data-theme', 'fluidcad-light');
    await settle();
    expect(events('theme').map(event => event.data.name)).toEqual(['fluidcad-light']);
  });
});
