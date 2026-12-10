// Guards: no-undef only, for cloud/*/src, lib and public/js (non-test code).
// Why: 2026-12-10, an undefined name (setActive in cloud/sync-worker/src/rooms.js) passed lint.
// Scope is deliberately one rule so no unrelated findings surface. Used by `npm run lint:undef`.
import globals from 'globals';
export default [{
  ignores: ['**/*.test.*', '**/*bundle*', '**/vendor/**', '**/node_modules/**', '**/dist/**', '**/.cache/**', '**/*.cjs'],
}, {
  files: ['**/*.mjs', '**/*.js', '**/*.jsx'],
  languageOptions: { ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } },
    globals: { ...globals.browser, ...globals.node, ...globals.serviceworker, WebSocketPair: 'readonly', HTMLRewriter: 'readonly' } },
  linterOptions: { reportUnusedDisableDirectives: 'off' },
  rules: { 'no-undef': 'error' },
}];
