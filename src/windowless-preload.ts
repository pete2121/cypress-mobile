/** Loaded only by the managed Appium Node process via --require. */
export type AppiumPreload = 'windowless';
if (process.platform === 'win32') {
  const { patchChildProcess } = require('./windowless.js') as {patchChildProcess(cp: Record<PropertyKey, any>):boolean};
  patchChildProcess(require('node:child_process'));
  require('node:module').syncBuiltinESMExports();
}
