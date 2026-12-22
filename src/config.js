const vscode = require('vscode');

const FEATURES_SETTING = 'rust-analyzer.cargo.features';
const NO_DEFAULT_FEATURES_SETTING = 'rust-analyzer.cargo.noDefaultFeatures';
const TARGET_SETTING = 'rust-analyzer.cargo.target';
const STATUS_BAR_SETTING = 'rustFeatureToggle.statusBar';
const RUST_CODE_LENS_SETTING = 'rustFeatureToggle.rustCodeLens';

/**
 * @returns {import('./features').Selection}
 */
function getSelection() {
  const value = vscode.workspace.getConfiguration().get(FEATURES_SETTING);
  if (value === 'all') {
    return 'all';
  }
  return Array.isArray(value) ? value : [];
}

/**
 * @returns {boolean}
 */
function getNoDefaultFeatures() {
  return vscode.workspace.getConfiguration().get(NO_DEFAULT_FEATURES_SETTING) === true;
}

/**
 * @returns {string | undefined} Nothing if cargo decides
 */
function getTarget() {
  return vscode.workspace.getConfiguration().get(TARGET_SETTING) || undefined;
}

/**
 * @param {string} setting - One of this extension's own display settings, which are on by default
 * @returns {boolean}
 */
function isShown(setting) {
  return vscode.workspace.getConfiguration().get(setting) !== false;
}

/**
 * Flips a display setting. It is a personal preference, so it is saved to the user settings unless
 * the workspace already has its own value, which would win.
 *
 * @param {string} setting
 */
async function toggleShown(setting) {
  const settings = vscode.workspace.getConfiguration();
  const { workspaceValue } = settings.inspect(setting) || {};
  const target =
    workspaceValue === undefined
      ? vscode.ConfigurationTarget.Global
      : vscode.ConfigurationTarget.Workspace;
  await settings.update(setting, !isShown(setting), target);
}

/**
 * Saves the selection. rust-analyzer watches this setting and reloads the project by itself.
 *
 * @param {import('./features').Selection} selection
 */
async function setSelection(selection) {
  await vscode.workspace
    .getConfiguration()
    .update(FEATURES_SETTING, selection, vscode.ConfigurationTarget.Workspace);
}

/**
 * @param {boolean} value
 */
async function setNoDefaultFeatures(value) {
  await vscode.workspace
    .getConfiguration()
    .update(NO_DEFAULT_FEATURES_SETTING, value, vscode.ConfigurationTarget.Workspace);
}

/**
 * Saves the build target. rust-analyzer uses it for its analysis and its checks.
 *
 * @param {string | undefined} target - Nothing to let cargo decide
 */
async function setTarget(target) {
  const settings = vscode.workspace.getConfiguration();
  const { globalValue } = settings.inspect(TARGET_SETTING) || {};
  // Removing the workspace value would bring back a target from the user settings.
  const none = globalValue ? null : undefined;
  await settings.update(TARGET_SETTING, target || none, vscode.ConfigurationTarget.Workspace);
}

module.exports = {
  FEATURES_SETTING,
  NO_DEFAULT_FEATURES_SETTING,
  RUST_CODE_LENS_SETTING,
  STATUS_BAR_SETTING,
  TARGET_SETTING,
  getNoDefaultFeatures,
  getSelection,
  getTarget,
  isShown,
  setNoDefaultFeatures,
  setSelection,
  setTarget,
  toggleShown,
};
