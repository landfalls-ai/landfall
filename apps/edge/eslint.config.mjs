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
    files: ['src/daemon/**/*.ts'],
    rules: {
      // The daemon is headless and runs under ELECTRON_RUN_AS_NODE=1 (T022).
      // Importing `electron` there would pull in the whole GUI runtime and
      // break the process split FR-040/SC-012 depend on.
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
        },
      ],
    },
  },
];
