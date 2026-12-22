const vscode = require('vscode');
const {
  PICK_FEATURES_COMMAND,
  SELECT_TARGET_COMMAND,
  STATUS_BAR_SETTING,
  getSelection,
  getTarget,
  isShown,
} = require('../config');

/**
 * The status bar item, which shows how many features are chosen and opens the feature picker.
 */
class FeatureStatusBar {
  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    this.item.command = PICK_FEATURES_COMMAND;
    this.item.text = '$(loading~spin) Loading features';
    this.updateVisibility();
  }

  /**
   * @param {import('../cargo/projects').ProjectStore} store
   */
  render(store) {
    const { text, tooltip } = describeStatus(store);
    this.item.text = text;
    this.item.tooltip = tooltip;
    this.updateVisibility();
  }

  updateVisibility() {
    if (isShown(STATUS_BAR_SETTING)) {
      this.item.show();
    } else {
      this.item.hide();
    }
  }

  dispose() {
    this.item.dispose();
  }
}

/**
 * @param {import('../cargo/projects').ProjectStore} store
 * @returns {{ text: string, tooltip: string | vscode.MarkdownString }}
 */
function describeStatus({ catalog, error }) {
  if (error) {
    return {
      text: '$(warning) Rust Features',
      tooltip: `Could not read the project features\n${error.message}`,
    };
  }
  const selection = getSelection();
  if (selection !== 'all' && catalog.list().length === 0) {
    return { text: 'No features found', tooltip: 'No features available to activate.' };
  }
  const target = getTarget();
  // Only a target the user chose is shown, since it explains why other code is greyed out.
  const parts = [describeCount(selection), target].filter(Boolean);
  return { text: `$(gear) ${parts.join(' · ')}`, tooltip: createTooltip(selection, target) };
}

/**
 * @param {import('../features/catalog').Selection} selection
 */
function describeCount(selection) {
  if (selection === 'all') {
    return 'All Features Active';
  }
  if (selection.length === 0) {
    return 'Toggle Feature';
  }
  return selection.length === 1 ? '1 feature' : `${selection.length} features`;
}

/**
 * @param {import('../features/catalog').Selection} selection
 * @param {string | undefined} target
 */
function createTooltip(selection, target) {
  const tooltip = new vscode.MarkdownString();
  tooltip.isTrusted = { enabledCommands: [SELECT_TARGET_COMMAND] };
  // Names come from the project's settings, so they are added as text and never read as Markdown.
  if (selection === 'all') {
    tooltip.appendMarkdown('All features are enabled');
  } else if (selection.length === 0) {
    tooltip.appendMarkdown('No features chosen');
  } else {
    tooltip.appendMarkdown('Enabled features');
    selection.forEach((id) => tooltip.appendMarkdown('\n- ').appendText(id));
  }
  tooltip.appendMarkdown('\n\nBuild target: ').appendText(target || 'default');
  tooltip.appendMarkdown(`\n\n[Change build target](command:${SELECT_TARGET_COMMAND})`);
  return tooltip;
}

module.exports = { FeatureStatusBar };
