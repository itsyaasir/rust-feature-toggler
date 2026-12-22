const path = require('path');
const vscode = require('vscode');
const { getSelection, setNoDefaultFeatures, setSelection } = require('../config');
const { getAction } = require('./catalog');
const { findDeclaredFeatures } = require('./locations');

const MAX_NAMES_IN_MESSAGE = 3;

/**
 * @callback SelectionChange
 * @param {import('./catalog').Selection} selection
 * @returns {import('./catalog').Selection}
 */

/**
 * Saves changes to the chosen features. Changes run one at a time, so quick clicks do not overwrite
 * each other's result.
 */
class FeatureChanges {
  /**
   * @param {import('../cargo/projects').ProjectStore} store
   * @param {(summary: string, error: Error) => void} reportError
   */
  constructor(store, reportError) {
    this.store = store;
    this.reportError = reportError;
    /** @type {Promise<boolean>} */
    this.pending = Promise.resolve(true);
  }

  /**
   * @param {SelectionChange} change
   * @param {boolean} [noDefaultFeatures] - Left as it is if missing
   * @returns {Promise<boolean>} Whether it was saved. The user has already been told if not.
   */
  apply(change, noDefaultFeatures) {
    this.pending = this.pending.then(async () => {
      try {
        if (!(await this.save(change))) {
          return false;
        }
        if (noDefaultFeatures !== undefined) {
          await setNoDefaultFeatures(noDefaultFeatures);
        }
        return true;
      } catch (error) {
        this.reportError('Could not change the feature', error);
        return false;
      }
    });
    return this.pending;
  }

  /**
   * @param {string} manifestPath
   * @param {string} feature
   * @param {boolean} [enable] - Toggles the feature if missing
   */
  setFeature(manifestPath, feature, enable) {
    return this.apply((selection) => {
      const { catalog } = this.store;
      const pkg = catalog.findPackage(manifestPath);
      if (!pkg) {
        return selection;
      }
      const shouldEnable =
        enable === undefined ? !catalog.isSelected(selection, pkg, feature) : enable;
      return shouldEnable
        ? catalog.enable(selection, pkg, feature)
        : catalog.disable(selection, pkg, feature);
    });
  }

  /**
   * Handles the line number menu. The line is looked up again because the menu may be out of date.
   *
   * @param {{ uri: vscode.Uri, lineNumber: number } | undefined} target - Where the menu was opened
   * @param {boolean} enable
   */
  async setFeatureOnLine(target, enable) {
    if (!target || !target.uri) {
      return;
    }
    const document = await vscode.workspace.openTextDocument(target.uri);
    const location = findDeclaredFeatures(document, this.store.catalog).find(
      ({ range }) => range.start.line === target.lineNumber - 1
    );
    if (!location) {
      return;
    }
    const { pkg, feature, state } = location;
    if (getAction(state) === (enable ? 'enable' : 'disable')) {
      await this.setFeature(pkg.manifestPath, feature, enable);
    }
  }

  /**
   * Saves a changed selection, dropping entries that would make cargo fail.
   *
   * @param {SelectionChange} change
   * @returns {Promise<boolean>} False if the user decided against it
   */
  async save(change) {
    const { catalog, error } = this.store;
    const current = getSelection();
    const next = change(current);
    if (next === current) {
      return true;
    }

    // Without a complete picture of the project, an entry we do not know may still be valid.
    const unknown = error ? [] : catalog.findUnknown(next);
    const clean = (selection) =>
      selection === 'all' ? selection : selection.filter((entry) => !unknown.includes(entry));

    const alreadyFailing = catalog.findRejecting(clean(current));
    const failing = catalog
      .findRejecting(clean(next))
      .filter((dir) => !alreadyFailing.includes(dir));
    if (failing.length > 0 && !(await confirmFailing(failing))) {
      return false;
    }
    await setSelection(clean(next));

    if (unknown.length > 0) {
      vscode.window.showInformationMessage(
        `Removed features that no longer exist: ${unknown.join(', ')}`
      );
    }
    return true;
  }
}

/**
 * Asks before saving a selection that only suits some of the opened projects.
 *
 * @param {string[]} dirs - The projects in which cargo would start to fail
 * @returns {Promise<boolean>} Whether to save it
 */
async function confirmFailing(dirs) {
  const names =
    dirs.length > MAX_NAMES_IN_MESSAGE
      ? `${dirs.length} other projects`
      : dirs.map((dir) => path.basename(dir)).join(', ');
  const choice = await vscode.window.showWarningMessage(
    `This will make cargo fail in ${names}`,
    {
      modal: true,
      detail:
        'rust-analyzer uses the same features for every open project, ' +
        'and cargo stops when a project does not have one of them.',
    },
    'Save Anyway'
  );
  return choice !== undefined;
}

module.exports = { FeatureChanges };
