const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findFeatureChecks, findManifest } = require('../../src/rust-source');

suite('Rust source', () => {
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
    assert.deepStrictEqual(names('#[cfg_attr(feature = "a", derive(X), doc = "feature")]'), ['a']);
    assert.deepStrictEqual(names('#[cfg_attr(any(unix, feature = "a"), x(feature = "b"))]'), ['a']);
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
    const large = `const X: &str = "${'x'.repeat(2e6)}";\n${'#[cfg(feature = "a")] fn f() {}\n'.repeat(2e4)}`;
    const started = Date.now();
    assert.strictEqual(names(large).length, 2e4);
    assert.ok(Date.now() - started < 1000);
  });

  test('findManifest stops at the first Cargo.toml', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rust-source-'));
    try {
      const outer = path.join(root, 'Cargo.toml');
      const inner = path.join(root, 'fuzz', 'Cargo.toml');
      fs.mkdirSync(path.join(root, 'fuzz', 'src'), { recursive: true });
      fs.writeFileSync(outer, '');
      fs.writeFileSync(inner, '');
      assert.strictEqual(findManifest(path.join(root, 'src', 'deep', 'lib.rs')), outer);
      assert.strictEqual(findManifest(path.join(root, 'fuzz', 'src', 'main.rs')), inner);
    } finally {
      fs.rmSync(root, { recursive: true });
    }
  });
});
