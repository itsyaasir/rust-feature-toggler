const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { getNoDefaultFeatures, getSelection } = require('../config');
const { hasFeature } = require('./catalog');

const TABLE_HEADER = /^\s*\[\[?[^\]]+\]\]?\s*(#.*)?$/;
// An array value can put a line such as `["tls"]` on its own, which looks like a table header.
const ARRAY_OF_STRINGS = /^\s*\[\s*"/;
const FEATURES_HEADER = /^\s*\[\s*features\s*\]/;
const KEY = /^(\s*)(["']?)([^\s"'=#]+)\2\s*=/;

// Comments, strings and characters are matched whole, so their content is never read as code.
const TOKEN = new RegExp(
  [
    /\s+/,
    /\/\/.*/,
    /[bc]?r(#*)"[\s\S]*?"\1/,
    /[bc]?"[^\\"]*(?:\\[\s\S][^\\"]*)*"/,
    /b?'(?:\\(?:u\{[^}]*\}|x..|[\s\S])|[^\\'])'/,
    /'?[\p{L}_][\p{L}\p{N}_]*/u,
    /[\s\S]/,
  ]
    .map((part) => part.source)
    .join('|'),
  'uy'
);
const OPENING = ['(', '[', '{'];
const CLOSING = [')', ']', '}'];

/**
 * A place in a file that names a feature. Without a `state`, the feature is off.
 * @typedef {{
 *   pkg: import('./catalog').CargoPackage,
 *   feature: string,
 *   state: import('./catalog').EnabledState | undefined,
 *   range: vscode.Range,
 * }} FeatureLocation
 */

/**
 * Finds the features that a Cargo.toml declares.
 *
 * @param {vscode.TextDocument} document
 * @param {import('./catalog').FeatureCatalog} catalog
 * @returns {FeatureLocation[]}
 */
function findDeclaredFeatures(document, catalog) {
  const pkg = catalog.findPackage(document.uri.fsPath);
  if (!pkg) {
    return [];
  }
  const found = findFeatureLines(document.getText()).map(({ name, line, start, end }) => ({
    name,
    range: new vscode.Range(line, start, line, end),
  }));
  return addStates(found, pkg, catalog);
}

/**
 * Finds the features that a Rust file checks.
 *
 * @param {vscode.TextDocument} document
 * @param {import('./catalog').FeatureCatalog} catalog
 * @returns {FeatureLocation[]}
 */
function findCheckedFeatures(document, catalog) {
  const checks = findFeatureChecks(document.getText());
  const manifest = checks.length > 0 ? findManifest(document.uri.fsPath) : undefined;
  const pkg = manifest && catalog.findPackage(manifest);
  if (!pkg) {
    return [];
  }
  const found = checks.map(({ name, offset }) => {
    const position = document.positionAt(offset);
    return { name, range: new vscode.Range(position, position) };
  });
  return addStates(found, pkg, catalog);
}

/**
 * Adds the current state of each feature and drops names that cargo does not know.
 *
 * @param {{ name: string, range: vscode.Range }[]} found
 * @param {import('./catalog').CargoPackage} pkg
 * @param {import('./catalog').FeatureCatalog} catalog
 * @returns {FeatureLocation[]}
 */
function addStates(found, pkg, catalog) {
  const enabled = catalog.getEnabled(getSelection(), pkg, getNoDefaultFeatures());
  return found
    .filter(({ name }) => hasFeature(pkg, name))
    .map(({ name, range }) => ({ pkg, feature: name, state: enabled.get(name), range }));
}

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
    if (TABLE_HEADER.test(content) && !ARRAY_OF_STRINGS.test(content)) {
      inFeatures = FEATURES_HEADER.test(content);
      return;
    }
    const match = inFeatures && KEY.exec(content);
    if (match) {
      const [, indent, quote, name] = match;
      const start = indent.length;
      found.push({ name, line, start, end: start + name.length + quote.length * 2 });
    }
  });
  return found;
}

/**
 * @param {vscode.TextDocument} document
 */
function isCargoToml(document) {
  return document.uri.scheme === 'file' && path.basename(document.uri.fsPath) === 'Cargo.toml';
}

/**
 * @typedef {{ text: string, start: number }} Token
 */

/**
 * Finds the features that Rust code checks with `#[cfg]`, `#[cfg_attr]` or `cfg!`. Whether a name
 * really is a feature is decided by the catalog.
 *
 * @param {string} source
 * @returns {{ name: string, offset: number }[]} `offset` is where the attribute or macro starts
 */
function findFeatureChecks(source) {
  if (!/\bcfg/.test(source)) {
    return [];
  }
  const tokens = tokenize(source);
  const matches = (index, ...texts) =>
    texts.every((text, offset) => tokens[index + offset] && tokens[index + offset].text === text);

  const found = [];
  tokens.forEach((token, index) => {
    let open;
    if (token.text === '#') {
      const name = index + (matches(index + 1, '!') ? 3 : 2);
      const isCheck = matches(name, 'cfg', '(') || matches(name, 'cfg_attr', '(');
      open = matches(name - 1, '[') && isCheck ? name + 1 : undefined;
    } else if (matches(index, 'cfg', '!') && tokens[index + 2]) {
      open = OPENING.includes(tokens[index + 2].text) ? index + 2 : undefined;
    }
    if (open !== undefined) {
      const names = readFeatureNames(tokens, open);
      new Set(names).forEach((name) => found.push({ name, offset: token.start }));
    }
  });
  return found;
}

/**
 * Reads the names in `feature = "name"` up to the end of the condition.
 *
 * @param {Token[]} tokens
 * @param {number} open - Index of the opening bracket
 */
function readFeatureNames(tokens, open) {
  const names = [];
  let depth = 0;
  for (let index = open; index < tokens.length; index += 1) {
    const { text } = tokens[index];
    if (OPENING.includes(text)) {
      depth += 1;
    } else if (CLOSING.includes(text)) {
      depth -= 1;
    } else if (text === 'feature' && tokens[index + 1] && tokens[index + 1].text === '=') {
      const value = tokens[index + 2] && /^"([^"\\]+)"$/.exec(tokens[index + 2].text);
      if (value) {
        names.push(value[1]);
      }
    }
    // What follows the condition of cfg_attr is another attribute, not a check.
    if (depth === 0 || (depth === 1 && text === ',')) {
      break;
    }
  }
  return names;
}

/**
 * @param {string} source
 * @returns {Token[]} Without whitespace and comments
 */
function tokenize(source) {
  const tokens = [];
  let position = 0;
  while (position < source.length) {
    if (source.startsWith('/*', position)) {
      position = skipBlockComment(source, position);
    } else {
      TOKEN.lastIndex = position;
      const [text] = TOKEN.exec(source);
      if (!/^(?:\s|\/\/)/.test(text)) {
        tokens.push({ text, start: position });
      }
      position += text.length;
    }
  }
  return tokens;
}

/**
 * Block comments can contain other block comments in Rust.
 *
 * @param {string} source
 * @param {number} start
 * @returns {number} Where the comment ends
 */
function skipBlockComment(source, start) {
  const marker = /\/\*|\*\//g;
  marker.lastIndex = start;
  let depth = 0;
  for (let match = marker.exec(source); match; match = marker.exec(source)) {
    depth += match[0] === '/*' ? 1 : -1;
    if (depth === 0) {
      return marker.lastIndex;
    }
  }
  return source.length;
}

/**
 * Finds the Cargo.toml a source file belongs to. The search stops at the first one, so a crate
 * inside another crate's folder is not mistaken for the outer one.
 *
 * @param {string} file
 * @returns {string | undefined}
 */
function findManifest(file) {
  const dir = path.dirname(file);
  if (dir === file) {
    return undefined;
  }
  const manifest = path.join(dir, 'Cargo.toml');
  return fs.existsSync(manifest) ? manifest : findManifest(dir);
}

module.exports = {
  findCheckedFeatures,
  findDeclaredFeatures,
  findFeatureChecks,
  findFeatureLines,
  isCargoToml,
};
