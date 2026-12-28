"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const hookSymbol = Symbol.for('cypress-mobile.windowless.v1');
const promisifyCustom = require('node:util').promisify.custom;
function hiddenArgs(input, hasArgv) {
    const args = [...input];
    const index = hasArgv && (Array.isArray(args[1]) ||
        (args[1] == null && args.length > 2 && args[2] != null && typeof args[2] === 'object')) ? 2 : 1;
    const given = args[index];
    if (given && typeof given === 'object' && !Array.isArray(given))
        args[index] = { ...given, windowsHide: true };
    else if (given == null)
        args[index] = { windowsHide: true };
    else
        args.splice(index, 0, { windowsHide: true });
    return args;
}
function patchChildProcess(cp) {
    if (cp[hookSymbol])
        return false;
    const methods = [
        ['spawn', true], ['spawnSync', true], ['execFile', true], ['execFileSync', true],
        ['exec', false], ['execSync', false], ['fork', true]
    ];
    for (const [name, hasArgv] of methods) {
        const original = cp[name];
        if (typeof original !== 'function')
            continue;
        const wrapped = function (...args) {
            return Reflect.apply(original, this, hiddenArgs(args, hasArgv));
        };
        // Preserve Node's custom promisify behavior (including Promise.child).
        if (typeof original[promisifyCustom] === 'function') {
            Object.defineProperty(wrapped, promisifyCustom, {
                configurable: true, value: function (...args) {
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
