// Lint for the workspaces (shared, server, web) and the repo's scripts. The mobile app has its
// own config (mobile/eslint.config.js, Expo's), run with `npm run lint` in mobile/.
import js from '@eslint/js';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/node_modules/**', 'mobile/**', 'data/**', 'coverage/**', 'web/public/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['server/**/*.ts', 'shared/**/*.ts', 'scripts/**/*.mjs', '*.js', '**/*.config.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['web/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks, 'jsx-a11y': jsxA11y },
    rules: { ...reactHooks.configs.recommended.rules, ...jsxA11y.flatConfigs.recommended.rules },
  },
  {
    files: ['web/src/**/*.{ts,tsx}'],
    rules: {
      // Inputs in a dialog take focus when it opens, which is what a dialog should do.
      'jsx-a11y/no-autofocus': 'off',
      // Known gaps (React Compiler-style effect and ref patterns), to fix when App, SettingsPage
      // and CodeCapture are split up. Warnings until then, so new code is still checked.
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
    },
  },
  {
    // Colours that change with dark mode are tokens (web/src/index.css): border-line, not
    // border-slate-200 dark:border-night-700. This flags the dark half of a pair that has a token,
    // in any string, template or class helper. Colours with no dark: prefix (Flip through's
    // always-dark night greys, print) aren't affected. A real exception takes a disable comment
    // for no-restricted-syntax on the line before, saying why.
    files: ['web/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...[
          {
            classes: '(border|divide)-night-700',
            message: 'Use the line token (border-line, divide-line) instead of a light/dark pair.',
          },
          {
            classes: 'border-night-600',
            message: 'Use the line-strong token (border-line-strong) instead of a light/dark pair.',
          },
          {
            classes: 'bg-night-(650|750|800|850)',
            message:
              'Use a surface token instead of a light/dark pair: bg-surface (cards), bg-field (fields, inset panels), bg-subtle (quiet fills), bg-raised (menus, secondary buttons) or bg-raised-hover.',
          },
          {
            classes: 'text-slate-(200|300|400)',
            message:
              'Use a text token instead of a light/dark pair: text-muted (secondary), text-soft (body, a step down) or text-control (controls).',
          },
        ].flatMap(({ classes, message }) => {
          const re = `/(^|[\\s'"\`:])dark:([a-z-]+:)*${classes}(?![\\w-])/`;
          return [
            { selector: `Literal[value=${re}]`, message },
            { selector: `TemplateElement[value.raw=${re}]`, message },
          ];
        }),
      ],
    },
  },
  {
    files: ['**/test/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    // Tests reach into responses and fixtures loosely; `any` there is a shortcut, not a risk.
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    rules: {
      // A leading underscore marks a value that's deliberately unused.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
    },
  }
);
