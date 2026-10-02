// render.ts: the one pure function three surfaces share
// (specs/20261002-second-brain-vault, contracts/vault.md section 2). The zip a
// person downloads, the pages the hosted connector returns and the pages the
// Wiki view shows are all this function's output.
//
// Deterministic: the same input gives the same bytes. Nothing here reads a
// clock (`generatedAt` is part of the input), a locale, or a random number;
// every list is sorted by an explicit key before it is written.
import { maskInput, VaultContext } from './context';
import { renderCanvas, renderSkills, renderTypes, renderViews } from './extras';
import { renderHealth, renderIndex, renderLog, renderNotesReadme, renderSchema, renderStart } from './meta';
import { renderImprovement, renderIncident, renderLesson, renderRedirects, renderResource } from './pages';
import { byText, maskIdentifiers } from './text';
import type { RenderedVault, RenderOptions, VaultFile, VaultInput, VaultPathIndex } from './types';

/**
 * Render the vault and say which page each lesson, resource, incident and
 * improvement became. With `ids: 'omit'` no file contains an internal id.
 */
export function renderVaultIndexed(rawInput: VaultInput, opts: RenderOptions): RenderedVault {
  const omit = opts.ids === 'omit';
  // With ids omitted the input is masked before anything is named, so a page
  // can get another name than it has in the Wiki view. The unmasked names are
  // worked out once so that `landfall_url` is written only where it opens a page.
  const ctx = omit ? new VaultContext(maskInput(rawInput), opts, new VaultContext(rawInput, opts).allPaths()) : new VaultContext(rawInput, opts);

  const byPath = (a: VaultFile, b: VaultFile): number => byText(a.path, b.path);
  const lessons = ctx.lessons.map((l) => renderLesson(ctx, l)).sort(byPath);
  const resources = ctx.resources.map((r) => renderResource(ctx, r)).sort(byPath);
  const incidents = ctx.incidents.map((i) => renderIncident(ctx, i)).sort(byPath);
  const improvements = ctx.improvements.map((i) => renderImprovement(ctx, i)).sort(byPath);
  const entities = [...lessons, ...resources, ...incidents, ...improvements];
  // Kept apart from the entities: a redirect page is not listed in the index,
  // counted as a lesson, or asked "does anything link here" by the health report.
  const redirects = renderRedirects(ctx).sort(byPath);

  const start = renderStart(ctx);
  const schema = renderSchema(ctx);
  const health = renderHealth(ctx, entities);
  const log = renderLog(ctx, entities);
  const rest = [renderNotesReadme(ctx), ...renderViews(), renderCanvas(ctx), ...renderSkills()];
  const config = renderTypes();
  const index = renderIndex(ctx, [start, schema, log, health, ...entities, ...rest], redirects.length);

  let files: VaultFile[] = [start, schema, index, log, health, ...entities, ...redirects, ...rest, config];
  // Belt and braces for the connector's rule. The input was masked before
  // anything was named, so this pass finds nothing in a correct build; it
  // exists so that one future field cannot put an id into a remote result.
  if (omit) files = files.map((f) => ({ ...f, content: maskIdentifiers(f.content), title: maskIdentifiers(f.title), summary: maskIdentifiers(f.summary) }));

  const invert = (paths: ReadonlyMap<string, string>): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [id, path] of [...paths].sort((a, b) => byText(a[1], b[1]))) out[path] = id;
    return out;
  };
  const pathIndex: VaultPathIndex = {
    lessons: invert(ctx.lessonPath),
    resources: invert(ctx.resourcePath),
    incidents: invert(ctx.incidentPath),
    improvements: invert(ctx.improvementPath),
  };
  return { files, index: pathIndex };
}

/** The files of the vault. See {@link renderVaultIndexed}. */
export function renderVault(input: VaultInput, opts: RenderOptions): VaultFile[] {
  return renderVaultIndexed(input, opts).files;
}
