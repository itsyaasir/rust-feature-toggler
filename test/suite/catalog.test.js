const assert = require('assert');
const { FeatureCatalog, describeState, getAction } = require('../../src/features/catalog');
const { crate } = require('./helpers');

suite('FeatureCatalog', () => {
  const a = crate('crate-a', { default: ['json'], full: ['default'], json: [], tls: [] });
  const b = crate('crate-b', { tls: [] });
  const workspace = new FeatureCatalog([a, b]);

  test('keeps features with the same name in different packages apart', () => {
    const ids = workspace.list().map((entry) => entry.id);
    assert.ok(ids.includes('crate-a/tls') && ids.includes('crate-b/tls'));

    const selection = workspace.enable([], a, 'tls');
    assert.deepStrictEqual(selection, ['crate-a/tls']);
    assert.strictEqual(workspace.isSelected(selection, a, 'tls'), true);
    assert.strictEqual(workspace.isSelected(selection, b, 'tls'), false);
  });

  test('treats a plain name as enabled in every package that has it', () => {
    assert.strictEqual(workspace.isSelected(['tls'], a, 'tls'), true);
    assert.strictEqual(workspace.isSelected(['tls'], b, 'tls'), true);
    assert.deepStrictEqual(workspace.enable(['tls'], b, 'tls'), ['tls']);
  });

  test('disabling in one package keeps a plain name enabled in the others', () => {
    assert.deepStrictEqual(workspace.disable(['tls'], a, 'tls'), ['crate-b/tls']);
    assert.deepStrictEqual(workspace.disable(['tls', 'crate-b/tls'], a, 'tls'), ['crate-b/tls']);
  });

  test('disabling one feature while all are enabled drops features that need it', () => {
    assert.deepStrictEqual(workspace.disable('all', a, 'json'), ['crate-a/tls', 'crate-b/tls']);
  });

  test('getEnabled explains why each feature is on', () => {
    const describe = (selection, noDefaultFeatures) => {
      const result = {};
      workspace.getEnabled(selection, a, noDefaultFeatures).forEach((state, feature) => {
        result[feature] = describeState(state);
      });
      return result;
    };

    assert.deepStrictEqual(describe([], false), {
      default: 'Enabled by default',
      json: 'Enabled through default',
    });
    assert.deepStrictEqual(describe([], true), {});
    assert.deepStrictEqual(describe(['crate-a/full'], true), {
      full: 'Enabled',
      default: 'Enabled through full',
      json: 'Enabled through default',
    });
    assert.deepStrictEqual(describe(['crate-a/json', 'crate-b/tls'], true), { json: 'Enabled' });
    assert.strictEqual(describe('all', true).tls, 'Enabled');
    assert.strictEqual(describeState(undefined), 'Disabled');
  });

  test('does not offer to disable what default keeps on while all are enabled', () => {
    const actions = (noDefaultFeatures) => {
      const enabled = workspace.getEnabled('all', a, noDefaultFeatures);
      return Object.keys(a.features).filter((name) => getAction(enabled.get(name)) === 'disable');
    };
    assert.deepStrictEqual(actions(false), ['full', 'tls']);
    assert.deepStrictEqual(actions(true), ['default', 'full', 'json', 'tls']);
  });

  test('disabling works when two packages have the same name', () => {
    const copy = crate('crate-a', a.features, { workspace: '/copy' });
    const copies = new FeatureCatalog([a, copy, b]);
    assert.deepStrictEqual(copies.disable(['tls'], a, 'tls'), ['crate-b/tls']);
    assert.deepStrictEqual(copies.disable('all', copy, 'json'), ['crate-a/tls', 'crate-b/tls']);
  });

  test('an entry for an optional dependency also turns on its feature', () => {
    const dependencies = [
      { name: 'serde', optional: true },
      { name: 'log', optional: false },
    ];
    const pkg = crate('deps', { serde: ['dep:serde'], log: [], x: ['serde'] }, { dependencies });
    const describe = (entry) =>
      [...new FeatureCatalog([pkg]).getEnabled([entry], pkg, false)].map(([name, state]) => [
        name,
        describeState(state),
      ]);
    assert.deepStrictEqual(describe('serde/derive'), [['serde', 'Enabled through serde/derive']]);
    assert.deepStrictEqual(describe('serde?/derive'), []);
    assert.deepStrictEqual(describe('log/std'), []);
  });

  test('findRejecting finds workspaces that do not have an entry', () => {
    const other = crate('other', { json: [] }, { workspace: '/other' });
    const using = crate(
      'using',
      { tls: [] },
      { workspace: '/using', dependencies: [{ name: 'crate-b', optional: false }] }
    );
    const all = new FeatureCatalog([a, b, other, using]);
    assert.deepStrictEqual(all.findRejecting(['crate-b/tls']), ['/other']);
    assert.deepStrictEqual(all.findRejecting(['json']), ['/using']);
    assert.deepStrictEqual(all.findRejecting([]), []);
    assert.deepStrictEqual(all.findRejecting('all'), []);
    assert.deepStrictEqual(workspace.findRejecting(['gone']), []);
  });

  test('getEnabled follows optional dependencies like cargo does', () => {
    const pkg = crate('deps', { o: ['dep:o'], strong: ['o/y'], weak: ['o?/y'], direct: ['dep:o'] });
    const enabled = (feature) => [
      ...new FeatureCatalog([pkg]).getEnabled([feature], pkg, false).keys(),
    ];
    assert.deepStrictEqual(enabled('strong'), ['strong', 'o']);
    assert.deepStrictEqual(enabled('weak'), ['weak']);
    assert.deepStrictEqual(enabled('direct'), ['direct']);
  });

  test('findUnknown only reports entries cargo would reject', () => {
    const selection = [
      'tls',
      'crate-b/tls',
      'serde/derive',
      'gone',
      'crate-b/json',
      'crate-a.tls',
      // Written by version 0.8.0.
      'crates/crate-a.tls',
      'crates/elsewhere.tls',
    ];
    assert.deepStrictEqual(workspace.findUnknown(selection), [
      'gone',
      'crate-b/json',
      'crate-a.tls',
      'crates/crate-a.tls',
    ]);
    assert.deepStrictEqual(workspace.findUnknown('all'), []);
  });
});
