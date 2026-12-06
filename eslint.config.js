import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import svelte from 'eslint-plugin-svelte';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/build/**',
      '**/dist/**',
      '.svelte-kit/**',
      '**/.svelte-kit/**',
      'data/**',
      '.*/**', // pastas locais com ponto (ferramentas e caches)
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
      // SPA estático servido na raiz do domínio (sem paths.base), então resolve() não teria o que resolver
      'svelte/no-navigation-without-resolve': 'off',
    },
  },
  prettier,
  ...svelte.configs['flat/prettier'],
);
