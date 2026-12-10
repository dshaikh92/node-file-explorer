import angularTemplate from '@angular-eslint/eslint-plugin-template';
import angularTemplateParser from '@angular-eslint/template-parser';
import js from '@eslint/js';
import nx from '@nx/eslint-plugin';
import type { ESLint, Linter } from 'eslint';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier/flat';
import tseslint from 'typescript-eslint';

const nxRules = nx.rules as unknown as NonNullable<ESLint.Plugin['rules']>;
const templateRules = angularTemplate.rules as unknown as NonNullable<ESLint.Plugin['rules']>;
const inlineTemplates = angularTemplate.processors['extract-inline-html'] as unknown as NonNullable<
  Linter.Config['processor']
>;

const moduleBoundaries = {
  depConstraints: [
    { sourceTag: 'scope:api', onlyDependOnLibsWithTags: ['scope:api', 'scope:shared'] },
    { sourceTag: 'scope:web', onlyDependOnLibsWithTags: ['scope:web', 'scope:shared'] },
    { sourceTag: 'scope:shared', onlyDependOnLibsWithTags: ['scope:shared'] },
    { sourceTag: 'scope:e2e', onlyDependOnLibsWithTags: ['scope:api', 'scope:shared'] },
    {
      sourceTag: 'type:app',
      onlyDependOnLibsWithTags: ['type:shell', 'type:core', 'type:domain'],
    },
    {
      sourceTag: 'type:shell',
      onlyDependOnLibsWithTags: ['type:feature', 'type:core', 'type:domain'],
    },
    {
      sourceTag: 'type:feature',
      onlyDependOnLibsWithTags: ['type:feature', 'type:core', 'type:domain'],
    },
    { sourceTag: 'type:core', onlyDependOnLibsWithTags: ['type:domain', 'type:logging'] },
    { sourceTag: 'type:domain', onlyDependOnLibsWithTags: [] },
  ],
};

export default defineConfig(
  globalIgnores(['dist/', '.nx/', '.angular/', 'coverage/', 'playwright-report/', 'test-results/']),
  js.configs.recommended,
  {
    files: ['**/*.{ts,cts,mts}'],
    extends: [tseslint.configs.recommendedTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: {
        project: [
          './apps/api/tsconfig.test.json',
          './apps/web/tsconfig.app.json',
          './apps/web-e2e/tsconfig.json',
          './tsconfig.eslint.json',
        ],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      eqeqeq: 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/explicit-function-return-type': ['error', { allowExpressions: true }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { args: 'all', argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['apps/**/*.ts', 'libs/**/*.ts'],
    plugins: { '@nx': { rules: nxRules } },
    rules: {
      '@nx/enforce-module-boundaries': ['error', moduleBoundaries],
    },
  },
  {
    files: ['apps/web/src/**/*.ts', 'libs/web/**/*.ts'],
    processor: inlineTemplates,
  },
  {
    files: ['apps/web/src/**/*.html', 'libs/web/**/*.html'],
    languageOptions: { parser: angularTemplateParser },
    plugins: { '@angular-eslint/template': { rules: templateRules } },
    rules: {
      '@angular-eslint/template/no-any': 'error',
      '@angular-eslint/template/no-call-expression': 'error',
    },
  },
  {
    files: ['libs/web/features/explorer/src/lib/explorer.html'],
    rules: {
      // These are Angular signal reads, with no side effects during rendering.
      '@angular-eslint/template/no-call-expression': [
        'error',
        {
          allowList: [
            'page',
            'kind',
            'name',
            'nameError',
            'canCreate',
            'formError',
            'deletion',
            'renameDraft',
            'renameNameError',
            'canRename',
            'saving',
            'pageError',
            'loadingPage',
            'listing',
            'folderId',
            'revision',
          ],
        },
      ],
    },
  },
  {
    files: ['libs/web/features/search/src/lib/file-search.html'],
    rules: {
      '@angular-eslint/template/no-call-expression': [
        'error',
        {
          allowList: [
            'text',
            'scope',
            'hasSearchText',
            'suggestions',
            'selected',
            'exactState',
            'results',
            'pageError',
            'loadingPage',
          ],
        },
      ],
    },
  },
  prettier,
);
