const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { runCargoMetadata } = require('./cargo');
const { FeatureCatalog } = require('../features/catalog');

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
    /**
     * @type {Map<string, {
     *   packages: import('../features/catalog').CargoPackage[],
     *   error?: Error,
     * }>}
     */
    this.projects = new Map();
    this.catalog = new FeatureCatalog([]);
    /** @type {Error | undefined} */
    this.error = undefined;
    this.queue = Promise.resolve();
    this.changeEmitter = new vscode.EventEmitter();
    this.onDidChange = this.changeEmitter.event;
  }

  /**
   * Reloads every project. Calls run one after another, so an older result never replaces a newer
   * one.
   * @returns {Promise<void>}
   */
  refresh() {
    this.queue = this.queue
      .then(() => this.load())
      .catch((error) => {
        this.error = error;
        this.log(`Could not load projects: ${error.message}`);
      })
      .then(() => this.changeEmitter.fire());
    return this.queue;
  }

  async load() {
    const folders = (vscode.workspace.workspaceFolders || [])
      .filter((folder) => folder.uri.scheme === 'file')
      .map((folder) => folder.uri.fsPath);
    const projects = new Map();
    let catalog = new FeatureCatalog([]);

    for (const folder of folders) {
      for (const dir of await findProjectDirs(folder)) {
        // Members of a workspace that is already loaded would only return the same packages.
        if (projects.has(dir) || catalog.findPackage(path.join(dir, 'Cargo.toml'))) {
          continue;
        }
        projects.set(dir, await this.loadProject(dir, folders));
        catalog = new FeatureCatalog(uniquePackages(projects));
      }
    }

    this.projects = projects;
    this.catalog = catalog;
    const failed = [...projects.values()].find((project) => project.error);
    this.error = failed && failed.error;
  }

  /**
   * @param {string} dir
   * @param {string[]} workspaceFolders
   */
  async loadProject(dir, workspaceFolders) {
    try {
      const metadata = await runCargoMetadata(dir, { workspaceFolders, log: this.log });
      const packages = metadata.packages.map((pkg) => ({
        name: pkg.name,
        manifestPath: pkg.manifest_path,
        features: pkg.features,
      }));
      return { packages };
    } catch (error) {
      const previous = this.projects.get(dir);
      return { packages: previous ? previous.packages : [], error };
    }
  }

  dispose() {
    this.changeEmitter.dispose();
  }
}

/**
 * @param {Map<string, { packages: import('../features/catalog').CargoPackage[] }>} projects
 */
function uniquePackages(projects) {
  const packages = new Map();
  projects.forEach((project) => {
    project.packages.forEach((pkg) => packages.set(pkg.manifestPath, pkg));
  });
  return [...packages.values()];
}

module.exports = { ProjectStore };
