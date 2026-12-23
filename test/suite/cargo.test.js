const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const sinon = require('sinon');
const vscode = require('vscode');
const { findTool, listInstalledTargets, runCargoMetadata } = require('../../src/cargo/cargo');
const { ProjectStore } = require('../../src/cargo/projects');
const { createTempProject } = require('./helpers');

suite('Cargo', function () {
  this.timeout(60000);
  let root;
  let write;
  let writeCrate;
  let remove;

  setup(() => {
    ({ root, write, writeCrate, remove } = createTempProject());
  });

  teardown(() => {
    remove();
  });

  test('reads features per package without creating files or using a shell', async () => {
    const project = 'my $(touch pwned) project';
    write(`${project}/Cargo.toml`, '[workspace]\nresolver = "2"\nmembers = ["crates/*"]\n');
    writeCrate(`${project}/crates/a`, 'crate-a', 'tls = []');
    writeCrate(`${project}/crates/b`, 'crate-b', 'tls = []\njson = ["tls"]');
    const logs = [];

    const metadata = await runCargoMetadata(path.join(root, project), {
      log: (message) => logs.push(message),
    });

    const features = {};
    metadata.packages.forEach((pkg) => {
      features[pkg.name] = pkg.features;
    });
    assert.deepStrictEqual(features, {
      'crate-a': { tls: [] },
      'crate-b': { tls: [], json: ['tls'] },
    });
    const files = fs.readdirSync(path.join(root, project)).sort();
    assert.deepStrictEqual(files, ['Cargo.toml', 'crates']);
    assert.ok(logs[0].includes('--no-deps'));
  });

  test('reports why cargo could not be used', async function () {
    if (process.platform === 'win32') {
      this.skip();
    }
    const slow = write('slow', '#!/bin/sh\nexec sleep 5\n', 0o755);
    const garbage = write('garbage', '#!/bin/sh\necho hello\n', 0o755);
    const wrongShape = write('wrong-shape', '#!/bin/sh\necho "{}"\n', 0o755);

    const missing = path.join(root, 'missing');

    await assert.rejects(runCargoMetadata(root, { cargoPath: missing }), /Could not run missing/);
    await assert.rejects(
      runCargoMetadata(root, { cargoPath: slow, timeout: 100 }),
      /did not finish within 0.1 seconds/
    );
    await assert.rejects(runCargoMetadata(root, { cargoPath: garbage }), /valid JSON/);
    await assert.rejects(runCargoMetadata(root, { cargoPath: wrongShape }), /unexpected format/);
  });

  test('findTool ignores relative PATH entries and the opened project', function () {
    if (process.platform === 'win32') {
      this.skip();
    }
    write('project/bin/cargo', '', 0o755);
    const real = write('tools/cargo', '', 0o755);
    const project = path.join(root, 'project');
    // A folder outside the project whose cargo links back into it.
    fs.mkdirSync(path.join(root, 'linked'));
    fs.symlinkSync(path.join(project, 'bin/cargo'), path.join(root, 'linked/cargo'));
    const PATH = [
      path.relative(process.cwd(), path.join(root, 'tools')),
      path.join(project, 'bin'),
      path.join(root, 'linked'),
      path.join(root, 'tools'),
    ].join(path.delimiter);

    assert.strictEqual(findTool('cargo', [project], { PATH }), real);
  });

  test('findTool falls back to CARGO_HOME', function () {
    if (process.platform === 'win32') {
      this.skip();
    }
    const real = write('home/bin/cargo', '', 0o755);
    const env = { PATH: '', CARGO_HOME: path.join(root, 'home') };
    assert.strictEqual(findTool('cargo', [path.join(root, 'project')], env), real);
  });

  test('findTool finds cargo and rustc in different folders', function () {
    if (process.platform === 'win32') {
      this.skip();
    }
    const cargo = write('cargo-only/cargo', '', 0o755);
    const rustc = write('rustc-only/rustc', '', 0o755);
    const env = { PATH: [cargo, rustc].map((file) => path.dirname(file)).join(path.delimiter) };
    assert.strictEqual(findTool('cargo', [], env), cargo);
    assert.strictEqual(findTool('rustc', [], env), rustc);
  });

  test('lists the installed targets, including this computer', async () => {
    const host = /^host: (.+)$/m.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }))[1];
    const targets = await listInstalledTargets(root);
    assert.ok(targets.includes(host));
    assert.ok(!targets.includes('src') && !targets.includes('etc'));
  });

  suite('ProjectStore', () => {
    let store;
    let logs;

    setup(() => {
      sinon
        .stub(vscode.workspace, 'workspaceFolders')
        .value([{ uri: vscode.Uri.file(root), name: 'project', index: 0 }]);
      logs = [];
      store = new ProjectStore((message) => logs.push(message));
    });

    teardown(() => {
      sinon.restore();
      store.dispose();
    });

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
      writeCrate('three', 'three', 'xml = []');
      await store.refresh();
      assert.strictEqual(store.error, undefined);
      // In the order of the folder names, whichever finishes first.
      assert.deepStrictEqual(ids(), ['one/json', 'three/xml', 'two/tls']);
    });

    test('lists a workspace member next to its workspace only once', async () => {
      write('app/Cargo.toml', '[workspace]\nresolver = "2"\nmembers = ["../lib"]\n');
      write(
        'lib/Cargo.toml',
        '[package]\nname = "lib"\nworkspace = "../app"\n\n[features]\ntls = []\n'
      );
      write('lib/src/lib.rs', '');
      await store.refresh();
      assert.strictEqual(store.error, undefined);
      assert.deepStrictEqual(ids(), ['tls']);
    });

    test('knows the workspace, dependencies and folders of each crate', async () => {
      write('Cargo.toml', '[workspace]\nresolver = "2"\nmembers = ["crates/*"]\n');
      writeCrate('crates/b', 'crate-b', 'tls = []');
      writeCrate(
        'crates/a',
        'crate-a',
        '[dependencies]\nother = { path = "../b", package = "crate-b", optional = true }'
      );
      await store.refresh();
      const pkg = store.catalog.findPackage(path.join(root, 'crates/a/Cargo.toml'));
      assert.strictEqual(pkg.workspace, root);
      assert.deepStrictEqual(pkg.dependencies, [{ name: 'other', optional: true }]);

      const isUsed = (folder) => store.isUsed(path.join(root, folder));
      assert.deepStrictEqual(
        ['crates', 'crates/a', 'crates/a/src', 'crat'].map(isUsed),
        [true, true, false, false]
      );
    });

    test('reloads once more for any number of changes during a reload', async () => {
      writeCrate('.', 'single', 'tls = []');
      const first = store.refresh();
      await new Promise(setImmediate);
      assert.strictEqual(logs.length, 1);
      writeCrate('.', 'single', 'json = []');
      await Promise.all([first, store.refresh(), store.refresh(), store.refresh()]);
      assert.strictEqual(logs.filter((message) => message.startsWith('Running')).length, 2);
      assert.deepStrictEqual(ids(), ['json']);
    });

    test('recognises manifests that cargo wrote', async () => {
      writeCrate('.', 'single', 'tls = []');
      await store.refresh();
      const isBuildOutput = (file) => store.isBuildOutput(path.join(root, file));
      assert.strictEqual(isBuildOutput('target/package/single-0.1.0/Cargo.toml'), true);
      assert.strictEqual(isBuildOutput('crates/target/Cargo.toml'), false);
      assert.strictEqual(isBuildOutput('Cargo.toml'), false);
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
      assert.ok(store.error.message.includes('Cargo.toml'));
      assert.deepStrictEqual(ids(), ['tls']);

      writeCrate('.', 'single', 'json = []');
      await store.refresh();
      assert.strictEqual(store.error, undefined);
      assert.deepStrictEqual(ids(), ['json']);
    });
  });
});
