const assert = require('assert');
const vscode = require('vscode');
const { findFeatureLines, getDeclaredFeatures } = require('../../src/decorations');
const { FeatureCatalog } = require('../../src/features');

suite('Decorations', () => {
  const names = (text) => findFeatureLines(text).map(({ name }) => name);

  test('findFeatureLines finds features only in the [features] section', () => {
    const text = [
      '[dependencies]',
      'tls = "1"',
      '[features] # comment',
      'default = [',
      '  "tls",',
      ']',
      '# off = []',
      'tls = []',
      '"quoted" = []',
      '[lints]',
      'other = []',
    ].join('\r\n');
    assert.deepStrictEqual(names(text), ['default', 'tls', 'quoted']);
    // The dependency of the same name on line 1 must not be picked up instead.
    assert.deepStrictEqual(findFeatureLines(text)[1], { name: 'tls', line: 7, start: 0, end: 3 });
  });

  test('findFeatureLines returns nothing without a [features] section', () => {
    assert.deepStrictEqual(names('[package]\nname = "my-package"\n'), []);
  });

  test('getDeclaredFeatures only returns features cargo knows for that manifest', () => {
    const pkg = { name: 'a', manifestPath: '/project/a/Cargo.toml', features: { tls: [] } };
    const catalog = new FeatureCatalog([pkg]);
    const document = (file) => ({
      uri: vscode.Uri.file(file),
      getText: () => '[features]\ntls = []\nunsaved = []\n',
    });

    const declared = getDeclaredFeatures(document('/project/a/Cargo.toml'), catalog);
    assert.deepStrictEqual(
      declared.map(({ feature, range }) => [feature, range.start.line]),
      [['tls', 1]]
    );
    assert.deepStrictEqual(getDeclaredFeatures(document('/other/Cargo.toml'), catalog), []);
  });
});
