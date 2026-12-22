const vscode = require('vscode');

const { FEATURES_SETTING, getSelection, setSelection } = require('./src/config');
const {
  TOGGLE_LINE_COMMAND,
  FeatureDecorations,
  registerFeatureCodeLenses,
} = require('./src/decorations');
const { ProjectStore } = require('./src/projects');

const TOGGLE_FEATURE_COMMAND = 'rust-feature.toggleFeature';
const REFRESH_DELAY_MS = 300;

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  const output = vscode.window.createOutputChannel('Rust Feature Toggler', { log: true });
  const store = new ProjectStore((message) => output.info(message));
  const decorations = new FeatureDecorations(store);
  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBarItem.command = TOGGLE_FEATURE_COMMAND;
  statusBarItem.text = '$(loading~spin) Loading features';
  statusBarItem.show();

  const render = () => {
    updateStatusBarItem(statusBarItem, store);
    decorations.draw();
  };
  const refreshSoon = debounce(() => store.refresh(), REFRESH_DELAY_MS);

  // Changes run one at a time, so quick clicks do not overwrite each other's result.
  let pending = Promise.resolve(true);
  const applyChange = (change) => {
    pending = pending
      .then(() => changeSelection(store, change))
      .then(() => true)
      .catch((error) => {
        showError(output, 'Could not change the feature', error);
        return false;
      });
    return pending;
  };

  const manifestWatcher = vscode.workspace.createFileSystemWatcher('**/Cargo.toml');

  context.subscriptions.push(
    output,
    store,
    decorations,
    statusBarItem,
    manifestWatcher,
    refreshSoon,
    store.onDidChange(render),
    manifestWatcher.onDidChange(refreshSoon),
    manifestWatcher.onDidCreate(refreshSoon),
    manifestWatcher.onDidDelete(refreshSoon),
    vscode.workspace.onDidChangeWorkspaceFolders(refreshSoon),
    vscode.window.onDidChangeVisibleTextEditors(() => decorations.draw()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(FEATURES_SETTING)) {
        render();
      }
    }),
    registerFeatureCodeLenses(store),
    vscode.commands.registerCommand(TOGGLE_FEATURE_COMMAND, () =>
      pickFeature(store, output, applyChange)
    ),
    vscode.commands.registerCommand(TOGGLE_LINE_COMMAND, (manifestPath, feature) =>
      applyChange((catalog, selection) => {
        const pkg = catalog.findPackage(manifestPath);
        if (!pkg) {
          return selection;
        }
        return catalog.isEnabled(selection, pkg, feature)
          ? catalog.disable(selection, pkg, feature)
          : catalog.enable(selection, pkg, feature);
      })
    )
  );

  store.refresh();
}

/**
 * Lets the user pick a feature and toggles it.
 *
 * @param {ProjectStore} store
 * @param {vscode.LogOutputChannel} output
 * @param {(change: SelectionChange) => Promise<boolean>} applyChange - Resolves to whether it was saved
 */
async function pickFeature(store, output, applyChange) {
  await store.queue;
  if (store.error) {
    // The problem may have been fixed outside the editor, for example by installing Rust.
    await store.refresh();
  }
  if (store.error) {
    showError(output, 'Could not read the project features', store.error);
  }

  const items = buildFeatureList(store.catalog, getSelection());
  if (items.length === 0) {
    if (!store.error) {
      vscode.window.showInformationMessage('No features found');
    }
    return;
  }

  const item = await vscode.window.showQuickPick(items, { placeHolder: 'Select a feature' });
  if (item && (await applyChange(item.change))) {
    vscode.window.showInformationMessage(item.message);
  }
}

/**
 * @callback SelectionChange
 * @param {import('./src/features').FeatureCatalog} catalog
 * @param {import('./src/features').Selection} selection
 * @returns {import('./src/features').Selection}
 */

/**
 * Builds the QuickPick items for the given features.
 *
 * @param {import('./src/features').FeatureCatalog} catalog
 * @param {import('./src/features').Selection} selection
 * @returns {(vscode.QuickPickItem & { change: SelectionChange, message: string })[]}
 */
function buildFeatureList(catalog, selection) {
  const allEnabled = selection === 'all';
  const features = catalog.list().map(({ id, pkg, feature }) => {
    const enabled = catalog.isEnabled(selection, pkg, feature);
    return {
      label: `${enabled ? '$(check)' : '$(circle-slash)'} ${id}`,
      description: enabled ? 'Enabled' : 'Disabled',
      message: `Feature ${id} ${enabled ? 'disabled' : 'enabled'}`,
      change: (_catalog, current) =>
        enabled ? catalog.disable(current, pkg, feature) : catalog.enable(current, pkg, feature),
    };
  });
  if (features.length === 0 && !allEnabled) {
    return [];
  }

  return [
    {
      label: `${allEnabled ? '$(check)' : '$(circle-slash)'} all`,
      description: allEnabled ? 'All features enabled' : 'Enable all features',
      message: `All features ${allEnabled ? 'disabled' : 'enabled'}`,
      change: () => (allEnabled ? [] : 'all'),
    },
    ...features,
  ];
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
  const selection = getSelection();

  if (store.error) {
    statusBarItem.text = '$(warning) Rust Features';
    statusBarItem.tooltip = `Could not read the project features\n${store.error.message}`;
  } else if (selection === 'all') {
    statusBarItem.text = '$(gear) All Features Active';
    statusBarItem.tooltip = 'All features are currently activated.';
  } else if (store.catalog.list().length === 0) {
    statusBarItem.text = 'No features found';
    statusBarItem.tooltip = 'No features available to activate.';
  } else {
    statusBarItem.text = '$(gear) Toggle Feature';
    statusBarItem.tooltip = ['Enabled Features', ...selection.map((id) => `[✓] ${id}`)].join('\n');
  }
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

module.exports = {
  activate,
  buildFeatureList,
};
