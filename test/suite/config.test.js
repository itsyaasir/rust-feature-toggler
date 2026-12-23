const assert = require('assert');
const sinon = require('sinon');
const vscode = require('vscode');
const {
  FEATURES_SETTING,
  NO_DEFAULT_FEATURES_SETTING,
  RUST_CODE_LENS_SETTING,
  STATUS_BAR_SETTING,
  TARGET_SETTING,
  getNoDefaultFeatures,
  getSelection,
  isShown,
  setNoDefaultFeatures,
  setSelection,
  setTarget,
  toggleShown,
} = require('../../src/config');

suite('Config', () => {
  let settings;

  setup(() => {
    settings = { get: sinon.stub(), inspect: sinon.stub(), update: sinon.stub().resolves() };
    sinon.stub(vscode.workspace, 'getConfiguration').returns(settings);
  });

  teardown(() => {
    sinon.restore();
  });

  test('reads the chosen features and copes with missing settings', () => {
    assert.deepStrictEqual(getSelection(), []);
    assert.strictEqual(getNoDefaultFeatures(), false);
    settings.get.withArgs(FEATURES_SETTING).returns(['tls', 'json']);
    settings.get.withArgs(NO_DEFAULT_FEATURES_SETTING).returns(true);
    assert.deepStrictEqual(getSelection(), ['tls', 'json']);
    assert.strictEqual(getNoDefaultFeatures(), true);
    settings.get.withArgs(FEATURES_SETTING).returns(['json  tls', 'xml,yaml', '']);
    assert.deepStrictEqual(getSelection(), ['json', 'tls', 'xml', 'yaml']);
    settings.get.withArgs(FEATURES_SETTING).returns('all');
    assert.strictEqual(getSelection(), 'all');
  });

  test('display settings are declared, on by default and can be turned off', () => {
    const declared = require('../../package.json').contributes.configuration.properties;
    [STATUS_BAR_SETTING, RUST_CODE_LENS_SETTING].forEach((setting) => {
      assert.strictEqual(declared[setting].default, true);
      assert.strictEqual(isShown(setting), true);
      settings.get.withArgs(setting).returns(false);
      assert.strictEqual(isShown(setting), false);
    });
  });

  test('toggleShown saves to the user settings unless the workspace has a value', async () => {
    const { Global, Workspace } = vscode.ConfigurationTarget;
    await toggleShown(STATUS_BAR_SETTING);
    sinon.assert.calledWithExactly(settings.update.lastCall, STATUS_BAR_SETTING, false, Global);

    settings.get.withArgs(STATUS_BAR_SETTING).returns(false);
    settings.inspect.withArgs(STATUS_BAR_SETTING).returns({ workspaceValue: false });
    await toggleShown(STATUS_BAR_SETTING);
    sinon.assert.calledWithExactly(settings.update.lastCall, STATUS_BAR_SETTING, true, Workspace);
  });

  test('saves to the workspace and reports failures', async () => {
    const { Workspace } = vscode.ConfigurationTarget;
    const lastSaved = () => settings.update.lastCall.args;
    await setSelection(['tls']);
    assert.deepStrictEqual(lastSaved(), [FEATURES_SETTING, ['tls'], Workspace]);
    await setNoDefaultFeatures(true);
    assert.deepStrictEqual(lastSaved(), [NO_DEFAULT_FEATURES_SETTING, true, Workspace]);
    await setTarget('wasm32-wasip2');
    assert.deepStrictEqual(lastSaved(), [TARGET_SETTING, 'wasm32-wasip2', Workspace]);

    settings.update.rejects(new Error('read-only'));
    await assert.rejects(setSelection('all'), /read-only/);
  });

  test('the default target removes the setting unless a user setting would take over', async () => {
    await setTarget(undefined);
    assert.strictEqual(settings.update.lastCall.args[1], undefined);
    settings.inspect.withArgs(TARGET_SETTING).returns({ globalValue: 'wasm32-wasip2' });
    await setTarget(undefined);
    assert.strictEqual(settings.update.lastCall.args[1], null);
  });
});
