// The services and per-request fields the apply-feature endpoints and feature handlers share.

import type { RouteResponse } from '../../http/router.ts';
import type { FluidCadServer } from '../../fluidcad-server/index.ts';
import { FeatureEditDispatcher } from '../../edit-dispatch.ts';
import type { ApplyFeatureEditSpec, FeatureCallees, FeatureCalleeSource, FeatureEditApply } from '../../apply-feature-edit/index.ts';
import type { GlobalParamCatalog } from '../../global-params/catalog.ts';
import { ForeignPickResolver, type ForeignPickSummary } from '../foreign-exposure.ts';
import type { FeatureCatalogEntry } from '../../feature-catalog/catalog.ts';
import type { SketchLoc } from './locations.ts';
import { makeSynthesisOptionsForFile } from './synthesis.ts';
import { validateNewVariables } from './validate/common.ts';

/** The feature catalog as the custom feature arms read it: every feature the project offers. */
export type FeatureCatalogReader = {
  /** Every feature, error entries included; null while the engine is not up. */
  list(): Promise<FeatureCatalogEntry[] | null>;
  /**
   * The specifier `filePath` imports an entry's builder by — the package's
   * bare name for a package's feature (`FeatureCatalog.importSpecifier`);
   * null when the file can't reach it. Absent, the module's relative path.
   */
  importSpecifier?(entry: FeatureCatalogEntry, filePath: string): string | null;
  /** Why {@link importSpecifier} answered null, as a sentence. */
  unreachableReason?(entry: FeatureCatalogEntry): string;
  /**
   * Pin a library entry's package into the project before the statement
   * is written (K7); resolves null when nothing needed pinning, and throws
   * the adoption's refusal.
   */
  adoptForUse?(entry: FeatureCatalogEntry): Promise<unknown>;
};

/** What every endpoint of the apply-feature router shares, created once per router. */
export type ApplyFeatureServices = {
  fluidCadServer: FluidCadServer;
  dispatcher: FeatureEditDispatcher;
  /** The global-parameters catalog, so a transform imports the project parameters an expression reads (§2.8). */
  globals?: GlobalParamCatalog;
  synthesisOptionsForFile: ReturnType<typeof makeSynthesisOptionsForFile>;
  /**
   * What the calls in a file build, custom features included (the feature
   * catalog follows its imports); the built-in lists alone when the router
   * has no catalog.
   */
  callees: FeatureCalleeSource;
  /** The features a custom feature request names, by id; absent, custom features are refused. */
  catalog?: FeatureCatalogReader;
  /** The code transform, over {@link callees}: the editor round trip, and dry runs that stage an edit. */
  applyEdit: FeatureEditApply;
  foreignPicks: ForeignPickResolver;
  /** Lands cross-file expose() creates through their own dispatches; answers the request itself on failure. */
  dispatchCrossFileCreates: (res: RouteResponse, creates: ApplyFeatureEditSpec[]) => Promise<boolean>;
  /** A foreign pick list as the apply-feature response carries it. */
  foreignBody: (picks: ForeignPickSummary[]) => { foreign?: { picks: ForeignPickSummary[] } };
};

/** Declarations a dialog expression field committed, as `validateNewVariables` accepts them. */
export type NewVariables = Exclude<ReturnType<typeof validateNewVariables>, { error: string }>['newVariables'];

/**
 * One POST /apply-feature request: the services plus the body fields every
 * feature branch reads. `feature`, `value`, `preview` and `selectorOverride`
 * are the raw body fields; each branch validates what it uses.
 */
export type ApplyFeatureRequestContext = ApplyFeatureServices & {
  feature: any;
  value: any;
  preview: any;
  selectorOverride: any;
  newVariables: NewVariables;
  activePartLoc: SketchLoc | null;
  /** The active part for `filePath`, or undefined when it lives in another buffer. */
  activePartFor: (filePath: string | null) => { line: number; column: number } | undefined;
  /** The current buffer's {@link ApplyFeatureServices.callees}, resolved on first use. */
  currentCallees: () => Promise<FeatureCallees>;
};
