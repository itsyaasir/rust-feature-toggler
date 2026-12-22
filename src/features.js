const { realPath } = require('./cargo');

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
 * @param {string} file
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
   * @param {Selection} selection
   * @param {CargoPackage} pkg
   * @param {string} feature
   */
  isEnabled(selection, pkg, feature) {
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
    if (selection === 'all' || this.isEnabled(selection, pkg, feature)) {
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
 * @returns {Set<string>} The feature itself and every feature of the package that turns it on
 */
function featuresEnabling(pkg, feature) {
  // A Set visits entries added during iteration, so this also follows indirect links.
  const found = new Set([feature]);
  found.forEach((target) => {
    Object.keys(pkg.features)
      .filter((name) => pkg.features[name].includes(target))
      .forEach((name) => found.add(name));
  });
  return found;
}

module.exports = { FeatureCatalog };
