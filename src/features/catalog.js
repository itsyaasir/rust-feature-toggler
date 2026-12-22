const { realPath } = require('../cargo/cargo');

/**
 * @typedef {Object} CargoPackage
 * @property {string} name
 * @property {string} manifestPath
 * @property {{ [feature: string]: string[] }} features
 */

/**
 * The value of `rust-analyzer.cargo.features`.
 * @typedef {'all' | string[]} Selection
 */

/**
 * Why a feature is on. `selected` means it is in the setting itself. Otherwise `through` names the
 * feature that turns it on, or is missing for `default`, which cargo turns on by itself.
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
    this.packages = packages;
    this.byManifest = new Map(packages.map((pkg) => [pathKey(pkg.manifestPath), pkg]));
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
    Object.keys(pkg.features)
      .filter((feature) => this.isSelected(selection, pkg, feature))
      .forEach((feature) => enabled.set(feature, { selected: true }));
    if (!noDefaultFeatures && hasFeature(pkg, 'default') && !enabled.has('default')) {
      enabled.set('default', { selected: false });
    }

    // A Map visits entries added during iteration, so this also follows indirect links.
    enabled.forEach((_state, feature) => {
      enabledDirectly(pkg, feature)
        .filter((target) => !enabled.has(target))
        .forEach((target) => enabled.set(target, { selected: false, through: feature }));
    });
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
    if (selection === 'all' || this.isSelected(selection, pkg, feature)) {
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
      return this.list()
        .filter((entry) => entry.pkg !== pkg || !dropped.has(entry.feature))
        .map((entry) => entry.id);
    }

    const remaining = selection.filter(
      (entry) => entry !== feature && entry !== `${pkg.name}/${feature}`
    );
    if (selection.includes(feature)) {
      // The plain name also covered other packages, so keep it enabled for those.
      this.list()
        .filter((entry) => entry.pkg !== pkg && entry.feature === feature)
        .filter((entry) => !remaining.includes(entry.id))
        .forEach((entry) => remaining.push(entry.id));
    }
    return remaining;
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
      const [, name, feature] = /^(?:([^\s,/]+)\/)?([^\s,/]+)$/.exec(entry) || [];
      if (!feature) {
        return false;
      }
      const candidates = this.packages.filter((pkg) => !name || pkg.name === name);
      if (name && candidates.length === 0) {
        return false;
      }
      return !candidates.some((pkg) => hasFeature(pkg, feature));
    });
  }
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

module.exports = { FeatureCatalog, describeState, hasFeature, pathKey };
