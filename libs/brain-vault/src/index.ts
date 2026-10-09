// @landfall/brain-vault: the Company second brain rendered as an
// Obsidian-compatible vault (specs/20261002-second-brain-vault).
//
// Pure TypeScript: no NestJS, no database, no file system, no clock. One
// function renders the files; the rest read things back out of those files,
// so the download, the hosted connector and the Wiki view cannot disagree.
export * from './types';
export { renderVault, renderVaultIndexed } from './render';
export { backlinksOf, fileForTarget, isMarkdown, linksOf, nearestPages, outgoingOf, recentChanges, resolvePath, wikiLinksIn } from './links';
export { searchVault } from './search';
export { parseFrontmatter, PROPERTY_TYPES, type Properties, type PropertyType, type PropertyValue } from './frontmatter';
export { sanitizeFileName, MAX_NAME_CHARS } from './names';
export { SKILL_NAMES, skillBody, skillDescription } from './extras';
export { hasUuid, maskIdentifiers } from './text';
