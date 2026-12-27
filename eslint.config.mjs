import obsidianmd from 'eslint-plugin-obsidianmd';
import tseslint from 'typescript-eslint';

const required = 'error';

export default [
  ...obsidianmd.configs.recommended,
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      obsidianmd,
      '@typescript-eslint': tseslint.plugin,
    },
    rules: {
      'no-control-regex': required,
      'no-useless-escape': required,
      'no-regex-spaces': required,
      'obsidianmd/no-unsupported-api': required,
      'obsidianmd/no-static-styles-assignment': required,
      'obsidianmd/regex-lookbehind': required,
      'obsidianmd/detach-leaves': required,
      'obsidianmd/settings-tab/no-manual-html-headings': required,
      'obsidianmd/prefer-file-manager-trash-file': required,
      'obsidianmd/prefer-instanceof': 'warn',
      'obsidianmd/prefer-window-timers': 'warn',
      'obsidianmd/no-global-this': 'warn',
      '@typescript-eslint/no-unnecessary-type-assertion': required,
      '@typescript-eslint/no-deprecated': required,
      '@typescript-eslint/no-unused-vars': [
        required,
        { argsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      '@typescript-eslint/no-unsafe-argument': required,
      '@typescript-eslint/no-unsafe-assignment': required,
      '@typescript-eslint/no-unsafe-call': required,
      '@typescript-eslint/no-unsafe-member-access': required,
      '@typescript-eslint/no-unsafe-return': required,
      '@typescript-eslint/no-floating-promises': required,
      '@typescript-eslint/no-misused-promises': 'warn',
      'no-restricted-imports': [
        required,
        {
          patterns: [
            {
              group: ['node:*'],
              message: 'Do not import Node built-ins in src/; Recraft targets both desktop and mobile (isDesktopOnly: false).',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        required,
        {
          selector: 'JSXAttribute[name.name="dangerouslySetInnerHTML"]',
          message: 'Do not use dangerouslySetInnerHTML; render Markdown via <MarkdownBlock /> and Obsidian MarkdownRenderer.',
        },
        {
          selector: 'CallExpression[callee.type="MemberExpression"][callee.property.name=/^(createElement|createDocumentFragment)$/]',
          message: 'Use Preact JSX or Obsidian createEl/createFragment instead of raw document.createElement.',
        },
        {
          selector: 'JSXOpeningElement[name.name=/^(nav|section|aside|main|header|footer|div)$/] > JSXAttribute[name.name="aria-label"]',
          message: 'Obsidian renders aria-label as a hover tooltip; use aria-labelledby with a hidden label element on containers.',
        },
      ],
    },
  },
  {
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        required,
        {
          patterns: [
            {
              group: ['node:*', 'obsidian', 'preact', 'preact/*', '@codemirror/*'],
              message: 'src/core/ must remain pure TypeScript with zero Obsidian, Preact, or Node dependencies.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/obsidian/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        required,
        {
          patterns: [
            {
              group: ['node:*', 'preact', 'preact/*'],
              message: 'src/obsidian/ is the host adapter layer and must not import UI framework modules.',
            },
          ],
        },
      ],
    },
  },
];
