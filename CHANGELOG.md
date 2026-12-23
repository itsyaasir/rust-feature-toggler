# Change Log

All notable changes to the "rust-feature-toggler" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [0.9.1] - 2026-12-23

### Changed

- New demo in the README, which also shows the feature list, `Cargo.toml` and build targets.

## [0.9.0] - 2026-12-23

### Added

- Choose several features at once. In a workspace they are grouped by crate, and the same feature can be on in one crate and off in another.
- "Default features" in the feature list, which turns cargo's default features on or off.
- The state of each feature above Rust code that checks it, such as `#[cfg(feature = "tls")]`. Click it to toggle the feature.
- "Enable Feature" and "Disable Feature" when you right-click a line number in `Cargo.toml`.
- "Select Build Target", which sets the target rust-analyzer checks your code for.
- The number of chosen features and the build target in the status bar.
- Settings to hide the status bar item (`rustFeatureToggle.statusBar`) and the feature state in Rust code (`rustFeatureToggle.rustCodeLens`), each with a command to switch it.

### Changed

- Features are now read with `cargo metadata`, so cargo must be installed.
- The rust-analyzer extension is now installed together with this one, because it applies the features you choose.
- The extension now only runs in trusted workspaces, because it runs cargo.
- Features turned on by another feature, including `default`, now show as enabled and say why.
- The text above each feature in `Cargo.toml` now shows its state instead of "Toggle feature".
- rust-analyzer is no longer restarted after each change, since it picks up new settings by itself.

### Removed

- The checkbox icons next to the line numbers in `Cargo.toml`. The text above each feature shows the same state.

### Fixed

- Entries in `rust-analyzer.cargo.features` that the extension doesn't recognise, such as `serde/derive`, are kept.
- Turning off one feature while all features are on keeps the others on.
- Features with the same name in different crates are saved as `crate/feature`, which cargo accepts, instead of `crate.feature`.
- While `Cargo.toml` is broken, for example during an edit, the extension keeps using the last features it could read.
- Projects in subfolders are found when the opened folder has no `Cargo.toml` itself.
- Entries that list several features, such as `"json tls"`, are read as separate features.
- Entries that older versions saved as `path/to/crate.feature`, which cargo rejects, are removed with the next change.
- When a project's last feature is gone, the extension offers to remove it from the settings.

### Security

- The `toml` and `glob` packages, which have known vulnerabilities, are no longer part of the extension.

## [0.0.8] - 2024-04-24

### Fixed

- Bug fixes for improved stability.

### Changed

- Refactored internal mechanisms for faster performance and efficiency.

## [0.0.7] - 2023-10-02

### Added

- Implemented a new feature toggle `all` allowing users to enable or disable features individually or enable all features at once.

### Fixed

- Fixed a bug where it couldn't parse features from both root and workspace `Cargo.toml` files.

### Changed

- Updated the status bar item tooltip to display more informative messages based on the state of the features.
- Enhanced the config to handle the all feature properly when updating or retrieving the feature list.
- Refactored the status bar to display a message indicating that all features are active when the all feature is activated.
- Optimized the extension to avoid redundant commands and improve performance.

## [0.0.x] - 2023-09-20

- Initial release of rust-feature-toggler
