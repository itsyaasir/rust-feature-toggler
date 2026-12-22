const vscode = require('vscode');
const { getTarget } = require('./config');
const { describeState } = require('./features');

const MAX_NAMES_IN_MESSAGE = 3;

/**
 * @typedef {ReturnType<import('./features').FeatureCatalog['list']>[number]} FeatureEntry
 */

/**
 * @typedef {vscode.QuickPickItem & {
 *   all?: boolean,
 *   defaults?: boolean,
 *   entry?: FeatureEntry,
 * }} PickerItem
 */

/**
 * What the user changed. With `all`, every feature is enabled, including ones added later.
 * `checked` is the complete list of ticked features. `noDefaultFeatures` is only set if it changed.
 * @typedef {{
 *   all: boolean,
 *   checked: FeatureEntry[],
 *   enabled: FeatureEntry[],
 *   disabled: FeatureEntry[],
 *   noDefaultFeatures?: boolean,
 * }} Choice
 */

/**
 * Builds the picker items, grouped by package when there is more than one. A tick means that the
 * feature is in the setting; features that are on for another reason say so in their description.
 *
 * @param {import('./features').FeatureCatalog} catalog
 * @param {import('./features').Selection} selection
 * @param {boolean} noDefaultFeatures
 * @returns {PickerItem[]}
 */
function buildItems(catalog, selection, noDefaultFeatures) {
  const grouped = catalog.packages.length > 1;
  const entries = catalog.list();
  /** @type {PickerItem[]} */
  const items = [
    {
      label: 'All features',
      description: 'Includes features added later',
      picked: selection === 'all',
      all: true,
    },
  ];
  if (entries.some((entry) => entry.feature === 'default')) {
    items.push({
      label: 'Default features',
      description: 'Turned on by cargo unless you untick this',
      picked: !noDefaultFeatures,
      defaults: true,
    });
  }

  catalog.packages.forEach((pkg) => {
    const enabled = catalog.getEnabled(selection, pkg, noDefaultFeatures);
    const own = entries.filter(
      // Cargo turns `default` on by itself, so ticking it would do nothing.
      (entry) => entry.pkg === pkg && (entry.feature !== 'default' || noDefaultFeatures)
    );
    if (own.length === 0) {
      return;
    }
    items.push({ label: grouped ? pkg.name : '', kind: vscode.QuickPickItemKind.Separator });
    own.forEach((entry) => {
      const state = enabled.get(entry.feature);
      const notes = [
        // Repeated from the group title, so the package can be searched for.
        grouped ? pkg.name : '',
        state && !state.selected ? describeState(state) : '',
      ];
      items.push({
        label: entry.feature,
        description: notes.filter(Boolean).join(' · '),
        picked: Boolean(state && state.selected),
        entry,
      });
    });
  });
  return items;
}

/**
 * Keeps the "All features" item in step with the features. "Default features" is a setting of its
 * own, so it is left as the user set it.
 *
 * @param {readonly PickerItem[]} items - Every item that can be ticked
 * @param {readonly PickerItem[]} previous - Items ticked before the change
 * @param {readonly PickerItem[]} current - Items ticked after the change
 * @returns {readonly PickerItem[]} The items that should be ticked
 */
function syncAllItem(items, previous, current) {
  const hadAll = previous.some((item) => item.all);
  const hasAll = current.some((item) => item.all);
  const featureCount = items.filter((item) => item.entry).length;
  const hasEveryFeature = current.filter((item) => item.entry).length === featureCount;
  if (hasAll && !hadAll) {
    return items.filter((item) => !item.defaults || current.includes(item));
  }
  if (hadAll && !hasAll) {
    // Only "All features" itself was unticked.
    return hasEveryFeature ? current.filter((item) => item.defaults) : current;
  }
  if (hasAll && !hasEveryFeature) {
    return current.filter((item) => !item.all);
  }
  return current;
}

/**
 * @param {readonly PickerItem[]} items - Every item that can be ticked
 * @param {readonly PickerItem[]} ticked
 * @returns {Choice | undefined} Nothing if the user changed nothing
 */
function toChoice(items, ticked) {
  const hadAll = items.some((item) => item.all && item.picked);
  const all = ticked.some((item) => item.all);
  const toEntries = (list) => list.filter((item) => item.entry).map((item) => item.entry);
  const enabled = toEntries(ticked.filter((item) => !item.picked));
  const disabled = toEntries(items.filter((item) => item.picked && !ticked.includes(item)));

  const defaults = items.find((item) => item.defaults);
  const defaultsChanged = defaults && Boolean(defaults.picked) !== ticked.includes(defaults);

  if (all === hadAll && enabled.length === 0 && disabled.length === 0 && !defaultsChanged) {
    return undefined;
  }
  /** @type {Choice} */
  const choice = { all, checked: toEntries(ticked), enabled, disabled };
  if (defaultsChanged) {
    choice.noDefaultFeatures = !ticked.includes(defaults);
  }
  return choice;
}

/**
 * @param {import('./features').FeatureCatalog} catalog
 * @param {import('./features').Selection} selection
 * @param {Choice} choice
 * @returns {import('./features').Selection}
 */
function applyChoice(catalog, selection, choice) {
  if (choice.all) {
    return 'all';
  }
  if (selection === 'all') {
    return choice.checked.map((entry) => entry.id);
  }
  // Apply only the differences, so entries the picker does not show are kept.
  const reduced = choice.disabled.reduce(
    (current, { pkg, feature }) => catalog.disable(current, pkg, feature),
    selection
  );
  return choice.enabled.reduce(
    (current, { pkg, feature }) => catalog.enable(current, pkg, feature),
    reduced
  );
}

/**
 * Summarizes a saved choice, naming features that stay on for another reason.
 *
 * @param {import('./features').FeatureCatalog} catalog
 * @param {import('./features').Selection} selection - The selection after the choice was saved
 * @param {boolean} noDefaultFeatures
 * @param {Choice} choice
 */
function describeChoice(catalog, selection, noDefaultFeatures, choice) {
  const defaults =
    choice.noDefaultFeatures === undefined
      ? ''
      : `Default features turned ${choice.noDefaultFeatures ? 'off' : 'on'}.`;
  if (choice.all) {
    return [defaults, 'All features enabled'].filter(Boolean).join(' ');
  }
  const stillOn = choice.disabled.filter(({ pkg, feature }) =>
    catalog.getEnabled(selection, pkg, noDefaultFeatures).has(feature)
  );
  const off = choice.disabled.filter((entry) => !stillOn.includes(entry));
  return [
    defaults,
    choice.enabled.length > 0 ? `Enabled ${summarize(choice.enabled)}.` : '',
    off.length > 0 ? `Disabled ${summarize(off)}.` : '',
    stillOn.length > 0 ? `Still on because of other features: ${summarize(stillOn)}.` : '',
  ]
    .filter(Boolean)
    .join(' ') || 'Features updated';
}

/**
 * @param {FeatureEntry[]} entries
 */
function summarize(entries) {
  return entries.length > MAX_NAMES_IN_MESSAGE
    ? `${entries.length} features`
    : entries.map((entry) => entry.id).join(', ');
}

/**
 * @param {import('./features').FeatureCatalog} catalog
 * @param {import('./features').Selection} selection
 * @param {boolean} noDefaultFeatures
 * @param {() => Promise<void>} selectTarget - Runs when the user clicks the build target button
 * @returns {Promise<Choice | undefined>} Nothing if the user cancelled or changed nothing
 */
function showFeaturePicker(catalog, selection, noDefaultFeatures, selectTarget) {
  const items = buildItems(catalog, selection, noDefaultFeatures);
  return openPicker(
    items,
    items.filter((item) => item.picked),
    selectTarget
  );
}

/**
 * @param {PickerItem[]} items
 * @param {readonly PickerItem[]} initial - The items to tick
 * @param {() => Promise<void>} selectTarget
 * @returns {Promise<Choice | undefined>}
 */
function openPicker(items, initial, selectTarget) {
  const tickable = items.filter((item) => item.kind !== vscode.QuickPickItemKind.Separator);
  let ticked = initial;

  /** @type {vscode.QuickPick<PickerItem>} */
  const picker = vscode.window.createQuickPick();
  // Buttons cannot have a label, so the title next to it shows what the target button is for.
  picker.title = `Rust Features · Build target: ${getTarget() || 'default'}`;
  picker.placeholder = 'Tick the features to enable, then press Enter';
  picker.canSelectMany = true;
  picker.matchOnDescription = true;
  // Otherwise switching to another window closes the picker and loses the ticks.
  picker.ignoreFocusOut = true;
  picker.items = items;
  picker.selectedItems = ticked;
  picker.buttons = [{ iconPath: new vscode.ThemeIcon('target'), tooltip: 'Select Build Target' }];

  return new Promise((resolve) => {
    picker.onDidChangeSelection((current) => {
      const next = syncAllItem(tickable, ticked, current);
      ticked = next;
      if (next !== current) {
        picker.selectedItems = next;
      }
    });
    picker.onDidTriggerButton(() => {
      // Come back with the same ticks. VS Code cannot show a hidden picker again with its items.
      const kept = ticked;
      resolve(selectTarget().then(() => openPicker(items, kept, selectTarget)));
      picker.hide();
    });
    picker.onDidAccept(() => {
      resolve(toChoice(tickable, ticked));
      picker.hide();
    });
    picker.onDidHide(() => {
      resolve(undefined);
      picker.dispose();
    });
    picker.show();
  });
}

module.exports = {
  applyChoice,
  buildItems,
  describeChoice,
  showFeaturePicker,
  syncAllItem,
  toChoice,
};
