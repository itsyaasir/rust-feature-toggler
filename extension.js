const vscode = require('vscode');

const {
  FEATURES_SETTING,
  NO_DEFAULT_FEATURES_SETTING,
  RUST_CODE_LENS_SETTING,
  STATUS_BAR_SETTING,
  TARGET_SETTING,
  getNoDefaultFeatures,
  getSelection,
  getTarget,
  isShown,
  setNoDefaultFeatures,
  setSelection,
  setTarget,
  toggleShown,
} = require('./src/config');
const {
  DISABLE_ON_LINE_COMMAND,
  ENABLE_ON_LINE_COMMAND,
  TOGGLE_LINE_COMMAND,
  getCurrentFeatures,
  isCargoToml,
  registerFeatureCodeLenses,
  updateLineMenu,
} = require('./src/decorations');
const { applyChoice, describeChoice, showFeaturePicker } = require('./src/picker');
const { ProjectStore } = require('./src/projects');
const { showTargetPicker } = require('./src/targets');

const TOGGLE_FEATURE_COMMAND = 'rust-feature.toggleFeature';
const SELECT_TARGET_COMMAND = 'rust-feature-toggler.selectTarget';
const TOGGLE_SETTING_COMMANDS = {
  'rust-feature-toggler.toggleStatusBar': STATUS_BAR_SETTING,
  'rust-feature-toggler.toggleRustCodeLens': RUST_CODE_LENS_SETTING,
};
const REFRESH_DELAY_MS = 300;
const WATCHED_SETTINGS = [
  FEATURES_SETTING,
  NO_DEFAULT_FEATURES_SETTING,
  TARGET_SETTING,
  STATUS_BAR_SETTING,
  RUST_CODE_LENS_SETTING,
];

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  const output = vscode.window.createOutputChannel('Rust Feature Toggler', { log: true });
  const store = new ProjectStore((message) => output.info(message));
  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBarItem.command = TOGGLE_FEATURE_COMMAND;
  statusBarItem.text = '$(loading~spin) Loading features';
  if (isShown(STATUS_BAR_SETTING)) {
    statusBarItem.show();
  }

  const stateEmitter = new vscode.EventEmitter();

  const render = () => {
    updateStatusBarItem(statusBarItem, store);
    updateLineMenu(store);
    stateEmitter.fire();
  };
  const refreshSoon = debounce(() => store.refresh(), REFRESH_DELAY_MS);

  // Changes run one at a time, so quick clicks do not overwrite each other's result.
  let pending = Promise.resolve(true);
  const applyChange = (change, noDefaultFeatures) => {
    pending = pending
      .then(() => changeSelection(store, change))
      .then(() =>
        noDefaultFeatures === undefined ? undefined : setNoDefaultFeatures(noDefaultFeatures)
      )
      .then(() => true)
      .catch((error) => {
        showError(output, 'Could not change the feature', error);
        return false;
      });
    return pending;
  };

  /**
   * @param {string} manifestPath
   * @param {string} feature
   * @param {boolean} [enable] - Toggles the feature if left out
   */
  const changeFeature = (manifestPath, feature, enable) =>
    applyChange((catalog, selection) => {
      const pkg = catalog.findPackage(manifestPath);
      if (!pkg) {
        return selection;
      }
      const shouldEnable =
        enable === undefined ? !catalog.isSelected(selection, pkg, feature) : enable;
      return shouldEnable
        ? catalog.enable(selection, pkg, feature)
        : catalog.disable(selection, pkg, feature);
    });

  /**
   * Handles the line number menu. The line is looked up again because the menu may be out of date.
   * @param {boolean} enable
   */
  const changeOnLine = (enable) => async (target) => {
    if (!target || !target.uri) {
      return;
    }
    const document = await vscode.workspace.openTextDocument(target.uri);
    const declared = getCurrentFeatures(document, store).find(
      ({ range }) => range.start.line === target.lineNumber - 1
    );
    if (!declared) {
      return;
    }
    const { state } = declared;
    const applies = enable ? !state : Boolean(state && state.selected);
    if (applies) {
      await changeFeature(declared.pkg.manifestPath, declared.feature, enable);
    }
  };

  const selectTarget = () =>
    pickTarget(store, output).catch((error) => {
      // Not awaited, because the feature picker waits for this and the message can stay open.
      showError(output, 'Could not change the build target', error);
    });

  const manifestWatcher = vscode.workspace.createFileSystemWatcher('**/Cargo.toml');

  context.subscriptions.push(
    output,
    store,
    statusBarItem,
    stateEmitter,
    manifestWatcher,
    refreshSoon,
    store.onDidChange(render),
    manifestWatcher.onDidChange(refreshSoon),
    manifestWatcher.onDidCreate(refreshSoon),
    manifestWatcher.onDidDelete(refreshSoon),
    vscode.workspace.onDidChangeWorkspaceFolders(refreshSoon),
    vscode.window.onDidChangeActiveTextEditor(() => updateLineMenu(store)),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.contentChanges.length > 0 && isCargoToml(event.document)) {
        updateLineMenu(store);
      }
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (WATCHED_SETTINGS.some((setting) => event.affectsConfiguration(setting))) {
        render();
      }
    }),
    registerFeatureCodeLenses(store, stateEmitter.event),
    vscode.commands.registerCommand(TOGGLE_FEATURE_COMMAND, () =>
      pickFeatures(store, output, applyChange, selectTarget)
    ),
    vscode.commands.registerCommand(SELECT_TARGET_COMMAND, selectTarget),
    vscode.commands.registerCommand(TOGGLE_LINE_COMMAND, (manifestPath, feature) =>
      changeFeature(manifestPath, feature)
    ),
    ...Object.entries(TOGGLE_SETTING_COMMANDS).map(([command, setting]) =>
      vscode.commands.registerCommand(command, () =>
        toggleShown(setting).catch((error) =>
          showError(output, 'Could not change the setting', error)
        )
      )
    ),
    vscode.commands.registerCommand(ENABLE_ON_LINE_COMMAND, changeOnLine(true)),
    vscode.commands.registerCommand(DISABLE_ON_LINE_COMMAND, changeOnLine(false))
  );

  store.refresh();
}

/**
 * @callback SelectionChange
 * @param {import('./src/features').FeatureCatalog} catalog
 * @param {import('./src/features').Selection} selection
 * @returns {import('./src/features').Selection}
 */

/**
 * Lets the user choose features and saves the result.
 *
 * @param {ProjectStore} store
 * @param {vscode.LogOutputChannel} output
 * @param {(change: SelectionChange, noDefaultFeatures?: boolean) => Promise<boolean>} applyChange -
 *   Resolves to whether it was saved
 * @param {() => Promise<void>} selectTarget
 */
async function pickFeatures(store, output, applyChange, selectTarget) {
  await store.queue;
  if (store.error) {
    // The problem may have been fixed outside the editor, for example by installing Rust.
    await store.refresh();
  }
  if (store.error) {
    showError(output, 'Could not read the project features', store.error);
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
  const saved = await applyChange(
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
 * Lets the user choose the build target and saves it.
 *
 * @param {ProjectStore} store
 * @param {vscode.LogOutputChannel} output
 */
async function pickTarget(store, output) {
  await store.queue;
  const [projectDir] = store.projects.keys();
  if (!projectDir) {
    vscode.window.showInformationMessage('No Cargo project found');
    return;
  }
  const choice = await showTargetPicker(projectDir, getTarget(), {
    workspaceFolders: (vscode.workspace.workspaceFolders || []).map(({ uri }) => uri.fsPath),
    log: (message) => output.info(message),
  });
  if (choice) {
    await setTarget(choice.target);
  }
}

/**
 * Applies a change to the saved selection, dropping entries that would make cargo fail.
 *
 * @param {ProjectStore} store
 * @param {SelectionChange} change
 */
async function changeSelection(store, change) {
  const { catalog } = store;
  const current = getSelection();
  let next = change(catalog, current);
  if (next === current) {
    return;
  }

  // Without a complete picture of the project, an entry we do not know may still be valid.
  const unknown = store.error ? [] : catalog.findUnknown(next);
  if (unknown.length > 0 && next !== 'all') {
    next = next.filter((entry) => !unknown.includes(entry));
  }

  await setSelection(next);

  if (unknown.length > 0) {
    vscode.window.showInformationMessage(
      `Removed features that no longer exist: ${unknown.join(', ')}`
    );
  }
}

/**
 * @param {vscode.StatusBarItem} statusBarItem
 * @param {ProjectStore} store
 */
function updateStatusBarItem(statusBarItem, store) {
  if (!isShown(STATUS_BAR_SETTING)) {
    statusBarItem.hide();
    return;
  }
  statusBarItem.show();

  const selection = getSelection();

  if (store.error) {
    statusBarItem.text = '$(warning) Rust Features';
    statusBarItem.tooltip = `Could not read the project features\n${store.error.message}`;
  } else if (selection !== 'all' && store.catalog.list().length === 0) {
    statusBarItem.text = 'No features found';
    statusBarItem.tooltip = 'No features available to activate.';
  } else {
    const target = getTarget();
    // Only a target the user chose is shown, since it explains why other code is greyed out.
    statusBarItem.text = `$(gear) ${[describeCount(selection), target].filter(Boolean).join(' · ')}`;
    statusBarItem.tooltip = createTooltip(selection, target);
  }
}

/**
 * @param {import('./src/features').Selection} selection
 * @param {string | undefined} target
 */
function createTooltip(selection, target) {
  const tooltip = new vscode.MarkdownString();
  tooltip.isTrusted = { enabledCommands: [SELECT_TARGET_COMMAND] };
  // Names come from the project's settings, so they are added as text and never read as Markdown.
  if (selection === 'all') {
    tooltip.appendMarkdown('All features are enabled');
  } else if (selection.length === 0) {
    tooltip.appendMarkdown('No features chosen');
  } else {
    tooltip.appendMarkdown('Enabled features');
    selection.forEach((id) => tooltip.appendMarkdown('\n- ').appendText(id));
  }
  tooltip.appendMarkdown('\n\nBuild target: ').appendText(target || 'default');
  tooltip.appendMarkdown(`\n\n[Change build target](command:${SELECT_TARGET_COMMAND})`);
  return tooltip;
}

/**
 * @param {import('./src/features').Selection} selection
 */
function describeCount(selection) {
  if (selection === 'all') {
    return 'All Features Active';
  }
  if (selection.length === 0) {
    return 'Toggle Feature';
  }
  return selection.length === 1 ? '1 feature' : `${selection.length} features`;
}

/**
 * @param {vscode.LogOutputChannel} output
 * @param {string} summary
 * @param {Error} error
 */
async function showError(output, summary, error) {
  output.error(`${summary}: ${error.message}`);
  const choice = await vscode.window.showErrorMessage(`${summary}: ${error.message}`, 'Show Log');
  if (choice) {
    output.show();
  }
}

/**
 * Creates a debounced version of a function. Disposing it cancels a waiting call.
 *
 * @param {() => void} func
 * @param {number} delay - The delay in milliseconds.
 */
function debounce(func, delay) {
  let timeoutId;
  const debounced = () => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(func, delay);
  };
  debounced.dispose = () => clearTimeout(timeoutId);
  return debounced;
}

module.exports = { activate };
