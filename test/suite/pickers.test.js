const assert = require('assert');
const vscode = require('vscode');
const { FeatureCatalog } = require('../../src/features/catalog');
const {
  applyChoice,
  buildItems,
  buildTargetItems,
  describeChoice,
  syncAllItem,
  toChoice,
} = require('../../src/ui/pickers');
const { crate } = require('./helpers');

const isSeparator = (item) => item.kind === vscode.QuickPickItemKind.Separator;

suite('Feature picker', () => {
  const a = crate('crate-a', { default: ['json'], json: [], tls: [] });
  const b = crate('crate-b', { tls: [] });
  const single = new FeatureCatalog([a]);
  const workspace = new FeatureCatalog([a, b, crate('empty', {})]);

  const open = (selection, noDefaultFeatures = false) => {
    const items = buildItems(workspace, selection, noDefaultFeatures).filter(
      (item) => !isSeparator(item)
    );
    const find = (id) =>
      items.find((item) => item[id] || (item.entry && item.entry.id === id));
    const ticked = items.filter((item) => item.picked);
    // Changes the ticks the way a user would and returns the resulting setting.
    const change = (add, remove) => {
      const next = ticked.filter((item) => !remove.map(find).includes(item)).concat(add.map(find));
      const choice = toChoice(items, syncAllItem(items, ticked, next));
      return { choice, result: choice && applyChoice(workspace, selection, choice) };
    };
    return { items, find, ticked, change };
  };

  test('groups features by crate and explains what is already on', () => {
    const items = buildItems(workspace, ['crate-b/tls'], false).map((item) =>
      isSeparator(item) ? `-- ${item.label}` : [item.label, item.description, item.picked]
    );
    assert.deepStrictEqual(items, [
      ['All features', 'Includes features added later', false],
      ['Default features', 'Turned on by cargo unless you untick this', true],
      '-- crate-a',
      ['json', 'crate-a · Enabled through default', false],
      ['tls', 'crate-a', false],
      '-- crate-b',
      ['tls', 'crate-b', true],
    ]);
  });

  test('leaves out crate names for a single crate', () => {
    const items = buildItems(single, ['tls'], false).filter((item) => !isSeparator(item));
    assert.deepStrictEqual(
      items.slice(2).map((item) => [item.label, item.description]),
      [
        ['json', 'Enabled through default'],
        ['tls', ''],
      ]
    );
  });

  test('offers default only when cargo does not enable it by itself', () => {
    assert.strictEqual(open([], false).find('crate-a/default'), undefined);
    assert.ok(open([], true).find('crate-a/default'));
    const withoutDefaults = buildItems(new FeatureCatalog([b]), [], false);
    assert.ok(!withoutDefaults.some((item) => item.defaults));
  });

  test('applies several changes at once and keeps other entries', () => {
    const { change } = open(['serde/derive', 'crate-b/tls']);
    assert.deepStrictEqual(change(['crate-a/tls', 'crate-a/json'], ['crate-b/tls']).result, [
      'serde/derive',
      'crate-a/tls',
      'crate-a/json',
    ]);
  });

  test('does nothing when nothing changed', () => {
    assert.strictEqual(open(['tls']).change([], []).choice, undefined);
    assert.strictEqual(open('all').change([], []).choice, undefined);
  });

  test('ticking "All features" ticks everything and saves "all"', () => {
    const { items, find, ticked } = open([]);
    assert.deepStrictEqual(syncAllItem(items, ticked, [...ticked, find('all')]), items);
    assert.strictEqual(open([]).change(['all'], []).result, 'all');
  });

  test('unticking one feature while all are ticked keeps the rest', () => {
    assert.deepStrictEqual(open('all').change([], ['crate-a/tls']).result, [
      'crate-a/json',
      'crate-b/tls',
    ]);
  });

  test('ticking every feature by hand does not switch to "all"', () => {
    const { result } = open([]).change(['crate-a/json', 'crate-a/tls', 'crate-b/tls'], []);
    assert.deepStrictEqual(result, ['crate-a/json', 'crate-a/tls', 'crate-b/tls']);
  });

  test('"Default features" is saved on its own', () => {
    const off = open(['crate-b/tls']).change([], ['defaults']);
    assert.strictEqual(off.choice.noDefaultFeatures, true);
    assert.deepStrictEqual(off.result, ['crate-b/tls']);
    assert.strictEqual(
      describeChoice(workspace, off.result, true, off.choice),
      'Default features turned off.'
    );

    const on = open([], true).change(['defaults', 'crate-a/tls'], []);
    assert.strictEqual(on.choice.noDefaultFeatures, false);
    assert.deepStrictEqual(on.result, ['crate-a/tls']);
    assert.strictEqual(open([]).change(['crate-a/tls'], []).choice.noDefaultFeatures, undefined);
  });

  test('unticking "Default features" also drops entries for them', () => {
    const { result } = open(['crate-a/default', 'crate-b/tls']).change([], ['defaults']);
    assert.deepStrictEqual(result, ['crate-b/tls']);
    assert.deepStrictEqual(open(['default']).change([], ['defaults']).result, []);
    const kept = open(['crate-a/default']).change(['crate-a/tls'], []);
    assert.deepStrictEqual(kept.result, ['crate-a/default', 'crate-a/tls']);
  });

  test('"All features" and "Default features" do not change each other', () => {
    [true, false].forEach((noDefaultFeatures) => {
      const on = open([], noDefaultFeatures).change(['all'], []);
      assert.strictEqual(on.result, 'all');
      assert.strictEqual(on.choice.noDefaultFeatures, undefined);
      const off = open('all', noDefaultFeatures).change([], ['all']);
      assert.deepStrictEqual(off.result, []);
      assert.strictEqual(off.choice.noDefaultFeatures, undefined);
    });
    const { choice, result } = open('all').change([], ['defaults']);
    assert.strictEqual(result, 'all');
    assert.strictEqual(choice.noDefaultFeatures, true);
  });

  test('describes the result, including features that stay on', () => {
    const { choice, result } = open(['crate-a/json', 'crate-b/tls']).change(
      ['crate-a/tls'],
      ['crate-a/json', 'crate-b/tls']
    );
    assert.strictEqual(
      describeChoice(workspace, result, false, choice),
      'Enabled crate-a/tls. Disabled crate-b/tls. Still on because of other features: crate-a/json.'
    );
    assert.strictEqual(
      describeChoice(workspace, 'all', false, open([]).change(['all'], []).choice),
      'All features enabled'
    );
  });
});

suite('Build target picker', () => {
  test('marks the current target, even if it is not installed', () => {
    const rows = (installed, current) =>
      buildTargetItems(installed, current)
        .filter((item) => !isSeparator(item))
        .map(({ target, description }) => [target, description]);

    assert.deepStrictEqual(rows(['a', 'b'], undefined), [
      [undefined, 'Current'],
      ['a', ''],
      ['b', ''],
    ]);
    assert.deepStrictEqual(rows(['a', 'b'], 'b'), [
      [undefined, ''],
      ['a', ''],
      ['b', 'Current'],
    ]);
    assert.deepStrictEqual(rows(['a'], 'x')[1], ['x', 'Current · Not installed']);
  });
});
