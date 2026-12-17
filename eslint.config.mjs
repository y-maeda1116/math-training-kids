// security-base の共通設定（configs/eslint.config.base.mjs）に、このリポジトリの実行環境を足したもの。
import securityBase from './configs/eslint.config.base.mjs';
import globals from 'globals';

export default [
  ...securityBase,
  {
    ignores: ['test-results/', 'playwright-report/'],
  },
  {
    // main.js・records.js はブラウザで <script> として読み込む素の JS。
    // records.js が公開する MtkRecords を main.js が使うため、ES モジュールではなく script として扱い、
    // MtkRecords はグローバルとして宣言する。
    files: ['main.js', 'records.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, module: 'readonly', MtkRecords: 'readonly' },
    },
  },
  {
    files: ['tests/**/*.js', 'playwright.config.js'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
  },
];
