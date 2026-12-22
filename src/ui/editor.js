const vscode = require('vscode');
const { RUST_CODE_LENS_SETTING, TOGGLE_FEATURE_COMMAND, isShown } = require('../config');
const { describeState, getAction } = require('../features/catalog');
const { findCheckedFeatures, findDeclaredFeatures, isCargoToml } = require('../features/locations');

// Used by the "when" clauses of the line number menu in package.json.
const MENU_FILES_CONTEXT = 'rustFeatureToggler.menuFiles';
const ENABLED_LINES_CONTEXT = 'rustFeatureToggler.enabledLines';
const DISABLED_LINES_CONTEXT = 'rustFeatureToggler.disabledLines';

/**
 * Shows the state of each feature above its line in Cargo.toml and above the Rust code that checks
 * it.
 *
 * @param {import('../cargo/projects').ProjectStore} store
 * @param {vscode.Event<void>} onDidChange - Fires when the features or the settings changed
 * @returns {vscode.Disposable}
 */
function registerCodeLenses(store, onDidChange) {
  const cargoTomlProvider = {
    onDidChangeCodeLenses: onDidChange,
    provideCodeLenses: (document) =>
      findDeclaredFeatures(document, store.catalog).map((location) =>
        createCodeLens(location, describeState(location.state))
      ),
  };
  const rustProvider = {
    onDidChangeCodeLenses: onDidChange,
    provideCodeLenses: (document) => {
      if (!isShown(RUST_CODE_LENS_SETTING)) {
        return [];
      }
      // The name is needed here: one line can check several features, and "Disabled" alone would
      // be misleading above `not(feature = "...")`.
      return findCheckedFeatures(document, store.catalog).map((location) =>
        createCodeLens(location, `${location.feature}: ${describeState(location.state)}`)
      );
    },
  };
  return vscode.Disposable.from(
    vscode.languages.registerCodeLensProvider(
      { scheme: 'file', pattern: '**/Cargo.toml' },
      cargoTomlProvider
    ),
    vscode.languages.registerCodeLensProvider({ scheme: 'file', language: 'rust' }, rustProvider)
  );
}

/**
 * @param {import('../features/locations').FeatureLocation} location
 * @param {string} title
 */
function createCodeLens({ pkg, feature, range, state }, title) {
  return new vscode.CodeLens(range, {
    title: `${state ? '✓' : '○'} ${title}`,
    command: getAction(state) ? TOGGLE_FEATURE_COMMAND : '',
    arguments: [pkg.manifestPath, feature],
  });
}

/**
 * Tells VS Code on which lines of the active editor the line number menu has something to offer.
 * The file is included because these values are shared by all editors, and the lines would be
 * wrong for another Cargo.toml opened next to this one.
 *
 * @param {import('../features/catalog').FeatureCatalog} catalog
 */
function updateLineMenu(catalog) {
  const editor = vscode.window.activeTextEditor;
  const document = editor && isCargoToml(editor.document) ? editor.document : undefined;
  const locations = document ? findDeclaredFeatures(document, catalog) : [];
  const { enabledLines, disabledLines } = getMenuLines(locations);
  setContext(MENU_FILES_CONTEXT, document ? [document.uri.toString()] : []);
  setContext(ENABLED_LINES_CONTEXT, enabledLines);
  setContext(DISABLED_LINES_CONTEXT, disabledLines);
}

/**
 * @param {import('../features/locations').FeatureLocation[]} locations
 * @returns {{ enabledLines: number[], disabledLines: number[] }} Line numbers, starting at 1
 */
function getMenuLines(locations) {
  const linesWith = (action) =>
    locations
      .filter(({ state }) => getAction(state) === action)
      .map(({ range }) => range.start.line + 1);
  return { enabledLines: linesWith('disable'), disabledLines: linesWith('enable') };
}

/**
 * @param {string} key
 * @param {unknown} value
 */
function setContext(key, value) {
  vscode.commands.executeCommand('setContext', key, value);
}

module.exports = { getMenuLines, registerCodeLenses, updateLineMenu };
