import js from '@eslint/js';
import globals from 'globals';
export default [
  { ignores: ['node_modules/**', 'data-runtime/**'] },
  js.configs.recommended,
  { languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } }, rules: { 'no-unused-vars': ['error', { argsIgnorePattern: '^_|^next$', caughtErrors: 'none' }], 'no-empty': ['error', { allowEmptyCatch: true }], 'no-fallthrough': 'off', 'no-useless-assignment': 'off' } },
  { files: ['public/**'], languageOptions: { globals: { ...globals.browser, ...globals.serviceworker } } },
];
