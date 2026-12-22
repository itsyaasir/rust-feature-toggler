const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findCargo, runCargoMetadata } = require('../../src/cargo');

const EXECUTABLE = process.platform === 'win32' ? 'cargo.exe' : 'cargo';

suite('Cargo', () => {
  let root;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'rust-feature-toggler-'));
  });

  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const write = (file, contents, mode) => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents, { mode });
    return target;
  };

  const writeCrate = (dir, name, features) => {
    write(
      `${dir}/Cargo.toml`,
      `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n\n[features]\n${features}\n`
    );
    write(`${dir}/src/lib.rs`, '');
  };

  test('reads features per package without creating files or using a shell', async function () {
    this.timeout(60000);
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
    assert.deepStrictEqual(fs.readdirSync(path.join(root, project)).sort(), ['Cargo.toml', 'crates']);
    assert.ok(logs[0].includes('--no-deps'));
  });

  test('reports the cargo error for a broken manifest', async function () {
    this.timeout(60000);
    write('Cargo.toml', '[package\n');
    await assert.rejects(runCargoMetadata(root), (error) => {
      assert.strictEqual(error.kind, 'failed');
      assert.ok(error.message.includes('Cargo.toml'));
      return true;
    });
  });

  test('reports a cargo path that does not exist', async () => {
    await assert.rejects(runCargoMetadata(root, { cargoPath: path.join(root, 'missing') }), {
      kind: 'not-found',
    });
  });

  test('findCargo ignores relative PATH entries and the opened project', function () {
    if (process.platform === 'win32') {
      this.skip();
    }
    write(`project/bin/${EXECUTABLE}`, '', 0o755);
    const real = write(`tools/${EXECUTABLE}`, '', 0o755);
    const project = path.join(root, 'project');
    // A folder outside the project whose cargo links back into it.
    fs.mkdirSync(path.join(root, 'linked'));
    fs.symlinkSync(
      path.join(project, 'bin', EXECUTABLE),
      path.join(root, 'linked', EXECUTABLE)
    );
    const PATH = [
      path.relative(process.cwd(), path.join(root, 'tools')),
      path.join(project, 'bin'),
      path.join(root, 'linked'),
      path.join(root, 'tools'),
    ].join(path.delimiter);

    assert.strictEqual(findCargo([project], { PATH }), real);
  });

  test('findCargo falls back to CARGO_HOME', function () {
    if (process.platform === 'win32') {
      this.skip();
    }
    const real = write(`home/bin/${EXECUTABLE}`, '', 0o755);
    const env = { PATH: '', CARGO_HOME: path.join(root, 'home') };
    assert.strictEqual(findCargo([path.join(root, 'project')], env), real);
  });

  test('reports timeouts and output that is not metadata', async function () {
    if (process.platform === 'win32') {
      this.skip();
    }
    this.timeout(10000);
    const slow = write('slow', '#!/bin/sh\nexec sleep 5\n', 0o755);
    const garbage = write('garbage', '#!/bin/sh\necho hello\n', 0o755);
    const wrongShape = write('wrong-shape', '#!/bin/sh\necho "{}"\n', 0o755);

    await assert.rejects(runCargoMetadata(root, { cargoPath: slow, timeout: 100 }), {
      kind: 'timeout',
    });
    await assert.rejects(runCargoMetadata(root, { cargoPath: garbage }), { kind: 'invalid-output' });
    await assert.rejects(runCargoMetadata(root, { cargoPath: wrongShape }), {
      kind: 'invalid-output',
    });
  });
});
