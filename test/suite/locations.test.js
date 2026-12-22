const assert = require('assert');
const sinon = require('sinon');
const vscode = require('vscode');
const { FEATURES_SETTING } = require('../../src/config');
const { FeatureCatalog } = require('../../src/features/catalog');
const {
  findCheckedFeatures,
  findDeclaredFeatures,
  findFeatureChecks,
  findFeatureLines,
} = require('../../src/features/locations');
const { getMenuLines } = require('../../src/ui/editor');
const { crate, createTempProject } = require('./helpers');

suite('Feature locations', () => {
  teardown(() => {
    sinon.restore();
  });

  const useFeatures = (features) => {
    const get = sinon.stub();
    get.withArgs(FEATURES_SETTING).returns(features);
    sinon.stub(vscode.workspace, 'getConfiguration').returns({ get });
  };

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
    assert.deepStrictEqual(
      findFeatureLines(text).map(({ name }) => name),
      ['default', 'tls', 'quoted']
    );
    // The dependency of the same name on line 1 must not be picked up instead.
    assert.deepStrictEqual(findFeatureLines(text)[1], { name: 'tls', line: 7, start: 0, end: 3 });
  });

  test('findDeclaredFeatures only returns features cargo knows for that manifest', () => {
    const catalog = new FeatureCatalog([crate('a', { default: ['tls'], tls: [], json: [] })]);
    const document = (file) => ({
      uri: vscode.Uri.file(file),
      getText: () => '[features]\ntls = []\nunsaved = []\njson = []\n',
    });

    useFeatures(['json']);
    const declared = findDeclaredFeatures(document('/project/crates/a/Cargo.toml'), catalog);
    assert.deepStrictEqual(
      declared.map(({ feature, range, state }) => [feature, range.start.line, state]),
      [
        ['tls', 1, { selected: false, through: 'default' }],
        ['json', 3, { selected: true }],
      ]
    );
    // tls is on through default, so the line number menu cannot offer anything for it.
    assert.deepStrictEqual(getMenuLines(declared), { enabledLines: [4], disabledLines: [] });
    assert.deepStrictEqual(findDeclaredFeatures(document('/other/Cargo.toml'), catalog), []);
  });

  test('findCheckedFeatures shows known features of the crate the file belongs to', async () => {
    const { write, remove } = createTempProject();
    try {
      const source = '\n#[cfg(any(feature = "tls", feature = "json", feature = "typo"))]\nmod x;\n';
      const manifestPath = write('Cargo.toml', '');
      write('fuzz/Cargo.toml', '');
      const features = { default: ['json'], json: [], tls: [] };
      const catalog = new FeatureCatalog([{ ...crate('app', features), manifestPath }]);
      useFeatures([]);
      const check = async (file) => {
        const document = await vscode.workspace.openTextDocument(write(file, source));
        return findCheckedFeatures(document, catalog).map(({ feature, state, range }) => [
          feature,
          state && state.through,
          range.start.line,
        ]);
      };
      assert.deepStrictEqual(await check('src/lib.rs'), [
        ['tls', undefined, 1],
        ['json', 'default', 1],
      ]);
      // A crate that is not part of the project must not get the outer crate's features.
      assert.deepStrictEqual(await check('fuzz/src/main.rs'), []);
    } finally {
      remove();
    }
  });

  suite('findFeatureChecks', () => {
    const names = (source) => findFeatureChecks(source).map(({ name }) => name);

    test('finds every kind of check', () => {
      assert.deepStrictEqual(names('#[cfg(feature = "a")]\nfn f() {}'), ['a']);
      assert.deepStrictEqual(names('#![cfg(feature="a")]'), ['a']);
      assert.deepStrictEqual(names('# [ cfg ( feature = "a" ) ]'), ['a']);
      assert.deepStrictEqual(names('if cfg!(feature = "a") || cfg![feature = "b"] {}'), ['a', 'b']);
      assert.deepStrictEqual(names('cfg_if! { if #[cfg(feature = "a")] {} }'), ['a']);
    });

    test('finds features in combined conditions and reports where the attribute starts', () => {
      const source =
        'mod x;\n#[cfg(any(\n  feature = "a",\n  all(unix, not(feature = "b")),\n  not(feature = "a"),\n))]';
      assert.deepStrictEqual(findFeatureChecks(source), [
        { name: 'a', offset: 7 },
        { name: 'b', offset: 7 },
      ]);
    });

    test('reads only the condition of cfg_attr', () => {
      assert.deepStrictEqual(names('#[cfg_attr(feature = "a", doc = "feature")]'), ['a']);
      const nested = '#[cfg_attr(any(unix, feature = "a"), x(feature = "b"))]';
      assert.deepStrictEqual(names(nested), ['a']);
      assert.deepStrictEqual(names('#[cfg_attr(docsrs, doc(cfg(feature = "a")))]'), []);
    });

    test('ignores comments, strings and code that is not a check', () => {
      const ignored = [
        '// #[cfg(feature = "x")]',
        '/// #[cfg(feature = "x")]',
        '/* outer /* inner */ #[cfg(feature = "x")] */',
        'let s = "#[cfg(feature = \\"x\\")]";',
        'let s = r##"#[cfg(feature = "x")] "# "##;',
        'let feature = "x"; call(feature = "x");',
        '#[doc(cfg(feature = "x"))]',
        '#[cfg(target_feature = "x")]',
        '#[cfg(feature = $name)]',
      ];
      assert.deepStrictEqual(names(ignored.join('\n')), []);
      assert.deepStrictEqual(names(`${ignored.join('\n')}\n#[cfg(feature = "a")]`), ['a']);
    });

    test('is not confused by quotes in characters and lifetimes', () => {
      const source = `fn f<'a>(x: &'a str) { let c = ['"', '\\'', '\\\\', '\\u{22}', b'"']; }`;
      assert.deepStrictEqual(names(`${source}\n#[cfg(feature = "a")]`), ['a']);
    });

    test('copes with unfinished code and large files', () => {
      ['#[cfg(', '#[cfg(feature =', '#[cfg(feature = "a', '#', 'cfg!', '/* cfg', "cfg '"].forEach(
        (source) => assert.deepStrictEqual(names(source), [])
      );
      // A pattern that backtracks would make this time out.
      const longString = `const X: &str = "${'x'.repeat(2e6)}";\n`;
      const large = longString + '#[cfg(feature = "a")] fn f() {}\n'.repeat(2e4);
      assert.strictEqual(names(large).length, 2e4);
    });
  });
});
