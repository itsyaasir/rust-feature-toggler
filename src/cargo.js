const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_TIMEOUT_MS = 30000;
// Node's default of 1 MB is too small for large workspaces.
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const METADATA_ARGS = ['metadata', '--no-deps', '--format-version', '1'];

/**
 * @typedef {'not-found' | 'timeout' | 'failed' | 'invalid-output'} CargoErrorKind
 */

class CargoError extends Error {
  /**
   * @param {CargoErrorKind} kind
   * @param {string} message
   */
  constructor(kind, message) {
    super(message);
    this.name = 'CargoError';
    this.kind = kind;
  }
}

/**
 * @param {string} target
 * @returns {string} The path with symlinks resolved, or unchanged if it does not exist.
 */
function realPath(target) {
  try {
    return fs.realpathSync(target);
  } catch (error) {
    return path.resolve(target);
  }
}

/**
 * @param {string} target
 * @param {string} folder
 */
function isInside(target, folder) {
  const relative = path.relative(realPath(folder), realPath(target));
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * @param {string} file
 */
function isExecutable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch (error) {
    return false;
  }
}

/**
 * Finds cargo's absolute path, ignoring any copy that lives inside the opened project.
 *
 * The path is returned without resolving symlinks: `cargo` is usually a link to `rustup`, which
 * decides what to run from the name it was called by.
 *
 * @param {string[]} workspaceFolders - Folders whose contents must not be used as cargo
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string | undefined}
 */
function findCargo(workspaceFolders, env = process.env) {
  const executable = process.platform === 'win32' ? 'cargo.exe' : 'cargo';
  // Windows may spell it "Path", and a copied env object loses case-insensitive lookup.
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH');

  const fromPath = (pathKey ? env[pathKey] : '')
    .split(path.delimiter)
    .filter((dir) => path.isAbsolute(dir))
    .map((dir) => path.join(dir, executable))
    .find(
      (file) =>
        isExecutable(file) &&
        !workspaceFolders.some(
          (folder) => isInside(path.dirname(file), folder) || isInside(file, folder)
        )
    );
  if (fromPath) {
    return fromPath;
  }

  // Editors started from the Dock or a launcher often lack the shell's PATH.
  return [env.CARGO_HOME, path.join(os.homedir(), '.cargo')]
    .filter((dir) => dir && path.isAbsolute(dir))
    .map((dir) => path.join(dir, 'bin', executable))
    .find(isExecutable);
}

/**
 * Runs `cargo metadata` for a project. Only call this in a trusted workspace: files such as
 * rust-toolchain.toml and .cargo/config.toml can influence what cargo runs.
 *
 * @param {string} projectDir - Folder containing Cargo.toml
 * @param {Object} [options]
 * @param {string[]} [options.workspaceFolders] - Folders cargo must not be loaded from
 * @param {string} [options.cargoPath] - Absolute path to cargo, to skip the lookup
 * @param {number} [options.timeout] - Milliseconds before the command is stopped
 * @param {(message: string) => void} [options.log]
 * @returns {Promise<any>} The parsed metadata
 * @throws {CargoError}
 */
async function runCargoMetadata(projectDir, options = {}) {
  const { workspaceFolders = [projectDir], timeout = DEFAULT_TIMEOUT_MS, log = () => {} } = options;

  const cargo = options.cargoPath || findCargo(workspaceFolders);
  if (!cargo) {
    log('cargo was not found on PATH or in the Cargo home folder');
    throw new CargoError('not-found', 'Could not find cargo. Install Rust from https://rustup.rs.');
  }

  const args = [...METADATA_ARGS, '--manifest-path', path.join(projectDir, 'Cargo.toml')];
  log(`Running ${JSON.stringify([cargo, ...args])} in ${JSON.stringify(projectDir)}`);

  try {
    const metadata = parseMetadata(await execute(cargo, args, projectDir, timeout));
    log(`Found ${metadata.packages.length} package(s)`);
    return metadata;
  } catch (error) {
    log(`Failed: ${error.message}`);
    throw error;
  }
}

/**
 * @param {string} cargo
 * @param {string[]} args
 * @param {string} cwd
 * @param {number} timeout
 * @returns {Promise<string>} stdout
 */
function execute(cargo, args, cwd, timeout) {
  return new Promise((resolve, reject) => {
    const options = {
      cwd,
      timeout,
      maxBuffer: MAX_OUTPUT_BYTES,
      windowsHide: true,
      env: Object.assign({}, process.env, { CARGO_TERM_COLOR: 'never' }),
    };

    // execFile passes arguments directly to cargo, so folder names are never read by a shell.
    execFile(cargo, args, options, (error, stdout, stderr) => {
      if (!error) {
        resolve(stdout);
      } else if (error.killed && typeof error.code !== 'string') {
        reject(new CargoError('timeout', `cargo metadata did not finish within ${timeout} ms`));
      } else if (error.code === 'ENOENT' && fs.existsSync(cwd)) {
        reject(new CargoError('not-found', `Could not run cargo at ${cargo}`));
      } else {
        reject(new CargoError('failed', stderr.trim() || error.message));
      }
    });
  });
}

/**
 * @param {string} output
 */
function parseMetadata(output) {
  let metadata;
  try {
    metadata = JSON.parse(output);
  } catch (error) {
    throw new CargoError('invalid-output', 'cargo metadata did not return valid JSON');
  }
  if (!metadata || !Array.isArray(metadata.packages)) {
    throw new CargoError('invalid-output', 'cargo metadata returned an unexpected format');
  }
  return metadata;
}

module.exports = {
  CargoError,
  findCargo,
  realPath,
  runCargoMetadata,
};
