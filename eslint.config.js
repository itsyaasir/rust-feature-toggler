const globals = require('globals');

module.exports = [
  { ignores: ['dist/', '.vscode-test/'] },
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2018,
      sourceType: 'commonjs',
      globals: { ...globals.node, ...globals.mocha },
    },
    rules: {
      'no-const-assign': 'warn',
      'no-this-before-super': 'warn',
      'no-undef': 'warn',
      'no-unreachable': 'warn',
      'no-unused-vars': ['warn', { caughtErrors: 'none' }],
      'constructor-super': 'warn',
      'valid-typeof': 'warn',
    },
  },
];
