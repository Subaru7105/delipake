// ESLint の設定（全パッケージ共通）。`npm run lint` で実行する。
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/dist-e2e/**', '**/dist-e2e-online/**', '**/node_modules/**', '**/*.d.ts', '**/test-results/**', '**/playwright-report/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // 使っていない変数は消す（_ で始まる引数は「わざと使わない」印として許す）
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // 型だけの import は import type で書く（ビルド後に不要な import を残さない）
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      // == null（null と undefined をまとめて調べる）だけは許す
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  // サーバーとテスト・設定ファイルは Node.js で動く
  {
    files: ['apps/server/**/*.ts', '**/test/**/*.ts', '**/e2e/**/*.ts', '**/*.config.{ts,js,mjs}'],
    languageOptions: { globals: globals.node },
  },
  // Web クライアントはブラウザで動く React
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      // フックの呼び方と依存配列。v7 の React Compiler 向けの厳しい規則は使わない
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
);
