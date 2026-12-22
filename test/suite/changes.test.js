const assert = require('assert');
const sinon = require('sinon');
const vscode = require('vscode');
const { FEATURES_SETTING } = require('../../src/config');
const { FeatureCatalog } = require('../../src/features/catalog');
const { FeatureChanges } = require('../../src/features/changes');
const { pickFeatures } = require('../../src/ui/pickers');
const { crate } = require('./helpers');

suite('Saving changes', () => {
  const app = crate('app', { json: [], tls: [] });
  const other = crate('other', { json: [] }, { workspace: '/other' });
  let selection;
  let info;
  let warn;

  setup(() => {
    info = sinon.stub(vscode.window, 'showInformationMessage').resolves();
    warn = sinon.stub(vscode.window, 'showWarningMessage').resolves();
    sinon.stub(vscode.workspace, 'getConfiguration').returns({
      get: (setting) => (setting === FEATURES_SETTING ? selection : undefined),
      inspect: () => undefined,
      update: async (_setting, value) => {
        selection = value;
      },
    });
  });

  teardown(() => {
    sinon.restore();
  });

  const open = (packages, error) => {
    const store = { catalog: new FeatureCatalog(packages), error, queue: Promise.resolve() };
    return { store, changes: new FeatureChanges(store, assert.fail) };
  };

  test('drops entries that no longer exist, but not while a project cannot be read', async () => {
    selection = ['gone'];
    await open([app], new Error('broken')).changes.setFeature(app.manifestPath, 'tls');
    assert.deepStrictEqual(selection, ['gone', 'tls']);
    await open([app]).changes.setFeature(app.manifestPath, 'json');
    assert.deepStrictEqual(selection, ['tls', 'json']);
    sinon.assert.calledOnceWithExactly(info, 'Removed features that no longer exist: gone');
  });

  test('asks once before a choice makes cargo fail in another project', async () => {
    const { changes } = open([app, other]);
    selection = [];
    await changes.setFeature(app.manifestPath, 'tls');
    assert.deepStrictEqual(selection, []);
    assert.ok(warn.lastCall.args[0].endsWith('fail in other'));

    warn.resolves('Save Anyway');
    await changes.setFeature(app.manifestPath, 'tls');
    await changes.setFeature(app.manifestPath, 'json');
    assert.deepStrictEqual(selection, ['app/tls', 'app/json']);
    sinon.assert.calledTwice(warn);
  });

  test('offers to remove entries when the last feature is gone', async () => {
    const { store, changes } = open([crate('app', {})]);
    selection = ['tls', 'serde/derive'];
    await pickFeatures(store, changes, assert.fail);
    assert.deepStrictEqual(selection, ['tls', 'serde/derive']);
    info.resolves('Remove');
    await pickFeatures(store, changes, assert.fail);
    assert.deepStrictEqual(selection, ['serde/derive']);
    await pickFeatures(store, changes, assert.fail);
    sinon.assert.calledWithExactly(info.lastCall, 'No features found');
  });
});
