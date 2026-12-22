const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { listInstalledTargets } = require('../../src/cargo');
const { buildTargetItems } = require('../../src/targets');

suite('Build targets', () => {
  const rows = (installed, current) =>
    buildTargetItems(installed, current)
      .filter((item) => item.kind === undefined)
      .map(({ target, description }) => [target, description]);

  test('marks the current target', () => {
    assert.deepStrictEqual(rows(['a', 'b'], undefined), [
      [undefined, 'Current'],
      ['a', ''],
      ['b', ''],
    ]);
    assert.deepStrictEqual(rows(['a', 'b'], 'b'), [
      [undefined, ''],
      ['a', ''],
      ['b', 'Current'],
    ]);
  });

  test('keeps a current target that is not installed', () => {
    assert.deepStrictEqual(rows(['a'], 'x')[1], ['x', 'Current · Not installed']);
  });

  test('lists the installed targets, including this computer', async function () {
    this.timeout(60000);
    const host = /^host: (.+)$/m.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }))[1];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'targets-'));
    try {
      const targets = await listInstalledTargets(dir);
      assert.ok(targets.includes(host));
      assert.ok(!targets.includes('src') && !targets.includes('etc'));
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });
});
