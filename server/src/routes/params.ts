import { Router, type RouteResponse } from '../http/router.ts';
import { sceneFactFields, sceneStopFields, sceneUnitFields } from '../fluidcad-server/index.ts';
import { UI_APPLY_WAIT_MS } from './render.ts';
import type { FluidCadServer } from '../fluidcad-server/index.ts';
import type { FeatureEditDispatcher } from '../edit-dispatch.ts';
import type { ApplyFeatureEditSpec } from '../apply-feature-edit/index.ts';
import { DeclarationRefactor } from '../declaration-refactor.ts';
import { DeclarationRewrite } from '../declaration-rewrite.ts';
import { GlobalParamEdits, type GlobalParamsRouterDeps } from './global-params.ts';
import { ParamValueWrite } from '../param-value-write.ts';
import {
  ParamEditor,
  MULTI_CONTROL_TYPES,
  PARAM_TYPES,
  type MultiControlType,
  type ParamEditSpec,
  type ParamLiteral,
  type ParamPartTarget,
  type ParamSpec,
  type ParamType,
  type SelectOption,
} from '../param-edit.ts';

/** A finite number, or undefined for anything else (including a missing key). */
function optionalNumber(input: unknown): number | undefined {
  return typeof input === 'number' && Number.isFinite(input) ? input : undefined;
}

/** A non-empty trimmed string, or undefined for anything else. */
function optionalText(input: unknown): string | undefined {
  if (typeof input !== 'string') {
    return undefined;
  }
  const trimmed = input.trim();
  return trimmed === '' ? undefined : trimmed;
}

function validDefaultValue(input: unknown): ParamLiteral | null {
  if (typeof input === 'string' || typeof input === 'boolean') {
    return input;
  }
  if (typeof input === 'number') {
    return Number.isFinite(input) ? input : null;
  }
  if (Array.isArray(input)
    && input.every((v) => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)))) {
    return input as (string | number)[];
  }
  return null;
}

function validOptions(input: unknown): SelectOption[] | null | undefined {
  if (input === undefined || input === null) {
    return undefined;
  }
  if (!Array.isArray(input)) {
    return null;
  }
  const options: SelectOption[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    const { label, value } = raw as { label?: unknown; value?: unknown };
    if (typeof label !== 'string') {
      return null;
    }
    if (typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) {
      return null;
    }
    options.push({ label, value });
  }
  return options;
}

/**
 * The declaration the panel wants written, or null when the request body
 * cannot describe one. Shape only — whether it is a *coherent* parameter
 * (a select without options, a default outside its options) is
 * `ParamEditor`'s call, so both the route and the editor round trip agree on
 * the same verdict.
 */
function validParamSpec(input: unknown): ParamSpec | null {
  if (!input || typeof input !== 'object') {
    return null;
  }
  const raw = input as Record<string, unknown>;
  const label = typeof raw.label === 'string' ? raw.label.trim() : '';
  const defaultValue = validDefaultValue(raw.defaultValue);
  const options = validOptions(raw.options);
  if (label === '' || defaultValue === null || options === null) {
    return null;
  }
  if (!PARAM_TYPES.includes(raw.type as ParamType)) {
    return null;
  }
  if (raw.multiControlType !== undefined
    && !MULTI_CONTROL_TYPES.includes(raw.multiControlType as MultiControlType)) {
    return null;
  }
  const spec: ParamSpec = { label, defaultValue, type: raw.type as ParamType };
  const assign = <K extends keyof ParamSpec>(key: K, value: ParamSpec[K] | undefined) => {
    if (value !== undefined) {
      spec[key] = value;
    }
  };
  assign('name', optionalText(raw.name));
  assign('group', optionalText(raw.group));
  assign('description', optionalText(raw.description));
  assign('min', optionalNumber(raw.min));
  assign('max', optionalNumber(raw.max));
  assign('step', optionalNumber(raw.step));
  assign('options', options);
  if (raw.multi === true) {
    spec.multi = true;
    assign('multiControlType', raw.multiControlType as MultiControlType | undefined);
  }
  return spec;
}

/**
 * The `part()` statement a new declaration goes into — the Add dialog's Part
 * choice, as `{filePath, line, column}` of the statement the render captured.
 * Null when the body does not describe one.
 */
function validPartLocation(input: unknown): (ParamPartTarget & { filePath: string }) | null {
  if (!input || typeof input !== 'object') {
    return null;
  }
  const { filePath, line, column } = input as Record<string, unknown>;
  if (typeof filePath !== 'string' || filePath === '') {
    return null;
  }
  if (!Number.isInteger(line) || (line as number) < 1 || !Number.isInteger(column) || (column as number) < 0) {
    return null;
  }
  return { filePath, line: line as number, column: column as number };
}

export function createParamsRouter(
  fluidCadServer: FluidCadServer,
  sendToExtension: (msg: any) => void,
  broadcastToUI: (msg: any) => void,
  dispatcher: FeatureEditDispatcher,
  awaitSceneApplied: (timeoutMs: number) => Promise<boolean> = async () => false,
  projectPath = '',
  globals?: GlobalParamsRouterDeps,
): Router {
  const router = new Router();
  // A rename or delete reaches every file that reads the declaration, not
  // just the one on screen: the refactor finds them across the project and
  // sends their edits ahead of the declaring file's.
  const refactor = new DeclarationRefactor(fluidCadServer, projectPath, dispatcher);
  // The same three edits on a `*.params.js` file — a global parameter — take
  // the disk when no editor host is attached, which needs the global-params
  // deps; a server wired without them has no globals to edit.
  const globalEdits = globals ? new GlobalParamEdits(globals, refactor) : null;

  /**
   * The params file a request targets, resolved; `'none'` when the request
   * targets no params file; `'answered'` when it does but the request was
   * refused here (no globals support, a file outside the project).
   */
  function globalTarget(res: RouteResponse, file: unknown): 'none' | 'answered' | { edits: GlobalParamEdits; absPath: string } {
    if (!GlobalParamEdits.targets(file)) {
      return 'none';
    }
    if (!globalEdits) {
      res.status(422).json({ success: false, reason: 'this server cannot edit global parameters' });
      return 'answered';
    }
    const resolved = globalEdits.resolveFile(file);
    if ('reason' in resolved) {
      res.status(resolved.status).json({ success: false, reason: resolved.reason });
      return 'answered';
    }
    return { edits: globalEdits, absPath: resolved.absPath };
  }

  /**
   * Re-render after a value override and fan the result out to editor and UI.
   * Answers the request itself when there is no scene; a true return means the
   * caller still owns the response.
   */
  async function recomputeAndBroadcast(res: RouteResponse): Promise<boolean> {
    const data = await fluidCadServer.recomputeCurrentFile();
    if (!data) {
      res.status(404).json({ error: 'No active scene' });
      return false;
    }
    sendToExtension({
      type: 'scene-rendered',
      absPath: data.absPath,
      sceneKind: data.sceneKind,
      ...sceneUnitFields(data),
      result: data.result,
      ...sceneStopFields(data),
      ...(data.assembly ? { assembly: data.assembly } : {}),
    });
    broadcastToUI({
      type: 'scene-rendered',
      result: data.result,
      absPath: data.absPath,
      sceneKind: data.sceneKind,
      ...sceneUnitFields(data),
      ...sceneStopFields(data),
      params: data.params,
      properties: data.properties,
      ...(data.configurations ? { configurations: data.configurations } : {}),
      ...(data.assembly ? { assembly: data.assembly } : {}),
      ...sceneFactFields(data),
    });
    return true;
  }

  /**
   * Send a declaration edit through the shared apply-feature-edit round trip:
   * the host rewrites its live buffer and the resulting save re-renders, so
   * unlike a value override there is nothing to recompute here. Answers the
   * request either way; returns whether the edit actually landed, which the
   * label-keyed override bookkeeping hangs off.
   */
  async function dispatchParamEdit(
    res: RouteResponse,
    paramEdit: ParamEditSpec,
    declaringFile?: string,
  ): Promise<boolean> {
    // A model spread over several `.fluid.js` files declares params in each of
    // them, and the host applies the edit to whichever file the spec names —
    // so the edit follows the declaration, not the file on screen. A new
    // declaration has no home yet and lands in the current one.
    const filePath = declaringFile || fluidCadServer.getCurrentFileName();
    if (!filePath) {
      res.status(404).json({ error: 'No active scene' });
      return false;
    }
    const spec: ApplyFeatureEditSpec = {
      feature: 'sketch',
      filePath,
      producers: [],
      parts: [],
      imports: [],
      paramEdit,
    };
    await dispatcher.dispatch(res, spec, { success: true });
    return res.statusCode < 400;
  }

  router.post('/recompute', async (req, res) => {
    // `changes: true` (the MCP's recompute) adds the render's change summary
    // to the response — every object rebuilt, with bounds before and after.
    const data = await fluidCadServer.recomputeCurrentFile(true, req.body?.changes === true ? { changes: true } : undefined);
    if (!data) {
      res.status(404).json({ error: 'No active scene' });
      return;
    }
    sendToExtension({
      type: 'scene-rendered',
      absPath: data.absPath,
      sceneKind: data.sceneKind,
      ...sceneUnitFields(data),
      result: data.result,
      ...sceneStopFields(data),
      ...(data.assembly ? { assembly: data.assembly } : {}),
    });
    broadcastToUI({
      type: 'scene-rendered',
      result: data.result,
      absPath: data.absPath,
      sceneKind: data.sceneKind,
      ...sceneUnitFields(data),
      ...sceneStopFields(data),
      breakpointHit: data.breakpointHit,
      params: data.params,
      properties: data.properties,
      ...(data.configurations ? { configurations: data.configurations } : {}),
      ...(data.assembly ? { assembly: data.assembly } : {}),
      ...sceneFactFields(data),
    });
    // A recompute that runs to completion can still leave features broken —
    // report which ones instead of a bare success. See `RenderOutcome`.
    // `awaitUi: true` (the MCP's recompute): answer once a viewer has the
    // render on screen — see `RenderOutcome.uiApplied`.
    const uiApplied = req.body?.awaitUi === true ? await awaitSceneApplied(UI_APPLY_WAIT_MS) : undefined;
    res.json({
      success: true,
      state: data.objectErrors.length > 0 ? 'build-error' : 'rendered',
      objectErrors: data.objectErrors,
      ...(data.changes ? { changes: data.changes } : {}),
      ...(uiApplied !== undefined ? { uiApplied } : {}),
    });
  });

  // `body` names the part (or assembly) whose `label` this is — the
  // definition's `body`. Without it the label must name one part's
  // parameter: a label two parts of the file declare is refused, never set
  // on both.
  router.post('/set-param', async (req, res) => {
    const { label, value, body } = req.body;
    if (typeof label !== 'string') {
      res.status(400).json({ error: 'Invalid label' });
      return;
    }
    if (body !== undefined && body !== null && (typeof body !== 'string' || body === '')) {
      res.status(400).json({ error: 'body must be the name of the part() or assembly() that declares the parameter' });
      return;
    }
    const refused = fluidCadServer.setParam(fluidCadServer.getCurrentFileName(), label, value, body ?? undefined);
    if (refused !== null) {
      res.status(400).json({ error: refused });
      return;
    }
    if (await recomputeAndBroadcast(res)) {
      res.json({ success: true });
    }
  });

  /**
   * The Parameters panel's committed value on a host that edits source:
   * written where the configuration on screen keeps it, never a session
   * override — into the active row's cell, or on Default into the
   * `param()` literal ({@link ParamValueWrite}). `{ label, body?, value,
   * configuration? }`; `value: null` clears the row's cell, so it inherits
   * the literal again. ONE acked edit (one undo step); the host's save
   * re-renders. Answers `{ success, value, configurations? }` — the row's
   * summary as that render will report it — or the refusal: `400` for a
   * value the declaration does not take, `409` when the session shows
   * another configuration than the panel did, `422` from the transform (a
   * non-literal table, a default that is no plain value). The read-only
   * hosts keep `/set-param`.
   */
  router.post('/params/value', async (req, res) => {
    const { label, body, value, configuration } = req.body ?? {};
    if (typeof label !== 'string' || label === '') {
      res.status(400).json({ success: false, reason: 'label is required' });
      return;
    }
    if (body !== undefined && body !== null && (typeof body !== 'string' || body === '')) {
      res.status(400).json({ success: false, reason: 'body must be the name of the part() or assembly() that declares the parameter' });
      return;
    }
    if (value === undefined) {
      res.status(400).json({ success: false, reason: 'value is required — null clears the configuration\'s cell' });
      return;
    }
    if (configuration !== undefined && configuration !== null && typeof configuration !== 'string') {
      res.status(400).json({ success: false, reason: 'configuration must be the name of the configuration on screen' });
      return;
    }
    const file = fluidCadServer.getCurrentFileName();
    if (!file) {
      res.status(404).json({ success: false, reason: 'No active scene' });
      return;
    }
    const plan = ParamValueWrite.plan(
      fluidCadServer.getParamDefinitions(),
      file,
      fluidCadServer.getConfigurations(file),
      { label, value, ...(body ? { body } : {}), ...(configuration ? { configuration } : {}) },
    );
    if (ParamValueWrite.refused(plan)) {
      res.status(plan.status).json({ success: false, reason: plan.error });
      return;
    }
    // The source is about to hold the value: a session override of it would
    // only hide it from the render the host's save triggers, which may run
    // before this request hears the ack — so it goes first.
    fluidCadServer.forgetParam(file, plan.key);
    await dispatcher.dispatch(res, plan.spec, {
      success: true,
      value: plan.value,
      ...(plan.configurations ? { configurations: plan.configurations } : {}),
    });
  });

  // Without a body, every session override of the file on screen goes.
  // `params: [{ label, body? }]` drops those overrides only, each named as
  // `/set-param` names a parameter — what a chat's parameter card resets,
  // leaving the values set elsewhere alone.
  router.post('/reset-params', async (req, res) => {
    const params: unknown = req.body?.params;
    if (params === undefined || params === null) {
      fluidCadServer.resetParams(fluidCadServer.getCurrentFileName());
    } else {
      const named = Array.isArray(params)
        && params.every((p) => p && typeof p === 'object' && typeof p.label === 'string' && p.label !== ''
          && (p.body === undefined || p.body === null || (typeof p.body === 'string' && p.body !== '')));
      if (!named) {
        res.status(400).json({ error: 'params must be a list of { label, body? }, each naming a parameter as /set-param does' });
        return;
      }
      const refused = fluidCadServer.unsetParams(
        fluidCadServer.getCurrentFileName(),
        (params as { label: string; body?: string | null }[]).map((p) => ({ label: p.label, ...(p.body ? { body: p.body } : {}) })),
      );
      if (refused !== null) {
        res.status(400).json({ error: refused });
        return;
      }
    }
    if (await recomputeAndBroadcast(res)) {
      res.json({ success: true });
    }
  });

  // ---------------------------------------------------------------------------
  // Declaration edits — the panel writing `param()` calls back to the source
  // ---------------------------------------------------------------------------

  /**
   * What the panel needs before offering to edit or delete a declaration: the
   * variable it binds, every file that reads it, and what a delete would put
   * in place of those reads — or which of them it cannot, so the dialog can
   * refuse the delete up front.
   */
  router.get('/params/usage', async (req, res) => {
    const label = typeof req.query.label === 'string' ? req.query.label : '';
    const line = Number(req.query.line);
    let filePath = typeof req.query.filePath === 'string' && req.query.filePath !== ''
      ? req.query.filePath
      : fluidCadServer.getCurrentFileName();
    if (label === '') {
      res.status(400).json({ error: 'label is required' });
      return;
    }
    // A global's usage is the same report — its reads are the consumers'
    // imports, which the refactor finds across the project.
    const global = globalTarget(res, filePath);
    if (global === 'answered') {
      return;
    }
    if (global !== 'none') {
      filePath = global.absPath;
    }
    const code = filePath ? await refactor.readFile(filePath) : null;
    if (code === null) {
      res.status(404).json({ error: 'No active scene' });
      return;
    }
    try {
      const usage = await ParamEditor.inspect(code, label, Number.isInteger(line) ? line : undefined, filePath);
      res.json(await refactor.extendReport(usage));
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? String(err) });
    }
  });

  router.post('/params/add', async (req, res) => {
    const spec = validParamSpec(req.body?.param);
    if (spec === null) {
      res.status(400).json({ error: 'a well-formed param is required' });
      return;
    }
    // `file` names a `*.params.js` file (absolute, or relative to the
    // project): the parameter is a global, appended there as an export —
    // the file is created when it does not exist yet.
    if (req.body?.file !== undefined) {
      if (req.body.part != null || req.body.assembly === true) {
        res.status(400).json({ error: 'Choose either a params file or a part/assembly scope' });
        return;
      }
      const global = globalTarget(res, req.body.file);
      if (global === 'none') {
        res.status(422).json({ success: false, reason: `${req.body.file} is not a *.params.js file` });
      } else if (global !== 'answered') {
        await global.edits.add(res, global.absPath, spec);
      }
      return;
    }
    if (req.body?.assembly === true) {
      if (req.body.part != null) {
        res.status(400).json({ error: 'Choose either assembly or part scope' });
        return;
      }
      await dispatchParamEdit(res, { kind: 'add', param: spec, assembly: true });
      return;
    }
    // The Part dropdown's choice: the declaration goes into that part's
    // callback body, in the file that declares the part. A parameter only
    // lives inside a part body, so there is no add without one.
    const part = validPartLocation(req.body?.part);
    if (!part) {
      res.status(400).json({
        error: 'part must be {filePath, line, column} of the part() statement the parameter is declared in',
      });
      return;
    }
    // No variable name on the wire: the editor derives one from the label
    // against the file it is about to write, which is the only place that can
    // see what the name would collide with.
    await dispatchParamEdit(res, {
      kind: 'add',
      param: spec,
      part: { line: part.line, column: part.column },
      ...(req.body?.exposeAsProperty === true ? { exposeAsProperty: true } : {}),
    }, part.filePath);
  });

  router.post('/params/update', async (req, res) => {
    const { label, line, filePath, param } = req.body ?? {};
    const spec = validParamSpec(param);
    if (typeof label !== 'string' || label === '' || spec === null) {
      res.status(400).json({ error: 'label and a well-formed param are required' });
      return;
    }
    const sessionId = fluidCadServer.getCurrentFileName();
    const declaringFile = typeof filePath === 'string' && filePath !== '' ? filePath : sessionId;
    const at = Number.isInteger(line) ? line : undefined;
    // A global: the identifier is the panel's to choose (`param.name`), the
    // label change touches the literal alone, and there is no session
    // override to carry across.
    const global = globalTarget(res, declaringFile);
    if (global !== 'none') {
      if (global !== 'answered') {
        await global.edits.update(res, global.absPath, label, at, spec);
      }
      return;
    }
    let variable: string | undefined;
    if (spec.label !== label) {
      // A new label renames the variable it suggests — derived here, against
      // the declaring file, the only place that knows which names are free —
      // and every other file that reads the declaration follows first.
      const code = declaringFile ? await refactor.readFile(declaringFile) : null;
      if (code === null) {
        res.status(404).json({ error: 'No active scene' });
        return;
      }
      const planned = await ParamEditor.plan(code, label, at, declaringFile);
      if ('error' in planned) {
        res.status(422).json({ success: false, reason: planned.error });
        return;
      }
      const { plan, tree } = planned;
      const current = plan.declaration.variable;
      if (current !== null) {
        variable = DeclarationRewrite.variableNameFor(spec.label, tree, current);
      }
      const renamed = variable !== undefined && variable !== current;
      const newVariable = renamed ? variable! : null;
      const newExport = renamed && plan.declaration.variableExport === current ? variable! : plan.declaration.variableExport;
      const specs = await refactor.renameSpecs(plan.declaration, spec.label, newVariable, newExport);
      if (!await refactor.dispatchConsumers(res, specs)) {
        return;
      }
    }
    const key = fluidCadServer.paramKeyOf(sessionId, label, declaringFile, at);
    const applied = await dispatchParamEdit(res, {
      kind: 'update',
      expectedLabel: label,
      line: at,
      param: spec,
      ...(variable !== undefined ? { variable } : {}),
    }, declaringFile);
    // Overrides are keyed by part + label, so a rename has to carry the
    // user's current value across with it — this part's only, and only once
    // the edit actually landed. The key is read before the edit re-renders.
    if (applied && spec.label !== label) {
      fluidCadServer.renameParam(sessionId, key, spec.label);
    }
  });

  router.post('/params/remove', async (req, res) => {
    const { label, line, filePath } = req.body ?? {};
    if (typeof label !== 'string' || label === '') {
      res.status(400).json({ error: 'label is required' });
      return;
    }
    const sessionId = fluidCadServer.getCurrentFileName();
    const declaringFile = typeof filePath === 'string' && filePath !== '' ? filePath : sessionId;
    const at = Number.isInteger(line) ? line : undefined;
    const global = globalTarget(res, declaringFile);
    if (global !== 'none') {
      if (global !== 'answered') {
        await global.edits.remove(res, global.absPath, label, at);
      }
      return;
    }
    // The default value stands in for every read of the parameter, in every
    // file. Where it cannot — it names things only its own scope has — the
    // whole delete is refused before any file changes.
    const code = declaringFile ? await refactor.readFile(declaringFile) : null;
    if (code === null) {
      res.status(404).json({ error: 'No active scene' });
      return;
    }
    const planned = await ParamEditor.plan(code, label, at, declaringFile);
    if ('error' in planned) {
      res.status(422).json({ success: false, reason: planned.error });
      return;
    }
    const { plan, tree, declaration } = planned;
    const refusal = DeclarationRewrite.inlineRefusal(tree, 'param', declaration, plan);
    if (refusal) {
      res.status(422).json({ success: false, reason: refusal });
      return;
    }
    const consumers = await refactor.inlineSpecs(plan.declaration, plan.value, plan.portable);
    if ('error' in consumers) {
      res.status(422).json({ success: false, reason: consumers.error });
      return;
    }
    if (!await refactor.dispatchConsumers(res, consumers.specs)) {
      return;
    }
    const key = fluidCadServer.paramKeyOf(sessionId, label, declaringFile, at);
    if (await dispatchParamEdit(res, { kind: 'remove', expectedLabel: label, line: at }, declaringFile)) {
      fluidCadServer.forgetParam(sessionId, key);
    }
  });

  return router;
}
