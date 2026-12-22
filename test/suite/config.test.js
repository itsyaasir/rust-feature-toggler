const assert = require('assert');
const sinon = require('sinon');
const vscode = require('vscode');
const { FEATURES_SETTING, getSelection, setSelection } = require('../../src/config');

suite('Config', () => {
  let settings;

  setup(() => {
    settings = { get: sinon.stub(), update: sinon.stub().resolves() };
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
