const vscode = require('vscode');
const { getSelection, setNoDefaultFeatures, setSelection } = require('../config');
const { findDeclaredFeatures } = require('./locations');

/**
 * @callback SelectionChange
 * @param {import('./catalog').FeatureCatalog} catalog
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
        await this.save(change);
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
    return this.apply((catalog, selection) => {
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
    const applies = enable ? !state : Boolean(state && state.selected);
    if (applies) {
      await this.setFeature(pkg.manifestPath, feature, enable);
    }
  }

  /**
   * Saves a changed selection, dropping entries that would make cargo fail.
   *
   * @param {SelectionChange} change
   */
  async save(change) {
    const { catalog, error } = this.store;
    const current = getSelection();
    const next = change(catalog, current);
    if (next === current) {
      return;
    }

    // Without a complete picture of the project, an entry we do not know may still be valid.
    const unknown = error ? [] : catalog.findUnknown(next);
    await setSelection(next === 'all' ? next : next.filter((entry) => !unknown.includes(entry)));

    if (unknown.length > 0) {
      vscode.window.showInformationMessage(
        `Removed features that no longer exist: ${unknown.join(', ')}`
      );
    }
  }
}

module.exports = { FeatureChanges };
