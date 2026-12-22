const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { isInside, listInstalledTargets, runCargoMetadata } = require('./cargo');
const { FeatureCatalog } = require('../features/catalog');

const MAX_PARALLEL_LOADS = 4;

/**
 * `targetDir` is where cargo puts its build output, once it is known.
 * @typedef {{
 *   packages: import('../features/catalog').CargoPackage[],
 *   targetDir?: string,
 *   error?: Error,
 * }} Project
 */

/**
 * @returns {string[]} The opened folders that are on this computer
 */
function getLocalFolders() {
  return (vscode.workspace.workspaceFolders || [])
    .filter((folder) => folder.uri.scheme === 'file')
    .map((folder) => folder.uri.fsPath);
}

/**
 * Finds the folders to run cargo in: the opened folder if it has a Cargo.toml, otherwise its
 * direct subfolders. rust-analyzer discovers projects the same way.
 *
 * @param {string} folder
 * @returns {Promise<string[]>}
 */
async function findProjectDirs(folder) {
  if (fs.existsSync(path.join(folder, 'Cargo.toml'))) {
    return [folder];
  }
  const manifests = await vscode.workspace.findFiles(
    new vscode.RelativePattern(folder, '*/Cargo.toml'),
    '{target,node_modules}/**'
  );
  return manifests.map((uri) => path.dirname(uri.fsPath)).sort();
}

/**
 * Loads the opened Cargo projects and keeps the last good result when a reload fails, for example
 * while Cargo.toml is being edited.
 */
class ProjectStore {
  /**
   * @param {(message: string) => void} log
   */
  constructor(log) {
    this.log = log;
    /** @type {Map<string, Project>} */
    this.projects = new Map();
    this.catalog = new FeatureCatalog([]);
    /** @type {Error | undefined} */
    this.error = undefined;
    this.queue = Promise.resolve();
    /** @type {Promise<void> | undefined} */
    this.waiting = undefined;
    this.changeEmitter = new vscode.EventEmitter();
    this.onDidChange = this.changeEmitter.event;
  }

  /**
   * Reloads every project. Calls run one after another, so an older result never replaces a newer
   * one. Calls made while a reload is waiting to start share that reload.
   *
   * @returns {Promise<void>}
   */
  refresh() {
    if (!this.waiting) {
      this.waiting = this.queue
        .then(() => {
          this.waiting = undefined;
          return this.load();
        })
        .catch((error) => {
          this.error = error;
          this.log(`Could not load projects: ${error.message}`);
        })
        .then(() => this.changeEmitter.fire());
      this.queue = this.waiting;
    }
    return this.waiting;
  }

  async load() {
    const folders = getLocalFolders();
    const found = await Promise.all(folders.map(findProjectDirs));
    const dirs = [...new Set([].concat(...found))];
    const load = (dir) => this.loadProject(dir, folders);
    // The first one runs alone, because it may make rustup install the toolchain, and rustup does
    // not support doing that several times at once.
    const loaded = [
      ...(await Promise.all(dirs.slice(0, 1).map(load))),
      ...(await mapInParallel(dirs.slice(1), load)),
    ];

    this.projects = new Map(dirs.map((dir, index) => [dir, loaded[index]]));
    this.catalog = new FeatureCatalog([].concat(...loaded.map(({ packages }) => packages)));
    const failed = [...this.projects.values()].find((project) => project.error);
    this.error = failed && failed.error;
  }

  /**
   * Lists the installed build targets.
   *
   * @returns {Promise<string[] | undefined>} Nothing if no project is open
   */
  async listTargets() {
    await this.queue;
    // rust-analyzer has one build target for everything that is open, so any project will do.
    const [dir] = this.projects.keys();
    if (!dir) {
      return undefined;
    }
    return listInstalledTargets(dir, { workspaceFolders: getLocalFolders(), log: this.log });
  }

  /**
   * Whether cargo wrote this Cargo.toml itself, for example while packaging a crate.
   *
   * @param {string} manifestPath
   */
  isBuildOutput(manifestPath) {
    return (
      !this.catalog.findPackage(manifestPath) &&
      [...this.projects.values()].some(
        ({ targetDir }) => targetDir !== undefined && isInside(manifestPath, targetDir)
      )
    );
  }

  /**
   * Whether a folder contains a loaded project or crate. It does not have to exist any more.
   *
   * @param {string} folder
   */
  isUsed(folder) {
    const manifests = [
      ...[...this.projects.keys()].map((dir) => path.join(dir, 'Cargo.toml')),
      ...this.catalog.packages.map((pkg) => pkg.manifestPath),
    ];
    return manifests.some((manifest) => manifest.startsWith(folder + path.sep));
  }

  /**
   * @param {string} dir
   * @param {string[]} workspaceFolders
   * @returns {Promise<Project>}
   */
  async loadProject(dir, workspaceFolders) {
    try {
      const metadata = await runCargoMetadata(dir, { workspaceFolders, log: this.log });
      const packages = metadata.packages.map((pkg) => ({
        name: pkg.name,
        manifestPath: pkg.manifest_path,
        features: pkg.features,
        workspace: metadata.workspace_root,
        dependencies: pkg.dependencies.map(({ name, rename, optional }) => ({
          name: rename || name,
          optional,
        })),
      }));
      return { packages, targetDir: metadata.target_directory };
    } catch (error) {
      return Object.assign({ packages: [] }, this.projects.get(dir), { error });
    }
  }

  dispose() {
    this.changeEmitter.dispose();
  }
}

/**
 * Runs up to `MAX_PARALLEL_LOADS` at the same time.
 *
 * @template Item, Result
 * @param {Item[]} items
 * @param {(item: Item) => Promise<Result>} run
 * @returns {Promise<Result[]>} In the order of the items
 */
async function mapInParallel(items, run) {
  const results = [];
  let next = 0;
  const work = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await run(items[index]);
    }
  };
  await Promise.all(Array.from({ length: MAX_PARALLEL_LOADS }, work));
  return results;
}

module.exports = { ProjectStore };
