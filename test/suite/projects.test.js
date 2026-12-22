const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sinon = require('sinon');
const vscode = require('vscode');
const { ProjectStore } = require('../../src/projects');

suite('ProjectStore', function () {
  this.timeout(60000);
  let root;
  let store;

  setup(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rust-feature-toggler-')));
    sinon
      .stub(vscode.workspace, 'workspaceFolders')
      .value([{ uri: vscode.Uri.file(root), name: 'project', index: 0 }]);
    store = new ProjectStore(() => {});
  });

  teardown(() => {
    sinon.restore();
    store.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const write = (file, contents) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), contents);
  };

  const writeCrate = (dir, name, features) => {
    write(
      path.join(dir, 'Cargo.toml'),
      `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n\n[features]\n${features}\n`
    );
    write(path.join(dir, 'src/lib.rs'), '');
  };

  const ids = () => store.catalog.list().map((entry) => entry.id);

  test('loads a workspace', async () => {
    write('Cargo.toml', '[workspace]\nresolver = "2"\nmembers = ["crates/*"]\n');
    writeCrate('crates/a', 'crate-a', 'tls = []');
    writeCrate('crates/b', 'crate-b', 'tls = []');
    await store.refresh();
    assert.strictEqual(store.error, undefined);
    assert.deepStrictEqual(ids().sort(), ['crate-a/tls', 'crate-b/tls']);
  });

  test('loads projects in subfolders when the opened folder has no Cargo.toml', async () => {
    writeCrate('one', 'one', 'json = []');
    writeCrate('two', 'two', 'tls = []');
    await store.refresh();
    assert.strictEqual(store.error, undefined);
    assert.deepStrictEqual(ids().sort(), ['one/json', 'two/tls']);
  });

  test('has no features or error without a Cargo project', async () => {
    await store.refresh();
    assert.strictEqual(store.error, undefined);
    assert.deepStrictEqual(ids(), []);
  });

  test('keeps the last good result while Cargo.toml is broken', async () => {
    writeCrate('.', 'single', 'tls = []');
    await store.refresh();
    assert.deepStrictEqual(ids(), ['tls']);

    write('Cargo.toml', '[package\n');
    await store.refresh();
    assert.strictEqual(store.error.kind, 'failed');
    assert.deepStrictEqual(ids(), ['tls']);

    writeCrate('.', 'single', 'json = []');
    await store.refresh();
    assert.strictEqual(store.error, undefined);
    assert.deepStrictEqual(ids(), ['json']);
  });
});
