// Flat ESLint config for apps/edge.
//
// The repo's lint story: every other project's `lint` Nx target is a
// placeholder `echo`, and the only real config is the flat `eslint.config.mjs`
// at the repo root. `apps/edge` runs a REAL lint instead of a placeholder —
// strictly more than the convention gives, and the reason this file is flat
// config rather than the `.eslintrc` tasks.md names: ESLint 9 (the pinned
// major) resolves flat config, and a `.eslintrc` here would be silently
// ignored, which is worse than either option.
//
// It composes the root config rather than forking it, then adds the two
// process-boundary rules that only matter in a two-process Electron app.
import rootConfig from '../../eslint.config.mjs';

export default [
  ...rootConfig,
  {
    ignores: [
      // Throwaway by contract (T004): a spike is run by hand against a real
      // build and then deleted or promoted. Holding it to the app's lint bar
      // would defeat the point of it being throwaway.
      'test/spikes/**',
      'dist/**',
      'out/**',
    ],
  },
  {
    // Boundary (specs/20260914-090029-edge-desktop-parity, T003): the panel
    // composes shared libraries through their package barrels and never
    // reaches into `apps/web` or into a lib's `src/` — the lint rule exists
    // because nothing else enforces it: the renderer's Vite has per-hop
    // aliases (see electron.vite.config.ts) that would happily resolve a deep
    // import, and the failure would only surface in `package:mac`, which is
    // tag-triggered.
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/apps/web/**'],
              message:
                'apps/edge must not import from apps/web. Shared surfaces live in libs/warroom-ui and libs/org-ui; move the code there first.',
            },
            {
              group: ['@landfall/org-ui/src/**', '@landfall/warroom-ui/src/**/*.ts', '@landfall/warroom-ui/src/**/*.tsx'],
              message:
                'Import shared libraries through their barrel (@landfall/org-ui, @landfall/warroom-ui). Deep source imports bypass the seam. (The lib CSS subpaths are the one intended exception.)',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/daemon/**/*.ts'],
    rules: {
      // The daemon is headless and runs under ELECTRON_RUN_AS_NODE=1 (T022).
      // Importing `electron` there would pull in the whole GUI runtime and
      // break the process split FR-040/SC-012 depend on.
      // Flat config replaces a rule's options wholesale per matching block, so
      // the boundary patterns from the block above are repeated here rather
      // than silently dropped for daemon files.
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'electron',
              message:
                "The daemon runs headless under ELECTRON_RUN_AS_NODE=1 and must not import 'electron'. Panel-only APIs belong in src/panel/.",
            },
          ],
          patterns: [
            {
              group: ['**/apps/web/**'],
              message:
                'apps/edge must not import from apps/web. Shared surfaces live in libs/warroom-ui and libs/org-ui; move the code there first.',
            },
            {
              group: ['@landfall/org-ui/src/**', '@landfall/warroom-ui/src/**/*.ts', '@landfall/warroom-ui/src/**/*.tsx'],
              message:
                'Import shared libraries through their barrel (@landfall/org-ui, @landfall/warroom-ui). Deep source imports bypass the seam.',
            },
          ],
        },
      ],
    },
  },
];
