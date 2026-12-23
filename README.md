# Rust Feature Toggle VSCode Extension

## Overview

Turn Cargo features on and off for the code you see in VS Code. The extension reads the features of your project from cargo and saves your choice to the workspace settings of [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer), which then analyses your code with those features.

## Demo

[![Turning Cargo features on and off from Rust code, the feature list and Cargo.toml, then switching the build target](demo/demo.webp)](demo/demo.mp4)

Click the demo to open the full-quality video.

## Requirements

- [Rust](https://rustup.rs), since the extension runs `cargo metadata` to read your features
- The rust-analyzer extension, which applies the features you choose. VS Code installs it together with this extension.
- A [trusted workspace](https://code.visualstudio.com/docs/editor/workspace-trust), because running cargo can run a toolchain chosen by the project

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

- [Node.js](https://nodejs.org/en/) 24.5 or newer
- [Yarn](https://yarnpkg.com/)
- [VSCE](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#vsce)

Note: You need to install the vsce package globally: `npm install -g @vscode/vsce`

#### Steps

1. Clone the repository: `git clone https://github.com/itsyaasir/rust-feature-toggler.git`
2. Navigate to the extension directory: `cd rust-feature-toggler`
3. Install dependencies: `yarn`
4. Build the extension: `yarn package`
5. Install the extension: `code --install-extension rust-feature-toggler-x.x.x.vsix`
6. Reload VSCode

## Features

### Choose features

Click the status bar item, or run **Rust Feature Toggler: Toggle Feature** from the Command Palette. Tick as many features as you like and confirm once.

- In a workspace, features are grouped by crate, and each crate's features can be changed separately.
- **All features** also includes features you add later.
- **Default features** turns cargo's default features on or off.
- Features turned on by another feature say so, for example `Enabled through default`.

### See and toggle features in your code

The state of each feature is shown above its line in `Cargo.toml`, and above Rust code that checks it, such as `#[cfg(feature = "tls")]` or `cfg!(feature = "tls")`. Click the text to toggle the feature. In `Cargo.toml` you can also right-click the line number.

A feature that is on because of another feature can't be clicked. Turn off the feature that enables it instead.

### Choose a build target

Choose which installed target rust-analyzer checks your code for, for example to work on code behind `#[cfg(target_arch = "wasm32")]`. You can open the list in three ways:

- Run **Rust Feature Toggler: Select Build Target**
- Hover over the status bar item and click **Change build target**
- Click the target button at the top of the feature list

Add more targets with `rustup target add`.

### Status bar

Shows how many features you have chosen, and the build target if you chose one.

## Configuration

| Setting | Default | Description |
| --- | --- | --- |
| `rustFeatureToggle.statusBar` | `true` | Show the status bar item |
| `rustFeatureToggle.rustCodeLens` | `true` | Show the state of features above Rust code |

Both can also be switched from the Command Palette: search for "Rust Feature Toggler".

Your choices are saved in the workspace settings as `rust-analyzer.cargo.features`, `rust-analyzer.cargo.noDefaultFeatures` and `rust-analyzer.cargo.target`.

## Known limits

- A feature that is only turned on by another crate can show as disabled.
- Separate projects opened in one window share the same settings, because rust-analyzer has one list of features and one build target. The extension asks before it saves a feature that makes cargo fail in another open project.

## Contributing

Contributions are welcome! If you encounter any issues, have suggestions for improvements, or would like to add new features, please open an issue or submit a pull request on the [GitHub repository](https://github.com/itsyaasir/rust-feature-toggler).

## License

This project is licensed under the [MIT License](LICENSE).
