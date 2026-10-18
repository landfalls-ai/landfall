// One place that answers "is this a development build?", for the copy-length
// warnings (`EmptyState` hint, `InfoTip` body). specs/20261018-ui-overhaul.
//
// A bundler replaces `process.env.NODE_ENV` with a literal, but does not define
// `process` itself, so a guard written `typeof process !== 'undefined' && ...` is
// false in the browser and the warning only ever runs under Jest. Reading
// `process.env.NODE_ENV` directly inside a try keeps the replacement working and
// does not throw where there is neither a `process` nor a replacement.
export function inDevelopment(): boolean {
  try {
    return process.env.NODE_ENV !== 'production';
  } catch {
    return false; // no `process` and no bundler replacement: say nothing
  }
}
