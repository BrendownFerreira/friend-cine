import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import svelte from 'eslint-plugin-svelte';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'legacy/**',
      '**/build/**',
      '**/dist/**',
      '.svelte-kit/**',
      '**/.svelte-kit/**',
      'data/**',
      '.superpowers/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...svelte.configs['flat/recommended'],
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
    rules: {
      'no-undef': 'off', // o TypeScript já checa os globais do navegador
      'svelte/no-navigation-without-resolve': 'off', // SPA estático na raiz do domínio: sem base path para resolver
    },
  },
  prettier,
  ...svelte.configs['flat/prettier'],
);
