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
 * @param {string} name
 */
function executableName(name) {
  return process.platform === 'win32' ? `${name}.exe` : name;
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
  const executable = executableName('cargo');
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
 * @param {string[]} workspaceFolders
 * @returns {string}
 * @throws {CargoError}
 */
function requireCargo(workspaceFolders) {
  const cargo = findCargo(workspaceFolders);
  if (!cargo) {
    throw new CargoError('not-found', 'Could not find cargo. Install Rust from https://rustup.rs.');
  }
  return cargo;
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
  const args = [...METADATA_ARGS, '--manifest-path', path.join(projectDir, 'Cargo.toml')];
  try {
    const cargo = options.cargoPath || requireCargo(workspaceFolders);
    const metadata = parseMetadata(await execute(cargo, args, projectDir, timeout, log));
    log(`Found ${metadata.packages.length} package(s)`);
    return metadata;
  } catch (error) {
    log(`Failed: ${error.message}`);
    throw error;
  }
}

/**
 * Lists the targets whose standard library is installed for the project's Rust toolchain. Like
 * `runCargoMetadata`, only call this in a trusted workspace.
 *
 * @param {string} projectDir
 * @param {Object} [options]
 * @param {string[]} [options.workspaceFolders] - Folders rustc must not be loaded from
 * @param {(message: string) => void} [options.log]
 * @returns {Promise<string[]>}
 * @throws {CargoError}
 */
async function listInstalledTargets(projectDir, options = {}) {
  const { workspaceFolders = [projectDir], log = () => {} } = options;
  // rustc is installed next to cargo, and both use the toolchain chosen by the project.
  const rustc = path.join(path.dirname(requireCargo(workspaceFolders)), executableName('rustc'));
  const args = ['--print', 'sysroot'];
  const sysroot = (await execute(rustc, args, projectDir, DEFAULT_TIMEOUT_MS, log)).trim();

  const targetsDir = path.join(sysroot, 'lib', 'rustlib');
  return fs
    .readdirSync(targetsDir)
    .filter((name) => fs.existsSync(path.join(targetsDir, name, 'lib')))
    .sort();
}

/**
 * @param {string} command - Absolute path to cargo or rustc
 * @param {string[]} args
 * @param {string} cwd
 * @param {number} timeout
 * @param {(message: string) => void} log
 * @returns {Promise<string>} stdout
 */
function execute(command, args, cwd, timeout, log) {
  log(`Running ${JSON.stringify([command, ...args])} in ${JSON.stringify(cwd)}`);
  const name = path.basename(command, '.exe');
  return new Promise((resolve, reject) => {
    const options = {
      cwd,
      timeout,
      maxBuffer: MAX_OUTPUT_BYTES,
      windowsHide: true,
      env: Object.assign({}, process.env, { CARGO_TERM_COLOR: 'never' }),
    };

    // execFile passes arguments directly to the program, so folder names are never read by a shell.
    execFile(command, args, options, (error, stdout, stderr) => {
      if (!error) {
        resolve(stdout);
      } else if (error.killed && typeof error.code !== 'string') {
        reject(new CargoError('timeout', `${name} did not finish within ${timeout} ms`));
      } else if (error.code === 'ENOENT' && fs.existsSync(cwd)) {
        reject(new CargoError('not-found', `Could not run ${name} at ${command}`));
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

module.exports = { findCargo, isInside, listInstalledTargets, realPath, runCargoMetadata };
