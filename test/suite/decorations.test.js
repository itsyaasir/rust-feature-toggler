const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vscode = require('vscode');
const {
  findFeatureLines,
  getCheckedFeatures,
  getDeclaredFeatures,
  getMenuLines,
} = require('../../src/decorations');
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
    const pkg = { name: 'a', manifestPath: '/project/a/Cargo.toml', features: { default: ['tls'], tls: [], json: [] } };
    const catalog = new FeatureCatalog([pkg]);
    const document = (file) => ({
      uri: vscode.Uri.file(file),
      getText: () => '[features]\ntls = []\nunsaved = []\njson = []\n',
    });

    const declared = getDeclaredFeatures(
      document('/project/a/Cargo.toml'),
      catalog,
      ['json'],
      false
    );
    assert.deepStrictEqual(
      declared.map(({ feature, range, state }) => [feature, range.start.line, state]),
      [
        ['tls', 1, { selected: false, through: 'default' }],
        ['json', 3, { selected: true }],
      ]
    );
    // tls is on through default, so the line number menu cannot offer anything for it.
    assert.deepStrictEqual(getMenuLines(declared), { enabledLines: [4], disabledLines: [] });
    assert.deepStrictEqual(getDeclaredFeatures(document('/other/Cargo.toml'), catalog, [], false), []);
  });

  test('getCheckedFeatures shows known features of the crate the file belongs to', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'checked-'));
    try {
      const write = (file, text) => {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), text);
        return vscode.workspace.openTextDocument(path.join(root, file));
      };
      const source = '\n#[cfg(any(feature = "tls", feature = "json", feature = "typo"))]\nmod x;\n';
      write('Cargo.toml', '');
      write('fuzz/Cargo.toml', '');
      const catalog = new FeatureCatalog([
        {
          name: 'app',
          manifestPath: path.join(root, 'Cargo.toml'),
          features: { default: ['json'], json: [], tls: [] },
        },
      ]);
      const check = (document) =>
        getCheckedFeatures(document, catalog, [], false).map(({ feature, state, range }) => [
          feature,
          state && state.through,
          range.start.line,
        ]);
      assert.deepStrictEqual(check(await write('src/lib.rs', source)), [
        ['tls', undefined, 1],
        ['json', 'default', 1],
      ]);
      // A crate that is not part of the project must not get the outer crate's features.
      assert.deepStrictEqual(check(await write('fuzz/src/main.rs', source)), []);
    } finally {
      fs.rmSync(root, { recursive: true });
    }
  });
});
