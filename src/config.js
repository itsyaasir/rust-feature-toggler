const vscode = require('vscode');

const FEATURES_SETTING = 'rust-analyzer.cargo.features';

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
 * Saves the selection. rust-analyzer watches this setting and reloads the project by itself.
 *
 * @param {import('./features').Selection} selection
 */
async function setSelection(selection) {
  await vscode.workspace
    .getConfiguration()
    .update(FEATURES_SETTING, selection, vscode.ConfigurationTarget.Workspace);
}

module.exports = { FEATURES_SETTING, getSelection, setSelection };
