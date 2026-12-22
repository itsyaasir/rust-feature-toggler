const fs = require('fs');
const path = require('path');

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

module.exports = { findFeatureChecks, findManifest };
