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

  test('getSelection returns "all" or the configured features', () => {
    settings.get.withArgs(FEATURES_SETTING).returns('all');
    assert.strictEqual(getSelection(), 'all');
    settings.get.withArgs(FEATURES_SETTING).returns(['tls', 'json']);
    assert.deepStrictEqual(getSelection(), ['tls', 'json']);
  });

  test('getSelection returns an empty list when nothing usable is configured', () => {
    settings.get.withArgs(FEATURES_SETTING).returns(undefined);
    assert.deepStrictEqual(getSelection(), []);
    settings.get.withArgs(FEATURES_SETTING).returns(null);
    assert.deepStrictEqual(getSelection(), []);
  });

  test('getNoDefaultFeatures is on only when set to true', () => {
    assert.strictEqual(getNoDefaultFeatures(), false);
    settings.get.withArgs(NO_DEFAULT_FEATURES_SETTING).returns(true);
    assert.strictEqual(getNoDefaultFeatures(), true);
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

  test('toggleShown saves to the user settings unless the workspace has its own value', async () => {
    const { Global, Workspace } = vscode.ConfigurationTarget;
    await toggleShown(STATUS_BAR_SETTING);
    sinon.assert.calledWithExactly(settings.update.lastCall, STATUS_BAR_SETTING, false, Global);

    settings.get.withArgs(STATUS_BAR_SETTING).returns(false);
    settings.inspect.withArgs(STATUS_BAR_SETTING).returns({ workspaceValue: false });
    await toggleShown(STATUS_BAR_SETTING);
    sinon.assert.calledWithExactly(settings.update.lastCall, STATUS_BAR_SETTING, true, Workspace);
  });

  test('setTarget removes the setting unless a user setting would take over', async () => {
    const { Workspace } = vscode.ConfigurationTarget;
    const saved = async (target) => {
      await setTarget(target);
      sinon.assert.calledWithExactly(
        settings.update.lastCall,
        TARGET_SETTING,
        sinon.match.any,
        Workspace
      );
      return settings.update.lastCall.args[1];
    };
    assert.strictEqual(await saved('wasm32-wasip2'), 'wasm32-wasip2');
    assert.strictEqual(await saved(undefined), undefined);
    settings.inspect.withArgs(TARGET_SETTING).returns({ globalValue: 'wasm32-wasip2' });
    assert.strictEqual(await saved(undefined), null);
  });

  test('setNoDefaultFeatures saves to the workspace', async () => {
    await setNoDefaultFeatures(true);
    sinon.assert.calledOnceWithExactly(
      settings.update,
      NO_DEFAULT_FEATURES_SETTING,
      true,
      vscode.ConfigurationTarget.Workspace
    );
  });

  test('setSelection saves to the workspace and reports failures', async () => {
    await setSelection(['tls']);
    sinon.assert.calledOnceWithExactly(
      settings.update,
      FEATURES_SETTING,
      ['tls'],
      vscode.ConfigurationTarget.Workspace
    );
    settings.update.rejects(new Error('read-only'));
    await assert.rejects(setSelection('all'), /read-only/);
  });
});
