const path = require('path');
const vscode = require('vscode');
const {
  RUST_CODE_LENS_SETTING,
  getNoDefaultFeatures,
  getSelection,
  isShown,
} = require('./config');
const { describeState } = require('./features');
const { findFeatureChecks, findManifest } = require('./rust-source');

const TOGGLE_LINE_COMMAND = 'rust-feature-toggler.gutterToggler';
const ENABLE_ON_LINE_COMMAND = 'rust-feature-toggler.enableOnLine';
const DISABLE_ON_LINE_COMMAND = 'rust-feature-toggler.disableOnLine';
// Used by the "when" clauses of the line number menu in package.json.
const ENABLED_LINES_CONTEXT = 'rustFeatureToggler.enabledLines';
const DISABLED_LINES_CONTEXT = 'rustFeatureToggler.disabledLines';
const MENU_FILES_CONTEXT = 'rustFeatureToggler.menuFiles';

/**
 * Finds where features are declared in a Cargo.toml. Cargo has no line information, so this only
 * locates names; whether a name really is a feature is decided by the catalog.
 *
 * @param {string} text
 * @returns {{ name: string, line: number, start: number, end: number }[]}
 */
function findFeatureLines(text) {
  const found = [];
  let inFeatures = false;

  text.split(/\r?\n/).forEach((content, line) => {
    if (/^\s*\[\[?[^\]]+\]\]?\s*(#.*)?$/.test(content) && !/^\s*\[\s*"/.test(content)) {
      inFeatures = /^\s*\[\s*features\s*\]/.test(content);
      return;
    }
    const match = inFeatures && /^(\s*)(["']?)([^\s"'=#]+)\2\s*=/.exec(content);
    if (match) {
      const start = match[1].length;
      const end = start + match[3].length + match[2].length * 2;
      found.push({ name: match[3], line, start, end });
    }
  });
  return found;
}

/**
 * @param {vscode.TextDocument} document
 * @param {import('./features').FeatureCatalog} catalog
 * @param {import('./features').Selection} selection
 * @param {boolean} noDefaultFeatures
 */
function getDeclaredFeatures(document, catalog, selection, noDefaultFeatures) {
  const pkg = catalog.findPackage(document.uri.fsPath);
  if (!pkg) {
    return [];
  }
  const enabled = catalog.getEnabled(selection, pkg, noDefaultFeatures);
  return findFeatureLines(document.getText())
    .filter(({ name }) => Object.prototype.hasOwnProperty.call(pkg.features, name))
    .map(({ name, line, start, end }) => ({
      pkg,
      feature: name,
      state: enabled.get(name),
      range: new vscode.Range(line, start, line, end),
    }));
}

/**
 * @param {vscode.TextDocument} document
 * @param {import('./projects').ProjectStore} store
 */
function getCurrentFeatures(document, store) {
  return getDeclaredFeatures(document, store.catalog, getSelection(), getNoDefaultFeatures());
}

/**
 * Finds the features that a Rust file checks, with their current state.
 *
 * @param {vscode.TextDocument} document
 * @param {import('./features').FeatureCatalog} catalog
 * @param {import('./features').Selection} selection
 * @param {boolean} noDefaultFeatures
 * @returns {ReturnType<typeof getDeclaredFeatures>}
 */
function getCheckedFeatures(document, catalog, selection, noDefaultFeatures) {
  const checks = findFeatureChecks(document.getText());
  const manifest = checks.length > 0 ? findManifest(document.uri.fsPath) : undefined;
  const pkg = manifest && catalog.findPackage(manifest);
  if (!pkg) {
    return [];
  }
  const enabled = catalog.getEnabled(selection, pkg, noDefaultFeatures);
  return checks
    .filter(({ name }) => Object.prototype.hasOwnProperty.call(pkg.features, name))
    .map(({ name, offset }) => {
      const position = document.positionAt(offset);
      const range = new vscode.Range(position, position);
      return { pkg, feature: name, state: enabled.get(name), range };
    });
}

/**
 * @param {vscode.TextDocument} document
 */
function isCargoToml(document) {
  return document.uri.scheme === 'file' && path.basename(document.uri.fsPath) === 'Cargo.toml';
}

/**
 * Tells VS Code on which lines of the active editor the line number menu has something to offer.
 * The file is included because these values are shared by all editors, and the lines would be
 * wrong for another Cargo.toml opened next to this one.
 *
 * @param {import('./projects').ProjectStore} store
 */
function updateLineMenu(store) {
  const editor = vscode.window.activeTextEditor;
  const document = editor && isCargoToml(editor.document) ? editor.document : undefined;
  const features = document ? getCurrentFeatures(document, store) : [];
  const menuFiles = document ? [document.uri.toString()] : [];
  const { enabledLines, disabledLines } = getMenuLines(features);
  vscode.commands.executeCommand('setContext', MENU_FILES_CONTEXT, menuFiles);
  vscode.commands.executeCommand('setContext', ENABLED_LINES_CONTEXT, enabledLines);
  vscode.commands.executeCommand('setContext', DISABLED_LINES_CONTEXT, disabledLines);
}

/**
 * Features that are on for another reason are left out, since they cannot be turned off here.
 *
 * @param {ReturnType<typeof getDeclaredFeatures>} features
 * @returns {{ enabledLines: number[], disabledLines: number[] }} Line numbers, starting at 1
 */
function getMenuLines(features) {
  const lineNumbers = (list) => list.map(({ range }) => range.start.line + 1);
  return {
    enabledLines: lineNumbers(features.filter(({ state }) => state && state.selected)),
    disabledLines: lineNumbers(features.filter(({ state }) => !state)),
  };
}

/**
 * Shows the state of each feature above its line in Cargo.toml and above the Rust code that checks
 * it.
 *
 * @param {import('./projects').ProjectStore} store
 * @param {vscode.Event<void>} onDidChange - Fires when the features or the settings changed
 * @returns {vscode.Disposable}
 */
function registerFeatureCodeLenses(store, onDidChange) {
  return vscode.Disposable.from(
    vscode.languages.registerCodeLensProvider(
      { scheme: 'file', pattern: '**/Cargo.toml' },
      {
        onDidChangeCodeLenses: onDidChange,
        provideCodeLenses: (document) =>
          getCurrentFeatures(document, store).map((item) =>
            createCodeLens(item, describeState(item.state))
          ),
      }
    ),
    vscode.languages.registerCodeLensProvider(
      { scheme: 'file', language: 'rust' },
      {
        onDidChangeCodeLenses: onDidChange,
        provideCodeLenses: (document) =>
          isShown(RUST_CODE_LENS_SETTING)
            ? getCheckedFeatures(
                document,
                store.catalog,
                getSelection(),
                getNoDefaultFeatures()
              ).map((item) =>
                // The name is needed here: one line can check several features, and "Disabled"
                // alone would be misleading above `not(feature = "...")`.
                createCodeLens(item, `${item.feature}: ${describeState(item.state)}`)
              )
            : [],
      }
    )
  );
}

/**
 * @param {ReturnType<typeof getDeclaredFeatures>[number]} item
 * @param {string} title
 */
function createCodeLens({ pkg, feature, range, state }, title) {
  return new vscode.CodeLens(range, {
    title: `${state ? '✓' : '○'} ${title}`,
    // A feature that is on for another reason cannot be turned off here, so the text is not
    // clickable.
    command: state && !state.selected ? '' : TOGGLE_LINE_COMMAND,
    arguments: [pkg.manifestPath, feature],
  });
}

module.exports = {
  DISABLE_ON_LINE_COMMAND,
  ENABLE_ON_LINE_COMMAND,
  TOGGLE_LINE_COMMAND,
  findFeatureLines,
  getCheckedFeatures,
  getCurrentFeatures,
  getDeclaredFeatures,
  getMenuLines,
  isCargoToml,
  registerFeatureCodeLenses,
  updateLineMenu,
};
