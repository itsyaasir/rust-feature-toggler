const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * Describes a crate that does not exist on disk.
 */
const crate = (name, features, { workspace = '/project', dependencies = [] } = {}) => ({
  name,
  manifestPath: `${workspace}/crates/${name}/Cargo.toml`,
  features,
  workspace,
  dependencies,
});

/**
 * Creates an empty folder for a test, with functions to fill and remove it.
 */
function createTempProject() {
  // The real path is used because the temporary folder is a symlink on macOS.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rust-feature-toggler-')));

  const write = (file, contents, mode) => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents, { mode });
    return target;
  };

  const writeCrate = (dir, name, features) => {
    write(
      path.join(dir, 'Cargo.toml'),
      `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n\n[features]\n${features}\n`
    );
    write(path.join(dir, 'src/lib.rs'), '');
  };

  const remove = () => fs.rmSync(root, { recursive: true, force: true });

  return { root, write, writeCrate, remove };
}

module.exports = { crate, createTempProject };
