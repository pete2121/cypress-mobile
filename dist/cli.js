#!/usr/bin/env node
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const root = process.cwd();
const templates = path.join(__dirname, '..', 'templates');
const setupDir = path.join(root, '.cypress-mobile');
const composeFile = path.join(setupDir, 'compose.yml');
const project = process.env.MOBILE_COMPOSE_PROJECT || 'cypress-mobile-' + createHash('sha256').update(root).digest('hex').slice(0, 10);
const image = process.env.MOBILE_ANDROID_IMAGE || 'cypress-mobile/android:0.2.0';
const { selectBackend } = require('./backend.js');
const devices = require('./devices.js');
function parsePort(name, fallback) {
    const raw = process.env[name];
    if (!raw)
        return fallback;
    const port = Number(raw);
    if (!Number.isInteger(port) || port < 1 || port > 65535)
        throw new Error(name + ' must be a port number (1–65535)');
    return port;
}
const ports = () => ({ appium: parsePort('MOBILE_APPIUM_PORT', 4723), vnc: parsePort('MOBILE_VNC_PORT', 6080) });
function env(extra = {}) {
    let gid = '0';
    try {
        gid = String(fs.statSync('/dev/kvm').gid);
    }
    catch { }
    return { ...process.env, MOBILE_PROJECT_DIR: root, MOBILE_KVM_GID: gid, MOBILE_ANDROID_IMAGE: image, ...extra };
}
function exec(cmd, args, extra = {}, quiet = false) {
    const result = spawnSync(cmd, args, { stdio: quiet ? 'ignore' : 'inherit', env: env(extra) });
    if (result.error) {
        if (quiet)
            return 127;
        throw new Error(cmd + ': ' + result.error.message);
    }
    return result.status ?? (result.signal === 'SIGINT' ? 130 : 1);
}
function must(status, message) {
    if (status !== 0)
        throw new Error(message + ' (exit ' + status + ')');
}
function compose(args, extra = {}) {
    if (!fs.existsSync(composeFile))
        throw new Error('Run cypress-mobile init first');
    return exec('docker', ['compose', '-f', composeFile, '-p', project, ...args], extra);
}
function copyNew(src, dest) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    try {
        fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
        console.log('  created ' + path.relative(root, dest));
    }
    catch (error) {
        if (error.code === 'EEXIST')
            console.log('  kept    ' + path.relative(root, dest));
        else
            throw error;
    }
}
function copyTree(src, dest) {
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        const from = path.join(src, entry.name), to = path.join(dest, entry.name);
        if (entry.isDirectory())
            copyTree(from, to);
        else
            copyNew(from, to);
    }
}
function init() {
    copyNew(path.join(templates, 'compose.yml'), composeFile);
    copyTree(path.join(templates, 'android'), path.join(setupDir, 'android'));
    copyNew(path.join(templates, 'cypress.mobile.config.cjs'), path.join(root, 'cypress.mobile.config.cjs'));
    copyNew(path.join(templates, 'support.js'), path.join(root, 'cypress', 'support', 'mobile.js'));
    copyTree(path.join(templates, 'e2e'), path.join(root, 'cypress', 'e2e', 'mobile'));
    console.log('\nNext: npx cypress-mobile doctor\n      npx cypress-mobile up --accept-android-licenses\n      npx cypress-mobile run');
}
function doctor() {
    const checks = [];
    checks.push(['Linux x86_64', os.platform() === 'linux' && os.arch() === 'x64', 'Use a Linux amd64 host or VM with nested KVM.']);
    let kvm = false;
    try {
        fs.accessSync('/dev/kvm', fs.constants.R_OK | fs.constants.W_OK);
        kvm = true;
    }
    catch { }
    checks.push(['/dev/kvm readable and writable', kvm, 'Enable hardware virtualization and check KVM group permissions.']);
    checks.push(['Docker daemon', exec('docker', ['info'], {}, true) === 0, 'Install/start Docker Engine and grant your account access.']);
    const result = spawnSync('docker', ['compose', 'version', '--short'], { encoding: 'utf8' });
    const version = result.stdout?.trim() || '';
    const match = version.match(/v?(\d+)\.(\d+)/);
    const supported = !!match && (Number(match[1]) > 2 || (Number(match[1]) === 2 && Number(match[2]) >= 20));
    checks.push(['Docker Compose >= 2.20 (' + (version || 'not found') + ')', supported, 'Install the Compose v2 plugin.']);
    for (const [label, passed, advice] of checks)
        console.log((passed ? 'PASS ' : 'FAIL ') + label + (passed ? '' : ' — ' + advice));
    console.log('Recommended: 16 GB RAM, 4+ CPU cores, 25+ GB free disk. Detected RAM: ' + Math.round(os.totalmem() / 2 ** 30) + ' GB.');
    return checks.every(c => c[1]);
}
function up(flags) {
    if (!fs.existsSync(composeFile))
        throw new Error('Run cypress-mobile init first');
    const p = ports();
    if (p.appium === p.vnc)
        throw new Error('Appium and noVNC ports must differ');
    if (!doctor())
        throw new Error('Host prerequisites failed; see doctor output.');
    const build = flags.has('--build') || exec('docker', ['image', 'inspect', image], {}, true) !== 0;
    if (build) {
        if (process.env.MOBILE_ANDROID_IMAGE && !flags.has('--build')) {
            must(compose(['pull', 'android']), 'Could not pull configured Android image');
        }
        else {
            if (!flags.has('--accept-android-licenses') && process.env.MOBILE_ACCEPT_ANDROID_LICENSES !== '1') {
                throw new Error('The local Android image must be built once. Review https://developer.android.com/studio/terms and run up --accept-android-licenses if you agree.');
            }
            must(compose(['build', 'android'], { MOBILE_ACCEPT_ANDROID_LICENSES: '1' }), 'Android image build failed');
        }
    }
    // The host and Docker engine can differ (especially with WSL2 / Docker Desktop).
    // Probe KVM in the actual Android image before starting a long emulator boot.
    must(exec('docker', ['run', '--rm', '--pull', 'never', '--platform', 'linux/amd64', '--device', '/dev/kvm:/dev/kvm', '--entrypoint', '/bin/bash', image, '-c', 'test -r /dev/kvm && test -w /dev/kvm && emulator -accel-check']), 'Docker engine has no usable KVM acceleration. On Windows prefer the managed native backend');
    must(compose(['up', '-d', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '600', 'android']), 'Android boot failed. Run cypress-mobile logs');
    console.log('Ready: Appium http://127.0.0.1:' + p.appium + ' | Android live view http://127.0.0.1:' + p.vnc + '/vnc.html?autoconnect=1&resize=scale');
}
const packageVersion = require('../package.json').version;
const usage = `cypress-mobile ${packageVersion}
  init                              Scaffold backend/Docker and demo tests (never overwrites)
  doctor                            Detect backend and check virtualization prerequisites
  up [--device <id>] [--android 14|15] [--build] [--accept-android-licenses]   Auto-init, provision once and start Android
  run [--stop] [--accept-android-licenses] [-- <Cypress args>]
                                    Launch stack and run Cypress (automatic backend)
  open [--embedded] [-- <Cypress args>]  Launch Cypress GUI with live native emulator (Windows)
  inspect [--no-browser]            Open Mobile Element Inspector for a running stack
  logs [--no-follow]                Follow Android/Appium logs
  status                            Show Android stack status (detailed read-only health checks on Windows)
  down                              Stop this project's Android stack
  devices                           List available emulator profiles
Environment: MOBILE_BACKEND=auto|docker|windows, MOBILE_APPIUM_PORT, MOBILE_EMULATOR_PORT, MOBILE_HOME, MOBILE_HEADLESS, MOBILE_VIEWER, MOBILE_WINDOWLESS.
Linux Docker also supports MOBILE_ANDROID_IMAGE, MOBILE_VNC_PORT, MOBILE_COMPOSE_PROJECT.
Device selection (--device / --android) also works with open and run on Windows.
Windows up/open/run: --quick-boot enables native Quick Boot with Cold Boot fallback; --cold-boot disables snapshots (default in v0.7.0).
Default: samsung-s24 / Android 14 / API 34. Device profiles use Google APIs x86_64 images; not OEM firmware.
Linux Docker currently supports samsung-s24 / Android 14 only.
`;
async function main() {
    const [cmd = '--help', ...args] = process.argv.slice(2);
    if (['--help', '-h', 'help'].includes(cmd)) {
        console.log(usage);
        return 0;
    }
    if (['--version', '-v'].includes(cmd)) {
        console.log(packageVersion);
        return 0;
    }
    const split = args.indexOf('--');
    const own = split < 0 ? args : args.slice(0, split), forwarded = split < 0 ? [] : args.slice(split + 1);
    const flags = new Set();
    const request = {};
    const allowed = {
        init: [], doctor: [], devices: [], status: [], logs: ['--no-follow'], down: [], inspect: ['--no-browser'],
        up: ['--build', '--accept-android-licenses', '--device', '--android', '--quick-boot', '--cold-boot'],
        run: ['--build', '--stop', '--accept-android-licenses', '--device', '--android', '--quick-boot', '--cold-boot'],
        open: ['--build', '--stop', '--accept-android-licenses', '--embedded', '--device', '--android', '--quick-boot', '--cold-boot']
    };
    if (!Object.hasOwn(allowed, cmd))
        throw new Error('Unknown command: ' + cmd + '\n' + usage);
    for (let i = 0; i < own.length; i++) {
        const flag = own[i];
        if (!allowed[cmd].includes(flag) || flags.has(flag))
            throw new Error('Invalid arguments for ' + cmd + '\n' + usage);
        flags.add(flag);
        if (flag === '--device' || flag === '--android') {
            const value = own[++i];
            if (!value || value.startsWith('--'))
                throw new Error('Invalid arguments: ' + flag + ' needs a value');
            if (flag === '--device') {
                devices.profile(value);
                request.device = value;
            }
            else
                request.android = devices.androidVersion(value);
        }
    }
    if (forwarded.length && !['run', 'open'].includes(cmd))
        throw new Error('Invalid arguments for ' + cmd + '\n' + usage);
    if (flags.has('--quick-boot') && flags.has('--cold-boot'))
        throw new Error('Choose either --quick-boot or --cold-boot, not both');
    if (request.device)
        devices.resolveDevice(request);
    if (cmd === 'init') {
        init();
        return 0;
    }
    if (cmd === 'devices') {
        for (const p of devices.PROFILES)
            for (const android of p.versions)
                console.log(p.id + '  ' + p.label + '  Android ' + android + ' / API ' + devices.apiLevel(android) + '  ' + p.width + 'x' + p.height + '  ' + p.density + ' dpi');
        console.log('Windows x64: all listed profiles. Linux Docker: samsung-s24 / Android 14 only.\nCustom hardware profiles, Google APIs x86_64; not physical devices or OEM firmware.');
        return 0;
    }
    const backend = selectBackend();
    if (backend === 'docker' && (flags.has('--quick-boot') || flags.has('--cold-boot')))
        throw new Error('Boot policy selection is currently Windows-only; Linux Docker always uses Cold Boot.');
    if (backend === 'docker' && ['up', 'run', 'open'].includes(cmd)) {
        const selected = devices.resolveDevice(request);
        if (selected.device !== 'samsung-s24' || selected.android !== 14)
            throw new Error('Linux Docker currently supports samsung-s24 / Android 14 only. Multi-device selection is available on managed Windows x64.');
    }
    if (['up', 'run', 'open'].includes(cmd) && (!fs.existsSync(composeFile) || !fs.existsSync(path.join(root, 'cypress.mobile.config.cjs')))) {
        console.log('Preparing mobile test project...');
        init();
    }
    if (backend === 'windows') {
        const { WindowsNative } = require('./windows.js');
        return new WindowsNative(root, templates).execute(cmd, flags, forwarded, request);
    }
    if (flags.has('--embedded'))
        throw new Error('Embedded Cypress preview is currently Windows-only; use noVNC on Linux.');
    switch (cmd) {
        case 'inspect': {
            if (!fs.existsSync(composeFile))
                throw new Error('Run cypress-mobile up first.');
            const { makeAdbCommand, runInspector } = require('./inspector.js');
            const serial = 'emulator-5554';
            const composePrefix = ['compose', '-f', composeFile, '-p', project];
            // Resolve the actual published port of this project's running container,
            // rather than trusting a possibly changed MOBILE_APPIUM_PORT override.
            const published = spawnSync('docker', [...composePrefix, 'port', 'android', '4723'], { encoding: 'utf8', env: env(), timeout: 10000 });
            const match = /^127\.0\.0\.1:(\d+)$/.exec((published.stdout || '').trim());
            if (published.status !== 0 || !match)
                throw new Error('Managed Android container Appium port is not published to loopback. Run cypress-mobile up first.');
            const adb = makeAdbCommand('docker', [...composePrefix, 'exec', '-T', 'android', 'adb'], env());
            const verify = async () => {
                const name = (await adb(['-s', serial, 'emu', 'avd', 'name'])).toString('utf8');
                if (!name.split(/\r?\n/).some(line => line.trim() === 'samsung-s24') ||
                    (await adb(['-s', serial, 'shell', 'getprop', 'sys.boot_completed'])).toString('utf8').trim() !== '1')
                    throw new Error('Managed Android container is not ready. Run cypress-mobile up first.');
            };
            const aapt2 = makeAdbCommand('docker', [...composePrefix, 'exec', '-T', 'android', '/opt/android-sdk/build-tools/34.0.0/aapt2'], env());
            const pathForTools = (relative) => '/work/' + relative;
            return runInspector({ serial, deviceProfile: devices.profile('samsung-s24').label, appiumUrl: 'http://127.0.0.1:' + match[1], adb, verify,
                apkTools: { root, pathForTools, badging: async (relative) => (await aapt2(['dump', 'badging', pathForTools(relative)], 30000)).toString('utf8') }
            }, !flags.has('--no-browser'));
        }
        case 'doctor': return doctor() ? 0 : 1;
        case 'up':
            up(flags);
            return 0;
        case 'down': return compose(['down', '--remove-orphans']);
        case 'status': return compose(['ps']);
        case 'logs': return compose(['logs', ...(flags.has('--no-follow') ? [] : ['-f']), 'android']);
        case 'run':
        case 'open': {
            const executable = path.join(root, 'node_modules', '.bin', 'cypress');
            if (cmd === 'open' && !fs.existsSync(executable))
                throw new Error('Cypress GUI is optional and requires local Cypress: npm install -D cypress@15.1.0');
            up(flags);
            const config = forwarded.some(a => a === '--config-file' || a.startsWith('--config-file=')) ? [] : ['--config-file', 'cypress.mobile.config.cjs'];
            let status = 1;
            try {
                status = cmd === 'run'
                    ? compose(['run', '--rm', '--no-deps', 'runner', 'run', ...config, ...forwarded])
                    : exec(executable, ['open', ...config, ...forwarded], { CYPRESS_MOBILE_URL: process.env.CYPRESS_MOBILE_URL || 'http://127.0.0.1:' + ports().appium });
            }
            finally {
                if (flags.has('--stop')) {
                    const down = compose(['down', '--remove-orphans']);
                    if (status === 0 && down !== 0)
                        status = down;
                }
            }
            return status;
        }
    }
    return 1;
}
main().then(code => { process.exitCode = code; }).catch(error => { console.error('[cypress-mobile] ' + error.message); process.exitCode = 1; });
