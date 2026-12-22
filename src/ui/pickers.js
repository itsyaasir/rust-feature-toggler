const vscode = require('vscode');
const { listInstalledTargets } = require('../cargo/cargo');
const { getNoDefaultFeatures, getSelection, getTarget, setTarget } = require('../config');
const { describeState } = require('../features/catalog');

const MAX_NAMES_IN_MESSAGE = 3;

/**
 * @typedef {ReturnType<import('../features/catalog').FeatureCatalog['list']>[number]} FeatureEntry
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
 * Lets the user choose features and saves the result.
 *
 * @param {import('../cargo/projects').ProjectStore} store
 * @param {import('../features/changes').FeatureChanges} changes
 * @param {() => Promise<void>} selectTarget - Runs when the user clicks the build target button
 * @param {(summary: string, error: Error) => void} reportError
 */
async function pickFeatures(store, changes, selectTarget, reportError) {
  await store.queue;
  if (store.error) {
    // The problem may have been fixed outside the editor, for example by installing Rust.
    await store.refresh();
  }
  if (store.error) {
    reportError('Could not read the project features', store.error);
  }

  const { catalog } = store;
  if (catalog.list().length === 0 && getSelection() !== 'all') {
    if (!store.error) {
      vscode.window.showInformationMessage('No features found');
    }
    return;
  }

  const choice = await showFeaturePicker(
    catalog,
    getSelection(),
    getNoDefaultFeatures(),
    selectTarget
  );
  if (!choice) {
    return;
  }
  const saved = await changes.apply(
    (_catalog, selection) => applyChoice(catalog, selection, choice),
    choice.noDefaultFeatures
  );
  if (saved) {
    vscode.window.showInformationMessage(
      describeChoice(catalog, getSelection(), getNoDefaultFeatures(), choice)
    );
  }
}

/**
 * Builds the picker items, grouped by package when there is more than one. A tick means that the
 * feature is in the setting; features that are on for another reason say so in their description.
 *
 * @param {import('../features/catalog').FeatureCatalog} catalog
 * @param {import('../features/catalog').Selection} selection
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
 * @param {import('../features/catalog').FeatureCatalog} catalog
 * @param {import('../features/catalog').Selection} selection
 * @param {Choice} choice
 * @returns {import('../features/catalog').Selection}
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
 * @param {import('../features/catalog').FeatureCatalog} catalog
 * @param {import('../features/catalog').Selection} selection - As it is after saving
 * @param {boolean} noDefaultFeatures
 * @param {Choice} choice
 */
function describeChoice(catalog, selection, noDefaultFeatures, choice) {
  const sentences = [];
  if (choice.noDefaultFeatures !== undefined) {
    sentences.push(`Default features turned ${choice.noDefaultFeatures ? 'off' : 'on'}.`);
  }
  if (choice.all) {
    return [...sentences, 'All features enabled'].join(' ');
  }

  const isStillOn = ({ pkg, feature }) =>
    catalog.getEnabled(selection, pkg, noDefaultFeatures).has(feature);
  const add = (label, entries) => {
    if (entries.length > 0) {
      sentences.push(`${label} ${summarize(entries)}.`);
    }
  };
  add('Enabled', choice.enabled);
  add('Disabled', choice.disabled.filter((entry) => !isStillOn(entry)));
  add('Still on because of other features:', choice.disabled.filter(isStillOn));
  return sentences.join(' ') || 'Features updated';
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
 * @param {import('../features/catalog').FeatureCatalog} catalog
 * @param {import('../features/catalog').Selection} selection
 * @param {boolean} noDefaultFeatures
 * @param {() => Promise<void>} selectTarget - Runs when the user clicks the build target button
 * @returns {Promise<Choice | undefined>} Nothing if the user cancelled or changed nothing
 */
function showFeaturePicker(catalog, selection, noDefaultFeatures, selectTarget) {
  const items = buildItems(catalog, selection, noDefaultFeatures);
  const initial = items.filter((item) => item.picked);
  return openPicker(items, initial, selectTarget);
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

/**
 * @typedef {vscode.QuickPickItem & { target?: string }} TargetItem
 */

/**
 * @param {string[]} installed
 * @param {string | undefined} current - Nothing if cargo decides
 * @returns {TargetItem[]}
 */
function buildTargetItems(installed, current) {
  const targets = current && !installed.includes(current) ? [current, ...installed] : installed;
  const describe = (target) =>
    [target === current ? 'Current' : '', installed.includes(target) ? '' : 'Not installed']
      .filter(Boolean)
      .join(' · ');
  return [
    {
      label: 'Default',
      description: current ? '' : 'Current',
      detail: 'This computer, unless the Cargo configuration names another target',
    },
    { label: 'Targets', kind: vscode.QuickPickItemKind.Separator },
    ...targets.map((target) => ({ label: target, description: describe(target), target })),
  ];
}

/**
 * Lets the user choose the build target and saves it.
 *
 * @param {import('../cargo/projects').ProjectStore} store
 * @param {(message: string) => void} log
 */
async function pickTarget(store, log) {
  await store.queue;
  // rust-analyzer has one build target for everything that is open, so any project will do.
  const [projectDir] = store.projects.keys();
  if (!projectDir) {
    vscode.window.showInformationMessage('No Cargo project found');
    return;
  }

  const installed = await listInstalledTargets(projectDir, {
    workspaceFolders: (vscode.workspace.workspaceFolders || []).map(({ uri }) => uri.fsPath),
    log,
  });
  const current = getTarget();
  const choice = await vscode.window.showQuickPick(buildTargetItems(installed, current), {
    title: 'Build Target',
    placeHolder: 'Add more targets with "rustup target add"',
  });
  if (choice && choice.target !== current) {
    await setTarget(choice.target);
  }
}

module.exports = {
  applyChoice,
  buildItems,
  buildTargetItems,
  describeChoice,
  pickFeatures,
  pickTarget,
  syncAllItem,
  toChoice,
};
