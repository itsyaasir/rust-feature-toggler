const vscode = require('vscode');
const { listInstalledTargets } = require('./cargo');

/**
 * @typedef {vscode.QuickPickItem & { target?: string }} TargetItem
 */

/**
 * @param {string[]} installed
 * @param {string | undefined} current - Nothing if cargo decides
 * @returns {TargetItem[]}
 */
function buildTargetItems(installed, current) {
  const targets = current && !installed.includes(current) ? [current, ...installed] : installed;
  const describe = (target) =>
    [target === current ? 'Current' : '', installed.includes(target) ? '' : 'Not installed']
      .filter(Boolean)
      .join(' · ');
  return [
    {
      label: 'Default',
      description: current ? '' : 'Current',
      detail: 'This computer, unless the Cargo configuration names another target',
    },
    { label: 'Targets', kind: vscode.QuickPickItemKind.Separator },
    ...targets.map((target) => ({ label: target, description: describe(target), target })),
  ];
}

/**
 * @param {string} projectDir
 * @param {string | undefined} current
 * @param {Parameters<typeof listInstalledTargets>[1]} options
 * @returns {Promise<{ target?: string } | undefined>} Nothing if the user cancelled or changed
 *   nothing. Without a `target`, cargo decides.
 */
async function showTargetPicker(projectDir, current, options) {
  const installed = await listInstalledTargets(projectDir, options);
  const choice = await vscode.window.showQuickPick(buildTargetItems(installed, current), {
    title: 'Build Target',
    placeHolder: 'Add more targets with "rustup target add"',
  });
  return choice && choice.target !== current ? { target: choice.target } : undefined;
}

module.exports = { buildTargetItems, showTargetPicker };
