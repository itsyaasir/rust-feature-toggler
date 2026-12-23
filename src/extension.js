const vscode = require('vscode');
const { ProjectStore } = require('./cargo/projects');
const {
  DISABLE_ON_LINE_COMMAND,
  ENABLE_ON_LINE_COMMAND,
  PICK_FEATURES_COMMAND,
  SELECT_TARGET_COMMAND,
  TOGGLE_FEATURE_COMMAND,
  TOGGLE_RUST_CODE_LENS_COMMAND,
  TOGGLE_STATUS_BAR_COMMAND,
  RUST_CODE_LENS_SETTING,
  STATUS_BAR_SETTING,
  WATCHED_SETTINGS,
  toggleShown,
} = require('./config');
const { FeatureChanges } = require('./features/changes');
const { isCargoToml } = require('./features/locations');
const { registerCodeLenses, updateLineMenu } = require('./ui/editor');
const { pickFeatures, pickTarget } = require('./ui/pickers');
const { FeatureStatusBar } = require('./ui/status-bar');

const REFRESH_DELAY_MS = 300;

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  const output = vscode.window.createOutputChannel('Rust Feature Toggler', { log: true });
  const store = new ProjectStore((message) => output.info(message));
  const statusBar = new FeatureStatusBar();
  const stateEmitter = new vscode.EventEmitter();

  const render = () => {
    statusBar.render(store);
    updateLineMenu(store.catalog);
    stateEmitter.fire();
  };

  context.subscriptions.push(
    output,
    store,
    statusBar,
    stateEmitter,
    store.onDidChange(render),
    registerCodeLenses(store, stateEmitter.event),
    watchProjects(store),
    watchEditors(store),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (WATCHED_SETTINGS.some((setting) => event.affectsConfiguration(setting))) {
        render();
      }
    }),
    registerCommands(store, output)
  );

  store.refresh();
}

/**
 * Reloads the projects when a Cargo.toml or the opened folders change.
 *
 * @param {ProjectStore} store
 * @returns {vscode.Disposable}
 */
function watchProjects(store) {
  const refreshSoon = debounce(() => store.refresh(), REFRESH_DELAY_MS);
  const onManifestChange = ({ fsPath }) => {
    if (!store.isBuildOutput(fsPath)) {
      refreshSoon();
    }
  };
  const manifests = vscode.workspace.createFileSystemWatcher('**/Cargo.toml');
  // When a whole folder is deleted or moved, VS Code reports the folder but not the files in it.
  const deletions = vscode.workspace.createFileSystemWatcher('**', true, true);
  return vscode.Disposable.from(
    refreshSoon,
    manifests,
    manifests.onDidChange(onManifestChange),
    manifests.onDidCreate(onManifestChange),
    manifests.onDidDelete(onManifestChange),
    deletions,
    deletions.onDidDelete(({ fsPath }) => {
      if (store.isUsed(fsPath)) {
        refreshSoon();
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(refreshSoon)
  );
}

/**
 * Keeps the line number menu in step with the active editor.
 *
 * @param {ProjectStore} store
 * @returns {vscode.Disposable}
 */
function watchEditors(store) {
  return vscode.Disposable.from(
    vscode.window.onDidChangeActiveTextEditor(() => updateLineMenu(store.catalog)),
    vscode.workspace.onDidChangeTextDocument(({ contentChanges, document }) => {
      if (contentChanges.length > 0 && isCargoToml(document)) {
        updateLineMenu(store.catalog);
      }
    })
  );
}

/**
 * @param {ProjectStore} store
 * @param {vscode.LogOutputChannel} output
 * @returns {vscode.Disposable}
 */
function registerCommands(store, output) {
  // Does not wait for the message, which can stay open while other work depends on the caller.
  const reportError = (summary, error) => {
    showError(output, `${summary}: ${error.message}`);
  };
  const changes = new FeatureChanges(store, reportError);
  const toggleSetting = (setting) => () =>
    toggleShown(setting).catch((error) => reportError('Could not change the setting', error));

  const commands = {
    [PICK_FEATURES_COMMAND]: () => pickFeatures(store, changes, reportError),
    [SELECT_TARGET_COMMAND]: () =>
      pickTarget(store).catch((error) => reportError('Could not change the build target', error)),
    [TOGGLE_FEATURE_COMMAND]: (manifestPath, feature) => changes.setFeature(manifestPath, feature),
    [ENABLE_ON_LINE_COMMAND]: (target) => changes.setFeatureOnLine(target, true),
    [DISABLE_ON_LINE_COMMAND]: (target) => changes.setFeatureOnLine(target, false),
    [TOGGLE_STATUS_BAR_COMMAND]: toggleSetting(STATUS_BAR_SETTING),
    [TOGGLE_RUST_CODE_LENS_COMMAND]: toggleSetting(RUST_CODE_LENS_SETTING),
  };
  return vscode.Disposable.from(
    ...Object.entries(commands).map(([id, handler]) => vscode.commands.registerCommand(id, handler))
  );
}

/**
 * Logs an error and shows it with a button that opens the log.
 *
 * @param {vscode.LogOutputChannel} output
 * @param {string} message
 */
async function showError(output, message) {
  output.error(message);
  const choice = await vscode.window.showErrorMessage(message, 'Show Log');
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
