# Rust Feature Toggle VSCode Extension

## Overview

The "Rust Feature Toggle" is a Visual Studio Code extension designed to enhance the workflow of Rust developers by providing an easy way to toggle feature flags directly from the VSCode interface. Utilizing the status bar and command palette, you can quickly enable or disable features in your Rust project.

## Demo

https://github.com/itsyaasir/rust-feature-toggle/assets/7762687/5a82326a-08a7-44cb-93bd-af8dc9b7ed19

## Installation

### From Visual Studio Marketplace

1. Open Visual Studio Code
2. Click on the Extensions icon in the Activity Bar on the side of the window
3. Search for "Rust Feature Toggle"
4. Click Install
5. Reload VSCode

### From Open VSX Registry

1. Open Visual Studio Code
2. Click on the Extensions icon in the Activity Bar on the side of the window
3. Click on the "More Actions" menu (three dots) and select "Install from VSIX..."
4. Paste the following URL: `https://open-vsx.org/api/itsyaasir/rust-feature-toggler/latest`
5. Click Install
6. Reload VSCode

### From Source

#### Prerequisites

- [Node.js](https://nodejs.org/en/)
- [Yarn](https://yarnpkg.com/)
- [VSCE](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#vsce)

Note: You need to install the vsce package globally: `npm install -g vsce`

#### Steps

1. Clone the repository: `git clone https://github.com/itsyaasir/rust-feature-toggle.git`
2. Navigate to the extension directory: `cd rust-feature-toggle`
3. Install dependencies: `yarn`
4. Build the extension: `vsce package`
5. Install the extension: `code --install-extension rust-feature-toggle-x.x.x.vsix`
6. Reload VSCode
7. Run the command `Rust Feature Toggle` in the Command Palette to activate the extension

## Features

- Toggle features from the status bar: Click on the feature name in the status bar to toggle it on or off
- Toggle features from the command palette: Open the command palette (Ctrl+Shift+P) and search for "Rust Feature Toggle" to select and toggle features
- Quick pick list of features to toggle: When running the "Rust Feature Toggle" command, a quick pick list of available features is displayed for easy selection
- Feature state in the editor: Each feature in `Cargo.toml`, and the Rust code that checks it, shows above the line whether it is enabled. Click the text to toggle the feature, or right-click its line number in `Cargo.toml`
- Feature count: The status bar shows how many features you have enabled, and the build target if you chose one
- Build target: Run "Rust Feature Toggler: Select Build Target", use the link shown when you hover over the status bar item, or click the target button in the feature list, to choose which installed target rust-analyzer checks your code for

## Usage

1. Open a Rust project in Visual Studio Code
2. The extension will automatically detect feature flags in your Rust code
3. Click on a feature name in the status bar to toggle it on or off
4. Alternatively, open the command palette (Ctrl+Shift+P) and search for "Rust Feature Toggle" to select and toggle features
5. The state shown above each feature updates as you make changes

## Configuration

The extension provides the following configuration options:

- `rustFeatureToggle.statusBar`: Enable or disable the feature toggle status bar item (default: `true`)
- `rustFeatureToggle.rustCodeLens`: Show or hide the feature state above Rust code such as `#[cfg(feature = "tls")]` (default: `true`)

Each one also has a toggle command in the Command Palette: search for "Rust Feature Toggler".

To modify these settings:

1. Open the Settings editor in Visual Studio Code (File > Preferences > Settings)
2. Search for "Rust Feature Toggle"
3. Update the desired configuration options

## Contributing

Contributions are welcome! If you encounter any issues, have suggestions for improvements, or would like to add new features, please open an issue or submit a pull request on the [GitHub repository](https://github.com/itsyaasir/rust-feature-toggle).

## License

This project is licensed under the [MIT License](LICENSE).
