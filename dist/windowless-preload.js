"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
if (process.platform === 'win32') {
    const { patchChildProcess } = require('./windowless.js');
    patchChildProcess(require('node:child_process'));
    require('node:module').syncBuiltinESMExports();
}
