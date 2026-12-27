import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import ts from 'typescript-eslint';

/** Strict typing, everywhere. An exception needs a comment that says why. */
export default defineConfig(
  {
    ignores: [
      'dist',
      '.test-build',
      '.stress-build',
      '.examples-build',
      'tools',
      '_site',
      'eslint.config.js',
    ],
  },
  js.configs.recommended,
  ts.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        project: [
          'tsconfig.test.json',
          'tsconfig.stress.json',
          'tsconfig.examples.json',
          'tsconfig.registry.json',
        ],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/strict-boolean-expressions': 'off',
      // The registry is made of empty interfaces, for you to fill in.
      '@typescript-eslint/no-empty-object-type': ['error', { allowInterfaces: 'always' }],
      '@typescript-eslint/consistent-type-definitions': 'off',
      '@typescript-eslint/no-confusing-void-expression': [
        'error',
        {
          ignoreArrowShorthand: true,
          ignoreVoidReturningFunctions: true,
          ignoreVoidOperator: true,
        },
      ],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-meaningless-void-operator': 'off',
      // Every port may be async, whether or not this one waits for anything.
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          allowForKnownSafeCalls: [
            { from: 'package', name: ['describe', 'it', 'test'], package: 'node:test' },
          ],
        },
      ],
    },
  },
  {
    files: ['test/**', 'stress/**'],
    rules: {
      // A test that finds nothing should fail, and tests pass wrong things on purpose.
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/restrict-template-expressions': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-unnecessary-condition': 'off',
      '@typescript-eslint/no-misused-promises': 'off',
      '@typescript-eslint/no-unnecessary-type-parameters': 'off',
    },
  },
  {
    // Two arguments of one type can be swapped, and it still compiles. So everything public takes names.
    files: ['src/ports/**', 'src/adapters/**', 'src/core/types.ts', 'src/testing/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...[
          'TSMethodSignature[params.length>0] > :matches(Identifier[typeAnnotation.typeAnnotation.type=/Keyword$/], RestElement).params',
          'TSMethodSignature[params.length>1]',
          'TSFunctionType[params.length>1]',
          'ExportNamedDeclaration > FunctionDeclaration > Identifier.params',
          'ExportNamedDeclaration > FunctionDeclaration[params.length>1]',
        ].map((selector) => ({
          selector,
          message: 'Take one object with named fields, not arguments in order.',
        })),
      ],
    },
  },
  {
    files: ['src/**'],
    ignores: ['src/core/typed.ts'],
    rules: {
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
    },
  },
);
