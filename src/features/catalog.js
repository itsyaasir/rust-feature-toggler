const path = require('path');
const { realPath } = require('../cargo/cargo');

/**
 * @typedef {Object} CargoPackage
 * @property {string} name
 * @property {string} manifestPath
 * @property {{ [feature: string]: string[] }} features
 * @property {string} workspace - The root folder of the Cargo workspace it belongs to
 * @property {{ name: string, optional: boolean }[]} dependencies - By their name in Cargo.toml
 */

/**
 * The value of `rust-analyzer.cargo.features`.
 * @typedef {'all' | string[]} Selection
 */

/**
 * Why a feature is on. `selected` means it is in the setting itself. Otherwise `through` names the
 * feature or the entry of the setting that turns it on, or is missing for `default`, which cargo
 * turns on by itself.
 * @typedef {{ selected: boolean, through?: string }} EnabledState
 */

/**
 * @param {string} file
 * @returns {string} The same text for every way to write the path of a file
 */
function pathKey(file) {
  const resolved = realPath(file);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * The features of every package in the opened projects, and the rules for turning them on and off.
 *
 * Cargo reads a plain `feature` as "in every package that has it", and `package/feature` as "in
 * that package only". With more than one package we always write the second form.
 */
class FeatureCatalog {
  /**
   * @param {CargoPackage[]} packages
   */
  constructor(packages) {
    // Packages can repeat: a member next to its workspace is loaded with it and by itself. Exact
    // repeats go first, since resolving a path is slow and large workspaces have many of them.
    const byPath = new Map(packages.map((pkg) => [pkg.manifestPath, pkg]));
    this.byManifest = new Map([...byPath.values()].map((pkg) => [pathKey(pkg.manifestPath), pkg]));
    this.packages = [...this.byManifest.values()];
  }

  /**
   * @param {string} manifestPath
   * @returns {CargoPackage | undefined}
   */
  findPackage(manifestPath) {
    return this.byManifest.get(pathKey(manifestPath));
  }

  /**
   * @param {CargoPackage} pkg
   * @param {string} feature
   */
  idFor(pkg, feature) {
    return this.packages.length > 1 ? `${pkg.name}/${feature}` : feature;
  }

  /**
   * @returns {{ id: string, pkg: CargoPackage, feature: string }[]}
   */
  list() {
    const entries = [];
    this.packages.forEach((pkg) => {
      Object.keys(pkg.features).forEach((feature) => {
        entries.push({ id: this.idFor(pkg, feature), pkg, feature });
      });
    });
    return entries;
  }

  /**
   * Works out which features of a package are on, including those turned on by other features.
   *
   * @param {Selection} selection
   * @param {CargoPackage} pkg
   * @param {boolean} noDefaultFeatures
   * @returns {Map<string, EnabledState>} Features that are missing are off
   */
  getEnabled(selection, pkg, noDefaultFeatures) {
    /** @type {Map<string, EnabledState>} */
    const enabled = new Map();
    const addSelected = () =>
      Object.keys(pkg.features)
        .filter((feature) => !enabled.has(feature) && this.isSelected(selection, pkg, feature))
        .forEach((feature) => enabled.set(feature, { selected: true }));

    if (selection !== 'all') {
      addSelected();
      selection
        .map((entry) => ({ entry, name: entry.split('/')[0] }))
        .filter(({ entry, name }) => entry !== name && !enabled.has(name))
        .filter(({ name }) => hasFeature(pkg, name) && hasOptionalDependency(pkg, name))
        .forEach(({ entry, name }) => enabled.set(name, { selected: false, through: entry }));
    }
    if (!noDefaultFeatures && hasFeature(pkg, 'default') && !enabled.has('default')) {
      enabled.set('default', { selected: false });
    }
    // A Map visits entries added during iteration, so this also follows indirect links.
    enabled.forEach((_state, feature) => {
      enabledDirectly(pkg, feature)
        .filter((target) => !enabled.has(target))
        .forEach((target) => enabled.set(target, { selected: false, through: feature }));
    });
    if (selection === 'all') {
      // Added last, because what `default` turns on would stay on without "all".
      addSelected();
    }
    return enabled;
  }

  /**
   * Whether the setting itself turns the feature on.
   *
   * @param {Selection} selection
   * @param {CargoPackage} pkg
   * @param {string} feature
   */
  isSelected(selection, pkg, feature) {
    return (
      selection === 'all' ||
      selection.includes(feature) ||
      selection.includes(`${pkg.name}/${feature}`)
    );
  }

  /**
   * @param {Selection} selection
   * @param {CargoPackage} pkg
   * @param {string} feature
   * @returns {Selection}
   */
  enable(selection, pkg, feature) {
    if (this.isSelected(selection, pkg, feature)) {
      return selection;
    }
    return [...selection, this.idFor(pkg, feature)];
  }

  /**
   * @param {Selection} selection
   * @param {CargoPackage} pkg
   * @param {string} feature
   * @returns {Selection}
   */
  disable(selection, pkg, feature) {
    if (selection === 'all') {
      // Features that turn this one on have to go too, or it would stay enabled through them.
      const dropped = featuresEnabling(pkg, feature);
      const kept = this.list().filter(
        (entry) => entry.pkg.name !== pkg.name || !dropped.has(entry.feature)
      );
      return unique(kept.map((entry) => entry.id));
    }

    const remaining = selection.filter(
      (entry) => entry !== feature && entry !== `${pkg.name}/${feature}`
    );
    if (!selection.includes(feature)) {
      return remaining;
    }
    // The plain name also covered other packages, so keep it enabled for those. Packages with the
    // same name, such as two copies of a project, share their entries and cannot differ.
    const others = this.list().filter(
      (entry) => entry.pkg.name !== pkg.name && entry.feature === feature
    );
    return unique([...remaining, ...others.map((entry) => entry.id)]);
  }

  /**
   * Finds entries cargo would reject. Anything we cannot judge, such as `dependency/feature`, is
   * not reported.
   *
   * @param {Selection} selection
   * @returns {string[]}
   */
  findUnknown(selection) {
    if (selection === 'all') {
      return [];
    }
    return selection.filter((entry) => {
      const { name, feature } = splitEntry(entry);
      const candidates = this.packages.filter((pkg) => !name || pkg.name === name);
      if (name && candidates.length === 0) {
        return this.packages.some((pkg) => isOldEntry(pkg, entry));
      }
      return !candidates.some((pkg) => hasFeature(pkg, feature));
    });
  }

  /**
   * Finds the workspaces in which cargo would fail. All workspaces that are open share one
   * selection, and cargo rejects an entry that the workspace it runs in does not have.
   *
   * @param {Selection} selection
   * @returns {string[]} Their root folders. Empty if only one workspace is open.
   */
  findRejecting(selection) {
    const roots = unique(this.packages.map((pkg) => pkg.workspace));
    if (selection === 'all' || roots.length < 2) {
      return [];
    }
    return roots.filter((root) => {
      const members = this.packages.filter((pkg) => pkg.workspace === root);
      return !selection.every((entry) => members.some((pkg) => mayAccept(pkg, entry)));
    });
  }
}

/**
 * @param {string[]} values
 */
function unique(values) {
  return [...new Set(values)];
}

/**
 * @param {string} entry - `feature` or `package/feature`
 * @returns {{ name: string, feature: string }} `name` is empty for a plain feature
 */
function splitEntry(entry) {
  const slash = entry.lastIndexOf('/');
  return { name: entry.slice(0, Math.max(slash, 0)), feature: entry.slice(slash + 1) };
}

/**
 * Whether an entry was written by version 0.8.0 or older for this package. Those versions saved
 * `folder/of/member.feature`, which cargo does not accept.
 *
 * @param {CargoPackage} pkg
 * @param {string} entry
 */
function isOldEntry(pkg, entry) {
  const folder = path.relative(pkg.workspace, path.dirname(pkg.manifestPath));
  return folder !== '' && entry.startsWith(`${folder.split(path.sep).join('/')}.`);
}

/**
 * @param {CargoPackage} pkg
 * @param {string} entry
 * @returns {boolean} Also true for features of a dependency, which we cannot judge
 */
function mayAccept(pkg, entry) {
  const { name, feature } = splitEntry(entry);
  if (!name || name === pkg.name) {
    return hasFeature(pkg, feature);
  }
  return pkg.dependencies.some((dependency) => dependency.name === name.replace(/\?$/, ''));
}

/**
 * @param {CargoPackage} pkg
 * @param {string} name
 */
function hasOptionalDependency(pkg, name) {
  return pkg.dependencies.some((dependency) => dependency.name === name && dependency.optional);
}

/**
 * @param {CargoPackage} pkg
 * @param {string} feature
 */
function hasFeature(pkg, feature) {
  return Object.prototype.hasOwnProperty.call(pkg.features, feature);
}

/**
 * @param {CargoPackage} pkg
 * @param {string} feature
 * @returns {string[]} The features of the same package that this feature lists
 */
function enabledDirectly(pkg, feature) {
  // "dependency/feature" also turns on the optional dependency's own feature, while
  // "dependency?/feature" and "dep:dependency" do not.
  return pkg.features[feature]
    .map((value) => value.replace(/^([^/?]+)\/.*$/, '$1'))
    .filter((value) => hasFeature(pkg, value));
}

/**
 * @param {CargoPackage} pkg
 * @param {string} feature
 * @returns {Set<string>} The feature itself and every feature of the package that turns it on
 */
function featuresEnabling(pkg, feature) {
  // A Set visits entries added during iteration, so this also follows indirect links.
  const found = new Set([feature]);
  found.forEach((target) => {
    Object.keys(pkg.features)
      .filter((name) => enabledDirectly(pkg, name).includes(target))
      .forEach((name) => found.add(name));
  });
  return found;
}

/**
 * What the user can do with a feature.
 *
 * @param {EnabledState | undefined} state
 * @returns {'enable' | 'disable' | undefined} Nothing if it is on for another reason, since it
 *   would stay on
 */
function getAction(state) {
  if (!state) {
    return 'enable';
  }
  return state.selected ? 'disable' : undefined;
}

/**
 * @param {EnabledState | undefined} state
 */
function describeState(state) {
  if (!state) {
    return 'Disabled';
  }
  if (state.selected) {
    return 'Enabled';
  }
  return state.through ? `Enabled through ${state.through}` : 'Enabled by default';
}

module.exports = { FeatureCatalog, describeState, getAction, hasFeature };
