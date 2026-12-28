/**
 * Windows-only Node preload for the managed Appium process.
 * Appium/teen_process launch ADB and other console utilities themselves.
 * Hiding just our parent Node process does not hide these grandchildren.
 * Scope patches to this Appium process, never to the user's global Node/Cypress.
 */
export type ChildProcessTable = Record<PropertyKey, any>;
const hookSymbol = Symbol.for('cypress-mobile.windowless.v1');
const promisifyCustom = require('node:util').promisify.custom as symbol;
function hiddenArgs(input: any[], hasArgv: boolean): any[] {
  const args = [...input];
  const index = hasArgv && (Array.isArray(args[1]) ||
    (args[1] == null && args.length > 2 && args[2] != null && typeof args[2] === 'object')) ? 2 : 1;
  const given = args[index];
  if (given && typeof given === 'object' && !Array.isArray(given)) args[index] = { ...given, windowsHide: true };
  else if (given == null) args[index] = { windowsHide: true };
  else args.splice(index, 0, { windowsHide: true });
  return args;
}
function patchChildProcess(cp: ChildProcessTable): boolean {
  if (cp[hookSymbol]) return false;
  const methods: [string, boolean][] = [
    ['spawn', true], ['spawnSync', true], ['execFile', true], ['execFileSync', true],
    ['exec', false], ['execSync', false], ['fork', true]
  ];
  for (const [name, hasArgv] of methods) {
    const original = cp[name];
    if (typeof original !== 'function') continue;
    const wrapped = function(this: unknown, ...args: any[]) {
      return Reflect.apply(original, this, hiddenArgs(args, hasArgv));
    };
    // Preserve Node's custom promisify behavior (including Promise.child).
    if (typeof original[promisifyCustom] === 'function') {
      Object.defineProperty(wrapped, promisifyCustom, {
        configurable: true, value: function(this: unknown, ...args: any[]) {
          return Reflect.apply(original[promisifyCustom], this, hiddenArgs(args, hasArgv));
        }
      });
    }
    cp[name] = wrapped;
  }
  Object.defineProperty(cp, hookSymbol, { value: true });
  return true;
}
module.exports = { patchChildProcess, hiddenArgs };
