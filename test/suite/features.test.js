const assert = require('assert');
const { FeatureCatalog, describeState } = require('../../src/features');

const crate = (name, features) => ({ name, manifestPath: `/project/${name}/Cargo.toml`, features });

suite('FeatureCatalog', () => {
  const a = crate('crate-a', { default: ['json'], full: ['default'], json: [], tls: [] });
  const b = crate('crate-b', { tls: [] });
  const single = new FeatureCatalog([a]);
  const workspace = new FeatureCatalog([a, b]);

  test('names features the way cargo expects', () => {
    assert.strictEqual(single.idFor(a, 'tls'), 'tls');
    assert.strictEqual(workspace.idFor(a, 'tls'), 'crate-a/tls');
  });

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

  test('disabling leaves other entries alone', () => {
    const selection = ['serde/derive', 'crate-a/json', 'crate-a/tls'];
    assert.deepStrictEqual(workspace.disable(selection, a, 'tls'), ['serde/derive', 'crate-a/json']);
  });

  test('disabling one feature while all are enabled keeps the rest', () => {
    assert.deepStrictEqual(workspace.disable('all', a, 'tls'), [
      'crate-a/default',
      'crate-a/full',
      'crate-a/json',
      'crate-b/tls',
    ]);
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
      'json tls',
      'gone',
      'crate-b/json',
      'crate-a.tls',
    ];
    assert.deepStrictEqual(workspace.findUnknown(selection), ['gone', 'crate-b/json', 'crate-a.tls']);
    assert.deepStrictEqual(workspace.findUnknown('all'), []);
  });

  test('findPackage matches a manifest path', () => {
    assert.strictEqual(workspace.findPackage('/project/crate-b/Cargo.toml'), b);
    assert.strictEqual(workspace.findPackage('/project/Cargo.toml'), undefined);
  });
});
