const vscode = require('vscode');

const { ConfigManager, updateConfig } = require('./src/config');
const { getCargoTomlPath, parseCargoToml, extractParsedCargoToml } = require('./src/toml-parser');
const { drawDecorations, registerDecorationClickHandler } = require('./src/decorations');

const TOGGLE_FEATURE_COMMAND = 'rust-feature.toggleFeature';

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  console.log('Congratulations, your extension "🚀 rust-feature-toggler" is now active!');

  const statusBarItem = createStatusBarItem();

  drawDecorations();
  registerDecorationClickHandler();

  let disposable = vscode.commands.registerCommand(TOGGLE_FEATURE_COMMAND, toggleFeature);

  const watchers = setupWatchers(statusBarItem);

  disposable = vscode.Disposable.from(disposable, ...watchers);
  context.subscriptions.push(disposable);
}

/** StatusBar item */
function createStatusBarItem() {
  const statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );
  statusBarItem.command = TOGGLE_FEATURE_COMMAND;
  updateStatusBarItem(statusBarItem);
  statusBarItem.show();
  return statusBarItem;
}

/**
 * Toggle feature
 */
/**
 * Toggles a feature in the Rust project.
 * @returns {Promise<void>} A Promise that resolves when the feature has been toggled.
 */
async function toggleFeature() {
  try {
    const config = new ConfigManager();
    const cargoTomlPath = getCargoTomlPath();
    const parsed = parseCargoToml(cargoTomlPath);
    const features = extractParsedCargoToml(parsed);

    if (Object.keys(features).length === 0 && !config.checkFeature('all')) {
      vscode.window.showInformationMessage('No features found');
      return;
    }

    const featureList = buildFeatureList(config, features);
    const selectedFeature = await vscode.window.showQuickPick(featureList, {
      placeHolder: 'Select a feature',
    });

    if (selectedFeature) {
      handleSelectedFeature(config, selectedFeature);
      await vscode.commands.executeCommand('rust-analyzer.restartServer');
    }
  } catch (error) {
    console.error('Error toggling feature:', error);
    vscode.window.showErrorMessage(
      `An error occurred while toggling the feature: ${error.message}. Please check the console for more details.`
    );
  }
}

/**
 * Builds a list of features suitable for QuickPick based on the given configuration and feature object.
 *
 * @param { ConfigManager } config - The configuration object.
 * @param {Object} features - The feature object containing feature names and potentially descriptions.
 * @returns {Array<vscode.QuickPickItem>} An array of QuickPick items representing the features.
 */
function buildFeatureList(config, features) {
  const allEnabled = config.checkFeature('all');
  const allItem = {
      label: `${allEnabled ? '$(check)' : '$(circle-slash)'} all`,
      description: allEnabled ? 'All features enabled' : 'Enable all features',
      // We use a property to easily identify this special item later if needed
      isAllOption: true 
  };

  const featureItems = Object.keys(features).map((feature) => {
    const isEnabled = config.checkFeature(feature);
    return {
        label: `${isEnabled ? '$(check)' : '$(circle-slash)'} ${feature}`,
        description: isEnabled ? 'Enabled' : 'Disabled',
        // Placeholder for a real description, maybe from the features object itself?
        // detail: features[feature]?.description || `Toggle the ${feature} feature` 
        featureName: feature // Store the feature name for easier handling later
    };
  });

  return [allItem, ...featureItems];
}

/**
 * Handles the selected feature based on the configuration and displays a message to the user.
 * @param { ConfigManager } config - The configuration object.
 * @param {vscode.QuickPickItem & { featureName?: string, isAllOption?: boolean }} selectedFeature - The selected QuickPick item.
 * @returns {void}
 */
function handleSelectedFeature(config, selectedFeature) {
  // Check if it's the 'all' option
  if (selectedFeature.isAllOption) { 
    // Check if 'all' is currently enabled (based on the icon in the label)
    if (selectedFeature.label.startsWith('$(check)')) {
      config.removeFeature('all');
      vscode.window.showInformationMessage('All features disabled');
    } else {
      config.addFeature('all');
      vscode.window.showInformationMessage('All features enabled');
    }
    return;
  }

  // Handle individual features
  const featureName = selectedFeature.featureName;
  if (!featureName) {
    console.error('Selected feature item missing featureName property:', selectedFeature);
    vscode.window.showErrorMessage('Internal error: Could not identify the selected feature.');
    return;
  }

  // Check if the feature is currently enabled (based on the icon)
  if (selectedFeature.label.startsWith('$(check)')) {
    config.removeFeature(featureName);
    vscode.window.showInformationMessage(`Feature ${featureName} disabled`);
  } else {
    config.addFeature(featureName);
    vscode.window.showInformationMessage(`Feature ${featureName} enabled`);
  }
}

/**
 * Update status bar item
 * @param {vscode.StatusBarItem} statusBarItem
 * @returns {void}
 */
function updateStatusBarItem(statusBarItem) {
  const config = new ConfigManager();
  const cargoTomlPath = getCargoTomlPath();
  const parsed = parseCargoToml(cargoTomlPath);
  const features = extractParsedCargoToml(parsed);

  const featureListFromSettings = config.featureSet;

  if (featureListFromSettings.has('all')) {
    statusBarItem.text = '$(gear) All Features Active';
    statusBarItem.tooltip = 'All features are currently activated.';
    return;
  }

  if (Object.keys(features).length === 0) {
    statusBarItem.text = 'No features found';
    statusBarItem.tooltip = 'No features available to activate.';
  } else {
    statusBarItem.text = '$(gear) Toggle Feature';
    statusBarItem.tooltip = `Enabled Features\n${Array.from(featureListFromSettings)
      .map((/** @type {string} */ feature) => `[✓] ${feature}`)
      .join('\n')}`;
  }
}

/**
 * Setup watchers
 * @param {vscode.StatusBarItem} statusBarItem
 */
function setupWatchers(statusBarItem) {

  const debouncedDrawDecorations = debounce(drawDecorations, 300);
  const debouncedUpdateExtension = debounce(updateStatusBarItem, 300);

  const updateExtension = () => {
    debouncedUpdateExtension(statusBarItem);
    debouncedDrawDecorations();
  };



  const fileWatcherCallback = (
    /** @type {vscode.GlobPattern} */ pattern,
    /** @type {{ (): void; }} */ callback
  ) => {
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    watcher.onDidChange(callback);
    watcher.onDidCreate(callback);
    watcher.onDidDelete(callback);
    return watcher;
  };

  const fileWatchers = [
    fileWatcherCallback('**/Cargo.toml', updateExtension),
    fileWatcherCallback('**/.git/HEAD', updateExtension),
  ];

  const editorWatchers = [
    vscode.window.onDidChangeActiveTextEditor(updateExtension),
    vscode.workspace.onDidSaveTextDocument(updateExtension),
  ];

  const configWatcher = vscode.workspace.onDidChangeConfiguration(() => {
    updateConfig();
    debouncedUpdateExtension(statusBarItem);
    debouncedDrawDecorations();
  });

  return [statusBarItem, ...fileWatchers, ...editorWatchers, configWatcher];
}

function deactivate() {
  console.log('Your extension "rust-feature-toggler" is now deactivated!');
  updateConfig();
}

/**
 * Creates a debounced version of a function.
 * @param {Function} func - The function to debounce.
 * @param {number} delay - The delay in milliseconds.
 * @returns {Function} A debounced function.
 */
const debounce = (func, delay) => {
  let timeoutId;
  return (...args) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => func(...args), delay);
  };
};

module.exports = {
  activate,
  deactivate,
};
