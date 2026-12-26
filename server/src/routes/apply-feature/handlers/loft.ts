// POST /apply-feature, the loft create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  LoftConnections,
  renderCreatedLoft,
  type ApplyFeatureEditSpec,
  type LoftEditOptions,
  type LoftProfileSpec,
} from '../../../apply-feature-edit/index.ts';
import { CurveProfile } from '../curve-profile.ts';
import { scopeCrossFileError } from '../locations.ts';
import { makeProducerMerger, makeSelectorSynthesizer, mergeScopeProducers } from '../synthesis.ts';
import {
  LOFT_PROFILE_SELECTION,
  loftProfileOwners,
  loftProfileStatements,
  synthesizeLoftConnections,
  validateLoft,
  type LoftProfileInput,
} from '../validate/loft.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

/** The refusal of profiles, or guides, whose statements and picks live in more than one file. */
const PROFILES_CROSS_FILE = 'the loft profiles come from features in different files';

// Loft takes an ordered list of profiles, one argument each — a solid's
// sketches and picked faces mixed freely, a surface's curves, entities of a
// sketch and picked edges. Picks run synthesis ONE PROFILE AT A TIME: the
// kernel groups picks by (producer, bucket), so a batched call would merge
// same-bucket faces into one part and destroy profile order and arity.
export async function handleLoft(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  const request = validateLoft(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  try {
    const code = fluidCadServer.getCurrentCode();
    const merger = makeProducerMerger();
    const { producers, merge: mergeProducer } = merger;
    const parts: ApplyFeatureEditSpec['parts'] = [];
    const imports = new Set<string>();
    // The statements the profiles name share one file (validateLoft holds
    // them to it); every pick must be synthesized from it too.
    const synthesis = makeSelectorSynthesizer({
      res, fluidCadServer, code, parts, imports, mergeProducer,
      filePath: loftProfileStatements(request.profiles)[0]?.filePath ?? null,
      callees: ctx.currentCallees,
    });

    /** One profile as the spec writes it; null once the request is refused. */
    const resolve = async (profile: LoftProfileInput): Promise<LoftProfileSpec | null> => {
      if (profile.kind === 'sketch') {
        return {
          kind: 'sketch',
          producer: mergeProducer({ line: profile.line, column: profile.column, featureType: 'sketch', nameHint: 's', bind: true }),
        };
      }
      if (profile.kind === 'face') {
        const folded = await synthesis.synthesize([profile.pick], 'loft', {
          multi: 'a loft profile must be a single face selection', crossFile: PROFILES_CROSS_FILE,
        });
        return folded ? { kind: 'selector', part: folded.parts[0] } : null;
      }
      const picks = await CurveProfile.resolveCreated(profile.picks, merger, synthesis, {
        multi: LOFT_PROFILE_SELECTION, chains: profile.chains,
      });
      return picks ? picks[0] : null;
    };
    const profiles: LoftProfileSpec[] = [];
    for (const profile of request.profiles) {
      const resolved = await resolve(profile);
      if (!resolved) {
        return;
      }
      profiles.push(resolved);
    }
    const filePath = synthesis.filePath();
    if (filePath === null) {
      res.status(422).json({ success: false, reason: 'the loft has no profile' });
      return;
    }

    // Guides are bound wire producers (a sketch() or a helix() statement),
    // merged like the sketch profiles (a statement can't double as profile
    // and guide — validateLoft rejected that — but the merge keeps the
    // invariant local).
    const guides: NonNullable<LoftEditOptions['guides']> = [];
    for (const guide of request.guides) {
      if (guide.filePath !== filePath) {
        res.status(422).json({ success: false, reason: 'the loft guides come from features in different files' });
        return;
      }
      guides.push({
        kind: 'sketch',
        producer: mergeProducer({
          line: guide.line, column: guide.column,
          featureType: 'wire', nameHint: 'g', bind: true,
        }),
      });
    }

    // Connection producers go through the merger, so they are folded
    // BEFORE the scope solids: the scope pass appends to the list directly
    // and would be invisible to a later merge (one statement, two producers).
    const connectionResult = await synthesizeLoftConnections(fluidCadServer, request.connections,
      filePath, mergeProducer, { filePath, line: producers[0].line, column: producers[0].column },
      loftProfileOwners(request.profiles), await ctx.currentCallees());
    if ('error' in connectionResult) {
      res.status(422).json({ success: false, reason: connectionResult.error });
      return;
    }
    for (const symbol of connectionResult.imports) {
      imports.add(symbol);
    }

    // Scope solids fold in last — a profile's own producer can double as
    // the scope target, matched by line like every statement key (no
    // later mergeProducer call runs, so the direct pushes stay aligned).
    const crossFile = scopeCrossFileError(request.scope, filePath);
    if (crossFile) {
      res.status(422).json({ success: false, reason: crossFile });
      return;
    }
    const scope = mergeScopeProducers(producers, request.scope);
    const options: LoftEditOptions = {
      op: request.op,
      ...(request.surface ? { surface: true } : {}),
      thin: request.thin,
      profiles,
      guides: guides.length > 0 ? guides : undefined,
      startCondition: request.startCondition ?? undefined,
      endCondition: request.endCondition ?? undefined,
      connections: connectionResult.connections,
      scope,
    };
    const activePart = activePartFor(filePath);
    const spec: ApplyFeatureEditSpec = {
      feature: 'loft', loft: options, filePath, producers, parts,
      imports: [...imports], newVariables,
      ...(activePart ? { activePart } : {}),
    };
    // The connections' sketch points and the profiles' sketch entities are
    // exported in one pass, as the transform stages them.
    const staged = await CurveProfile.stageCreated(res, code, spec, ctx.currentCallees, LoftConnections.prepare);
    if (!staged) {
      return;
    }
    const rendered = renderCreatedLoft(staged.spec.loft!, staged.spec.parts, staged.varFor, staged.scopeVars(scope));
    if ('error' in rendered) {
      res.status(422).json({ success: false, reason: rendered.error });
      return;
    }
    if (preview === true) {
      res.json({ success: true, preview: rendered.statement });
      return;
    }
    await dispatcher.dispatch(res, spec, { success: true, preview: rendered.statement });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}
