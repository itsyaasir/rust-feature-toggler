const vscode = require('vscode');

// The names here must match package.json. This file requires no other module of the extension, so
// any of them can use it.
const PICK_FEATURES_COMMAND = 'rust-feature.toggleFeature';
const SELECT_TARGET_COMMAND = 'rust-feature-toggler.selectTarget';
const TOGGLE_FEATURE_COMMAND = 'rust-feature-toggler.gutterToggler';
const ENABLE_ON_LINE_COMMAND = 'rust-feature-toggler.enableOnLine';
const DISABLE_ON_LINE_COMMAND = 'rust-feature-toggler.disableOnLine';
const TOGGLE_STATUS_BAR_COMMAND = 'rust-feature-toggler.toggleStatusBar';
const TOGGLE_RUST_CODE_LENS_COMMAND = 'rust-feature-toggler.toggleRustCodeLens';

const FEATURES_SETTING = 'rust-analyzer.cargo.features';
const NO_DEFAULT_FEATURES_SETTING = 'rust-analyzer.cargo.noDefaultFeatures';
const TARGET_SETTING = 'rust-analyzer.cargo.target';
const STATUS_BAR_SETTING = 'rustFeatureToggle.statusBar';
const RUST_CODE_LENS_SETTING = 'rustFeatureToggle.rustCodeLens';
// Everything that affects what this extension shows.
const WATCHED_SETTINGS = [
  FEATURES_SETTING,
  NO_DEFAULT_FEATURES_SETTING,
  TARGET_SETTING,
  STATUS_BAR_SETTING,
  RUST_CODE_LENS_SETTING,
];

/**
 * @returns {import('./features/catalog').Selection} With one feature per entry. Cargo also accepts
 *   several in one, separated by spaces or commas.
 */
function getSelection() {
  const value = vscode.workspace.getConfiguration().get(FEATURES_SETTING);
  if (value === 'all') {
    return 'all';
  }
  return Array.isArray(value) ? value.join(' ').split(/[\s,]+/).filter(Boolean) : [];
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
 * @param {import('./features/catalog').Selection} selection
 */
async function setSelection(selection) {
  await saveToWorkspace(FEATURES_SETTING, selection);
}

/**
 * @param {boolean} value
 */
async function setNoDefaultFeatures(value) {
  await saveToWorkspace(NO_DEFAULT_FEATURES_SETTING, value);
}

/**
 * Saves the build target. rust-analyzer uses it for its analysis and its checks.
 *
 * @param {string | undefined} target - Nothing to let cargo decide
 */
async function setTarget(target) {
  const { globalValue } = vscode.workspace.getConfiguration().inspect(TARGET_SETTING) || {};
  // Removing the workspace value would bring back a target from the user settings.
  const none = globalValue ? null : undefined;
  await saveToWorkspace(TARGET_SETTING, target || none);
}

/**
 * @param {string} setting
 * @param {unknown} value - `undefined` removes the setting
 */
async function saveToWorkspace(setting, value) {
  await vscode.workspace
    .getConfiguration()
    .update(setting, value, vscode.ConfigurationTarget.Workspace);
}

module.exports = {
  DISABLE_ON_LINE_COMMAND,
  ENABLE_ON_LINE_COMMAND,
  PICK_FEATURES_COMMAND,
  SELECT_TARGET_COMMAND,
  TOGGLE_FEATURE_COMMAND,
  TOGGLE_RUST_CODE_LENS_COMMAND,
  TOGGLE_STATUS_BAR_COMMAND,
  FEATURES_SETTING,
  NO_DEFAULT_FEATURES_SETTING,
  RUST_CODE_LENS_SETTING,
  STATUS_BAR_SETTING,
  TARGET_SETTING,
  WATCHED_SETTINGS,
  getNoDefaultFeatures,
  getSelection,
  getTarget,
  isShown,
  setNoDefaultFeatures,
  setSelection,
  setTarget,
  toggleShown,
};
