const path = require('path');
const vscode = require('vscode');
const { getSelection } = require('./config');

const TOGGLE_LINE_COMMAND = 'rust-feature-toggler.gutterToggler';
const ASSETS_PATH = path.join(__dirname, '..', 'assets');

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
 */
function getDeclaredFeatures(document, catalog) {
  const pkg = catalog.findPackage(document.uri.fsPath);
  if (!pkg) {
    return [];
  }
  return findFeatureLines(document.getText())
    .filter(({ name }) => Object.prototype.hasOwnProperty.call(pkg.features, name))
    .map(({ name, line, start, end }) => ({
      pkg,
      feature: name,
      range: new vscode.Range(line, start, line, end),
    }));
}

/**
 * @param {vscode.TextDocument} document
 */
function isCargoToml(document) {
  return document.uri.scheme === 'file' && path.basename(document.uri.fsPath) === 'Cargo.toml';
}

/**
 * Shows a checked or unchecked icon next to each feature in open Cargo.toml files.
 */
class FeatureDecorations {
  /**
   * @param {import('./projects').ProjectStore} store
   */
  constructor(store) {
    this.store = store;
    this.enabled = createDecorationType('checked');
    this.disabled = createDecorationType('unchecked');
  }

  draw() {
    const { catalog } = this.store;
    const selection = getSelection();

    vscode.window.visibleTextEditors
      .filter((editor) => isCargoToml(editor.document))
      .forEach((editor) => {
        const enabled = [];
        const disabled = [];
        getDeclaredFeatures(editor.document, catalog).forEach(({ pkg, feature, range }) => {
          if (catalog.isEnabled(selection, pkg, feature)) {
            enabled.push({ range, hoverMessage: 'Feature enabled' });
          } else {
            disabled.push({ range, hoverMessage: 'Feature disabled' });
          }
        });
        editor.setDecorations(this.enabled, enabled);
        editor.setDecorations(this.disabled, disabled);
      });
  }

  dispose() {
    this.enabled.dispose();
    this.disabled.dispose();
  }
}

/**
 * @param {string} icon
 * @returns {vscode.TextEditorDecorationType}
 */
function createDecorationType(icon) {
  return vscode.window.createTextEditorDecorationType({
    gutterIconSize: 'contain',
    dark: { gutterIconPath: path.join(ASSETS_PATH, `${icon}_light.svg`) },
    light: { gutterIconPath: path.join(ASSETS_PATH, `${icon}_dark.svg`) },
  });
}

/**
 * @param {import('./projects').ProjectStore} store
 * @returns {vscode.Disposable}
 */
function registerFeatureCodeLenses(store) {
  return vscode.languages.registerCodeLensProvider(
    { scheme: 'file', pattern: '**/Cargo.toml' },
    {
      onDidChangeCodeLenses: store.onDidChange,
      provideCodeLenses(document) {
        return getDeclaredFeatures(document, store.catalog).map(
          ({ pkg, feature, range }) =>
            new vscode.CodeLens(range, {
              title: 'Toggle feature',
              command: TOGGLE_LINE_COMMAND,
              arguments: [pkg.manifestPath, feature],
            })
        );
      },
    }
  );
}

module.exports = {
  TOGGLE_LINE_COMMAND,
  FeatureDecorations,
  findFeatureLines,
  getDeclaredFeatures,
  registerFeatureCodeLenses,
};
