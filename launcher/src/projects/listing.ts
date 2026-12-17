import path from 'path';
import { EngineUpgrade } from '../engine/upgrade.ts';
import { projectInstalledEngine, readProjectPin } from '../engine/project-pin.ts';
import { isEngineManagedLink } from '../engine/resolver.ts';
import { listRecentProjects } from './app-state.ts';
import { ProjectPackage } from './project-package.ts';
import type { ProjectsRoot } from './projects-root.ts';
import { thumbnailStamp, type ThumbnailUrl } from '../previews/thumbnails.ts';
import type { EngineOptions, StartProject } from '../start/contract.ts';

/**
 * What the start screen lists: the recents, each with its preview and the
 * engine it runs on, and — for the engine dialog — what a project can move to.
 * Read live on every call, so a pin moved from the engine dialog, a preview
 * captured on close, or a project opened in another window shows up at once.
 */

export type ProjectOpenCheck = (projectPath: string) => boolean;

/** What a launcher adds to a listing: which projects it has open, and how its start page loads a preview. */
export type ListingContext = { isOpen: ProjectOpenCheck; thumbnailUrl: ThumbnailUrl };

export function describeProject(projectPath: string, lastOpenedAt: string, context: ListingContext): StartProject {
  // An install the user made wins, a link the engine planted does not count
  // as one, and the pin is read live so a moved pin shows without reopening.
  const own = isEngineManagedLink(projectPath) ? null : projectInstalledEngine(projectPath);
  const pin = readProjectPin(projectPath).engine;
  const latest = EngineUpgrade.latestVersion();
  return {
    path: projectPath,
    name: path.basename(projectPath),
    engine: own ?? pin,
    engineSource: own ? 'own' : pin ? 'pin' : null,
    latest: !own && pin !== null && pin === latest,
    upgradeTo: EngineUpgrade.pendingFor(projectPath)?.to ?? null,
    lastOpenedAt,
    open: context.isOpen(projectPath),
    thumbnail: thumbnailOf(projectPath, context.thumbnailUrl),
    package: ProjectPackage.read(projectPath),
  };
}

function thumbnailOf(projectPath: string, url: ThumbnailUrl): string | null {
  const stamp = thumbnailStamp(projectPath);
  return stamp ? url(stamp) : null;
}

/**
 * Every stored recent that still exists, newest first. With a projects root,
 * every project in that folder instead: the ones opened before come first,
 * newest first, then the rest by name; a recent outside the root is not
 * listed, since the launcher would refuse to open it.
 */
export function listStartProjects(context: ListingContext, root: ProjectsRoot | null = null): { projects: StartProject[] } {
  const recents = listRecentProjects();
  if (!root) {
    return { projects: recents.map((entry) => describeProject(entry.path, entry.lastOpenedAt, context)) };
  }
  const openedAt = new Map(recents.map((entry) => [entry.path, entry.lastOpenedAt]));
  const projects = root
    .list()
    .map((project) => describeProject(project.path, openedAt.get(project.path) ?? '', context))
    .sort((a, b) => (a.lastOpenedAt === b.lastOpenedAt ? 0 : b.lastOpenedAt.localeCompare(a.lastOpenedAt)));
  return { projects };
}

/** What the "Change engine version…" dialog lists for one project. */
export function engineOptionsFor(projectPath: string): EngineOptions {
  const project = describeProject(projectPath, '', { isOpen: () => false, thumbnailUrl: () => '' });
  return {
    current: project.engine,
    currentSource: project.engineSource,
    latest: EngineUpgrade.latestVersion(),
    choices: EngineUpgrade.choices(),
  };
}
