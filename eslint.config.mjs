import tseslint from '@typescript-eslint/eslint-plugin';
import tsparser from '@typescript-eslint/parser';
import prettier from 'eslint-config-prettier';

export default [
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/build/**', '**/coverage/**', '**/.nx/**'],
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parser: tsparser,
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    },
    plugins: { '@typescript-eslint': tseslint },
    rules: {
      ...tseslint.configs.recommended.rules,
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  {
    // Library boundary (specs/20260914-090029-edge-desktop-parity, T003): a
    // shared library never imports an application. `libs/org-ui` is extracted
    // OUT of apps/web, and without this rule a page that still reached back
    // into apps/web would compile under tsconfig paths and only fail when the
    // Electron renderer bundled it — in `package:mac`, which is tag-triggered.
    files: ['libs/**/*.ts', 'libs/**/*.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/apps/web/**', '**/apps/edge/**', '**/apps/core-api/**'],
              message:
                'A library must not import from an application. Move the shared code into the library (or a lower one) instead.',
            },
          ],
        },
      ],
    },
  },
  prettier,
];
