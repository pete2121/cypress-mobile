"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const net = require('node:net');
const { emulatorPort } = require('./backend.js');
const devices = require('./devices.js');
// Keep the existing v0.2 toolchain cache; this release only changes the bridge/UI.
const TOOLCHAIN_VERSION = '0.2.0';
const APPIUM = '2.19.0', DRIVER = '4.2.9', CYPRESS = '15.1.0';
const TOOLS = '34.0.0', SYSTEM_IMAGE = 'system-images;android-34;google_apis;x86_64';
const SDK_URL = 'https://dl.google.com/android/repository/commandlinetools-win-15859902_latest.zip';
const SDK_SHA = '90ae805d20434428bffcb699c290860f19bb5f66a67e6b330067e3de801fb04a';
const JDK_URL = 'https://aka.ms/download-jdk/microsoft-jdk-17.0.21.1-1-windows-x64.zip';
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
function getPort(value, fallback) {
    const number = Number(value ?? fallback);
    if (!Number.isInteger(number) || number < 1024 || number > 65535)
        throw new Error('Invalid Appium port; use 1024–65535');
    return number;
}
function mergeAvdProfile(original, override) {
    const key = (line) => line.split('=', 1)[0].trim();
    const updates = override.split(/\r?\n/).filter(line => line.includes('='));
    const keys = new Set(updates.map(key));
    return [...original.split(/\r?\n/).filter(line => line.trim() && !keys.has(key(line))), ...updates].join('\n') + '\n';
}
function parseChecksum(text) {
    const match = text.match(/\b([a-fA-F0-9]{64})\b/);
    if (!match)
        throw new Error('Official SHA-256 checksum response did not contain a valid checksum');
    return match[1].toLowerCase();
}
function portAvailable(port) {
    return new Promise(resolve => {
        const server = net.createServer();
        server.once('error', () => resolve(false));
        server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
    });
}
function verifyState(state, avd) {
    return state?.version === 1 && state.avd === avd &&
        Number.isInteger(state.consolePort) && state.consolePort >= 5554 && state.consolePort <= 5682 && state.consolePort % 2 === 0 &&
        state.serial === 'emulator-' + state.consolePort &&
        Number.isInteger(state.appiumPort) && state.appiumPort >= 1024 && state.appiumPort <= 65535 &&
        (state.emulatorPid === undefined || (Number.isInteger(state.emulatorPid) && state.emulatorPid > 0)) &&
        (state.appiumPid === undefined || (Number.isInteger(state.appiumPid) && state.appiumPid > 0)) &&
        (state.headless === undefined || typeof state.headless === 'boolean') &&
        (state.bootMode === undefined || state.bootMode === 'cold' || state.bootMode === 'quick') &&
        (state.bootMs === undefined || (Number.isFinite(state.bootMs) && state.bootMs >= 0)) &&
        ['appiumEntry', 'emulatorExe', 'log'].every(k => typeof state[k] === 'string' && state[k].length > 0);
}
function resolveWindowsMode(command, flags, env = process.env) {
    const viewerEnabled = command === 'open' && (flags.has('--embedded') || env.MOBILE_VIEWER === '1');
    const headless = env.MOBILE_HEADLESS === undefined ? (viewerEnabled || command === 'run') : env.MOBILE_HEADLESS === '1';
    return { viewerEnabled, headless };
}
function requestedBootMode(flags) {
    if (flags.has('--quick-boot') && flags.has('--cold-boot'))
        throw new Error('Choose either --quick-boot or --cold-boot, not both');
    return flags.has('--quick-boot') ? 'quick' : flags.has('--cold-boot') ? 'cold' : undefined;
}
function bootFlags(mode) {
    // Quick Boot uses only the emulator's own AVD-local snapshot lifecycle.
    // Cold boot does not load OR save a snapshot; it never wipes userdata.
    return mode === 'cold' ? ['-no-snapshot'] : [];
}
function screenState(result) {
    if (result.status !== 0)
        return 'unknown';
    const wake = /^\s*mWakefulness=(\w+)/m.exec(result.stdout)?.[1];
    if (wake === 'Awake')
        return 'awake';
    if (wake === 'Asleep' || wake === 'Dozing' || wake === 'Dreaming')
        return 'asleep';
    const display = /Display Power:\s*state=(\w+)/i.exec(result.stdout)?.[1]?.toUpperCase();
    return display === 'ON' ? 'awake' : display === 'OFF' || display === 'DOZE' || display === 'DOZE_SUSPEND' ? 'asleep' : 'unknown';
}
class WindowsNative {
    root;
    templates;
    home;
    sdk;
    java;
    tools;
    appiumHome;
    projectDir;
    avd;
    baseAvd;
    selection = devices.DEFAULT;
    selectionFile;
    avdHome;
    stateFile;
    readyFile;
    appiumPort;
    consolePort;
    serial;
    adb;
    emulator;
    sdkmanager;
    avdmanager;
    demo;
    constructor(root, templates) {
        if (process.platform !== 'win32' || process.arch !== 'x64')
            throw new Error('Managed Windows backend requires Windows x64 and a native Windows Node.js installation');
        this.root = root;
        this.templates = templates;
        this.home = path.resolve(process.env.MOBILE_HOME || path.join(process.env.LOCALAPPDATA || os.homedir(), 'CypressMobile', TOOLCHAIN_VERSION));
        this.sdk = path.join(this.home, 'sdk');
        this.java = path.join(this.home, 'jdk');
        this.tools = path.join(this.home, 'tools');
        this.appiumHome = path.join(this.home, 'appium-home');
        this.projectDir = path.join(root, '.cypress-mobile', 'native');
        this.baseAvd = 'cypress-mobile-' + createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 12);
        this.avd = this.baseAvd;
        this.selectionFile = path.join(this.projectDir, 'device.json');
        this.avdHome = path.join(this.projectDir, 'avd');
        this.stateFile = path.join(this.projectDir, 'state.json');
        this.readyFile = path.join(this.home, 'ready.json');
        this.appiumPort = getPort(process.env.MOBILE_APPIUM_PORT, 4723);
        this.consolePort = emulatorPort();
        this.serial = 'emulator-' + this.consolePort;
        if ([this.consolePort, this.consolePort + 1, 5037].includes(this.appiumPort))
            throw new Error('Appium port collides with Android emulator or ADB');
        this.adb = path.join(this.sdk, 'platform-tools', 'adb.exe');
        this.emulator = path.join(this.sdk, 'emulator', 'emulator.exe');
        this.sdkmanager = path.join(this.sdk, 'cmdline-tools', 'latest', 'bin', 'sdkmanager.bat');
        this.avdmanager = path.join(this.sdk, 'cmdline-tools', 'latest', 'bin', 'avdmanager.bat');
        this.demo = path.join(this.projectDir, 'demo.apk');
    }
    env(extra = {}) {
        const env = { ...process.env };
        // Remove case-insensitive Windows PATH duplicates, avoid mutating system environment.
        const currentPath = Object.keys(env).find(key => key.toLowerCase() === 'path');
        const oldPath = currentPath ? env[currentPath] : '';
        for (const key of Object.keys(env))
            if (key.toLowerCase() === 'path')
                delete env[key];
        return { ...env, Path: [path.join(this.java, 'bin'), path.join(this.sdk, 'platform-tools'), path.join(this.sdk, 'emulator'), oldPath || ''].join(';'),
            JAVA_HOME: this.java, ANDROID_HOME: this.sdk, ANDROID_SDK_ROOT: this.sdk,
            ANDROID_AVD_HOME: this.avdHome, ANDROID_USER_HOME: path.join(this.home, 'android-user'),
            APPIUM_HOME: this.appiumHome, CYPRESS_CACHE_FOLDER: path.join(this.home, 'cypress-cache'),
            CYPRESS_INSTALL_BINARY: process.env.CYPRESS_INSTALL_BINARY === '0' ? undefined : process.env.CYPRESS_INSTALL_BINARY,
            CYPRESS_MOBILE_BACKEND: 'windows', CYPRESS_MOBILE_DEMO_APK: this.demo,
            CYPRESS_MOBILE_UDID: this.serial, CYPRESS_MOBILE_ADB: this.adb, CYPRESS_MOBILE_URL: 'http://127.0.0.1:' + this.appiumPort, ...extra };
    }
    ps(script, options = {}) {
        return this.invoke('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], options);
    }
    invoke(file, args, options = {}) {
        const isBatch = /\.(bat|cmd)$/i.test(file);
        // Shell strings are constant; paths and arguments travel as data in environment variables.
        if (isBatch) {
            return this.ps('$ErrorActionPreference="Stop"; $argvList=@(ConvertFrom-Json $env:CM_ARGS); if ($env:CM_INPUT) { $env:CM_INPUT -split "`n" | & $env:CM_TOOL @argvList } else { & $env:CM_TOOL @argvList }; exit $LASTEXITCODE', { ...options, input: undefined, env: { ...options.env, CM_TOOL: file, CM_ARGS: JSON.stringify(args), CM_INPUT: options.input || '' } });
        }
        const result = spawnSync(file, args, {
            cwd: options.cwd || this.root, env: this.env(options.env), encoding: 'utf8',
            input: options.input, stdio: options.capture ? ['pipe', 'pipe', 'pipe'] : [options.input === undefined ? 'inherit' : 'pipe', 'inherit', 'inherit'],
            windowsHide: true, timeout: options.timeout, maxBuffer: 4 * 1024 * 1024
        });
        const status = result.status ?? 1;
        if (!options.allowFailure && (result.error || status !== 0)) {
            throw new Error(path.basename(file) + ' failed (' + status + '): ' + (result.error?.message || result.stderr || result.stdout || 'see command output'));
        }
        return { status, stdout: result.stdout || '', stderr: result.stderr || '' };
    }
    bin(packageName) {
        const dir = path.join(this.tools, 'node_modules', packageName);
        const meta = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
        if (meta.version !== (packageName === 'appium' ? APPIUM : CYPRESS))
            throw new Error('Unexpected ' + packageName + ' package version');
        const entry = typeof meta.bin === 'string' ? meta.bin : meta.bin?.[packageName];
        if (typeof entry !== 'string')
            throw new Error('Invalid ' + packageName + ' npm executable metadata');
        return path.resolve(dir, entry);
    }
    async doctor() {
        console.log('PASS Windows x64 — managed native Android backend (no Docker required)');
        const shell = this.ps('$PSVersionTable.PSVersion.ToString()', { capture: true, allowFailure: true, timeout: 15_000 });
        console.log(shell.status === 0 ? 'PASS Windows PowerShell ' + shell.stdout.trim() : 'FAIL Windows PowerShell is unavailable');
        console.log('RAM: ' + Math.round(os.totalmem() / 2 ** 30) + ' GB; recommended 16 GB, 25+ GB free disk.');
        console.log('Windows Hypervisor Platform must be enabled and CPU virtualization enabled in BIOS/UEFI.');
        const hypervisor = this.ps('(Get-CimInstance Win32_ComputerSystem).HypervisorPresent', { capture: true, allowFailure: true, timeout: 15_000 });
        if (hypervisor.status === 0 && /^True$/im.test(hypervisor.stdout.trim()))
            console.log('PASS Windows reports an active hypervisor (emulator compatibility checked separately)');
        else
            console.log('WARN Windows hypervisor not confirmed; check Windows Hypervisor Platform before booting.');
        if (fs.existsSync(this.emulator))
            return shell.status === 0 && this.acceleration();
        console.log('PENDING Emulator acceleration check — performed after first toolchain download.');
        return shell.status === 0;
    }
    acceleration() {
        const check = this.invoke(this.emulator, ['-accel-check'], { capture: true, allowFailure: true, timeout: 30_000 });
        const output = (check.stdout + '\n' + check.stderr).trim();
        const okay = check.status === 0 && /accel:\s*0(?:\s|$)/i.test(output);
        console.log((okay ? 'PASS ' : 'FAIL ') + 'Android Emulator hardware acceleration\n' + output);
        if (!okay)
            console.log('Enable Windows Hypervisor Platform in Turn Windows features on or off, reboot, and retry. No system settings are changed automatically.');
        return okay;
    }
    async fetchZip(url, sha, destination, select) {
        const temp = await fsp.mkdtemp(path.join(this.home, 'download-'));
        try {
            console.log('Downloading ' + url);
            const response = await fetch(url, { signal: AbortSignal.timeout(600_000) });
            if (!response.ok || !response.body)
                throw new Error('Download failed: HTTP ' + response.status);
            const zip = path.join(temp, 'download.zip');
            await pipeline(response.body, fs.createWriteStream(zip, { flags: 'wx' }));
            const hash = createHash('sha256');
            for await (const chunk of fs.createReadStream(zip))
                hash.update(chunk);
            if (hash.digest('hex') !== sha)
                throw new Error('SHA-256 mismatch; refusing to extract ' + url);
            const extracted = path.join(temp, 'extracted');
            this.ps('$ErrorActionPreference="Stop"; Expand-Archive -LiteralPath $env:CM_ZIP -DestinationPath $env:CM_OUT', { env: { CM_ZIP: zip, CM_OUT: extracted }, timeout: 600_000 });
            const selected = select(extracted);
            if (!fs.statSync(selected).isDirectory())
                throw new Error('Archive layout was not recognized');
            await fsp.mkdir(path.dirname(destination), { recursive: true });
            await fsp.rename(selected, destination);
        }
        finally {
            await fsp.rm(temp, { recursive: true, force: true });
        }
    }
    async install(accept, repair) {
        const javaExe = path.join(this.java, 'bin', 'javac.exe');
        const installed = fs.existsSync(this.readyFile) && [javaExe, this.sdkmanager, this.adb, this.emulator, path.join(this.sdk, 'build-tools', TOOLS, 'aapt2.exe')].every(p => fs.existsSync(p));
        if (installed && !repair) {
            this.bin('appium');
            this.bin('cypress');
            return;
        }
        if (!accept)
            throw new Error('First setup downloads Android SDK packages. Review https://developer.android.com/studio/terms and run up --accept-android-licenses if you agree.');
        await fsp.mkdir(this.home, { recursive: true });
        const lock = path.join(this.home, 'setup.lock');
        try {
            await fsp.mkdir(lock);
        }
        catch {
            throw new Error('Another toolchain setup may be running. Do not remove ' + lock + ' until you confirm no setup is active.');
        }
        try {
            await fsp.mkdir(this.avdHome, { recursive: true });
            await fsp.mkdir(path.join(this.home, 'android-user'), { recursive: true });
            if (!fs.existsSync(javaExe)) {
                const checksum = await fetch(JDK_URL + '.sha256sum.txt', { signal: AbortSignal.timeout(30_000) });
                if (!checksum.ok)
                    throw new Error('Microsoft JDK checksum download failed');
                await this.fetchZip(JDK_URL, parseChecksum(await checksum.text()), this.java, extracted => {
                    const match = fs.readdirSync(extracted, { withFileTypes: true }).find(entry => entry.isDirectory() && fs.existsSync(path.join(extracted, entry.name, 'bin', 'javac.exe')));
                    if (!match)
                        throw new Error('JDK archive did not contain javac.exe');
                    return path.join(extracted, match.name);
                });
            }
            if (!fs.existsSync(this.sdkmanager)) {
                await this.fetchZip(SDK_URL, SDK_SHA, path.join(this.sdk, 'cmdline-tools', 'latest'), extracted => path.join(extracted, 'cmdline-tools'));
            }
            this.invoke(this.sdkmanager, ['--sdk_root=' + this.sdk, '--licenses'], { input: 'y\n'.repeat(100) });
            this.invoke(this.sdkmanager, ['--sdk_root=' + this.sdk, 'platform-tools', 'emulator', 'platforms;android-34', 'build-tools;' + TOOLS, SYSTEM_IMAGE], { input: 'y\n'.repeat(100) });
            if (!this.acceleration())
                throw new Error('Android emulator cannot use hardware acceleration');
            await fsp.mkdir(this.tools, { recursive: true });
            if (!fs.existsSync(path.join(this.tools, 'package.json')))
                await fsp.writeFile(path.join(this.tools, 'package.json'), JSON.stringify({ name: 'cypress-mobile-managed-tools', private: true, version: TOOLCHAIN_VERSION }) + '\n');
            this.invoke('npm.cmd', ['install', '--prefix', this.tools, '--save-exact', '--no-audit', '--no-fund', 'appium@' + APPIUM, 'cypress@' + CYPRESS]);
            const appium = this.bin('appium'), cypress = this.bin('cypress');
            const list = this.invoke(process.execPath, [appium, 'driver', 'list', '--installed', '--json'], { capture: true, allowFailure: true });
            if (list.status !== 0)
                throw new Error('Cannot list managed Appium drivers: ' + list.stderr);
            let driverVersion;
            try {
                driverVersion = JSON.parse(list.stdout).uiautomator2?.version;
            }
            catch {
                throw new Error('Unexpected Appium driver list JSON');
            }
            if (driverVersion && driverVersion !== DRIVER)
                throw new Error('Managed UiAutomator2 version conflict: ' + driverVersion + '. Use a fresh MOBILE_HOME.');
            if (!driverVersion)
                this.invoke(process.execPath, [appium, 'driver', 'install', '--source=npm', 'appium-uiautomator2-driver@' + DRIVER]);
            this.invoke(process.execPath, [cypress, 'install']);
            await fsp.writeFile(this.readyFile, JSON.stringify({ version: TOOLCHAIN_VERSION, appium: APPIUM, driver: DRIVER, cypress: CYPRESS }) + '\n');
        }
        finally {
            await fsp.rmdir(lock);
        }
    }
    async ensureSystemImage(accept) {
        const image = devices.systemImage(this.selection.android);
        const installed = () => fs.existsSync(path.join(this.sdk, ...image.split(';'), 'system.img'));
        if (installed())
            return;
        if (!accept)
            throw new Error('Android ' + this.selection.android + ' system image is not installed. Review https://developer.android.com/studio/terms and retry with --accept-android-licenses.');
        const lock = path.join(this.home, 'setup.lock');
        try {
            await fsp.mkdir(lock);
        }
        catch {
            throw new Error('Another toolchain setup may be running. Do not remove ' + lock + ' until you confirm it is inactive.');
        }
        try {
            if (!installed()) {
                console.log('Downloading Android ' + this.selection.android + ' / API ' + devices.apiLevel(this.selection.android) + ' system image (one time)...');
                this.invoke(this.sdkmanager, ['--sdk_root=' + this.sdk, '--licenses'], { input: 'y\n'.repeat(100) });
                this.invoke(this.sdkmanager, ['--sdk_root=' + this.sdk, image], { input: 'y\n'.repeat(100) });
                if (!installed())
                    throw new Error('Android system image installation did not complete: ' + image);
            }
        }
        finally {
            await fsp.rmdir(lock);
        }
    }
    lastSelection() {
        if (!fs.existsSync(this.selectionFile))
            return devices.DEFAULT;
        const value = JSON.parse(fs.readFileSync(this.selectionFile, 'utf8'));
        if (typeof value?.device !== 'string' || ![14, 15].includes(value.android))
            throw new Error('Invalid device selection file: ' + this.selectionFile);
        return devices.resolveDevice({ device: value.device, android: value.android });
    }
    saveSelection() {
        const temp = this.selectionFile + '.' + randomUUID() + '.tmp';
        fs.writeFileSync(temp, JSON.stringify(this.selection, null, 2) + '\n', { flag: 'wx' });
        fs.renameSync(temp, this.selectionFile);
    }
    createAvd() {
        fs.mkdirSync(this.avdHome, { recursive: true });
        const ini = path.join(this.avdHome, this.avd + '.avd', 'config.ini');
        if (!fs.existsSync(ini)) {
            this.invoke(this.avdmanager, ['create', 'avd', '--name', this.avd, '--package', devices.systemImage(this.selection.android), '--device', 'pixel_6', '--force'], { input: 'no\n' });
            let profile = fs.readFileSync(path.join(this.root, '.cypress-mobile', 'android', 'profile.ini'), 'utf8').replace(/^hw\.gpu\.mode=.*$/m, 'hw.gpu.mode=auto');
            if (this.avd !== this.baseAvd)
                profile = mergeAvdProfile(profile, devices.profileOverrides(this.selection));
            fs.writeFileSync(ini, mergeAvdProfile(fs.readFileSync(ini, 'utf8'), profile));
        }
    }
    buildDemo() {
        if (fs.existsSync(this.demo))
            return;
        fs.mkdirSync(this.projectDir, { recursive: true });
        const tmp = fs.mkdtempSync(path.join(this.projectDir, 'apk-'));
        const tools = path.join(this.sdk, 'build-tools', TOOLS);
        const jar = path.join(this.sdk, 'platforms', 'android-34', 'android.jar');
        const src = path.join(this.root, '.cypress-mobile', 'android', 'demo');
        const java = (name) => path.join(this.java, 'bin', name + '.exe');
        const file = (name) => path.join(tmp, name);
        try {
            fs.mkdirSync(file('classes'));
            fs.mkdirSync(file('dex'));
            this.invoke(java('javac'), ['-source', '8', '-target', '8', '-classpath', jar, '-d', file('classes'), path.join(src, 'MainActivity.java')]);
            this.invoke(java('jar'), ['cf', file('classes.jar'), '-C', file('classes'), '.']);
            this.invoke(path.join(tools, 'd8.bat'), ['--min-api', '23', '--lib', jar, '--output', file('dex'), file('classes.jar')]);
            this.invoke(path.join(tools, 'aapt2.exe'), ['link', '-I', jar, '--manifest', path.join(src, 'AndroidManifest.xml'), '-o', file('unsigned.apk')]);
            this.invoke(java('jar'), ['uf', file('unsigned.apk'), '-C', file('dex'), 'classes.dex']);
            this.invoke(path.join(tools, 'zipalign.exe'), ['-f', '-p', '4', file('unsigned.apk'), file('aligned.apk')]);
            // Keep the project-local debug signing key so rebuilt APKs can update the test app.
            const key = path.join(this.projectDir, 'demo.jks');
            if (!fs.existsSync(key))
                this.invoke(java('keytool'), ['-genkeypair', '-keystore', key, '-storepass', 'android', '-keypass', 'android', '-alias', 'androiddebugkey', '-dname', 'CN=Cypress Mobile Demo', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '3650', '-noprompt']);
            this.invoke(path.join(tools, 'apksigner.bat'), ['sign', '--ks', key, '--ks-pass', 'pass:android', '--key-pass', 'pass:android', '--out', file('demo.apk'), file('aligned.apk')]);
            this.invoke(path.join(tools, 'apksigner.bat'), ['verify', '--verbose', file('demo.apk')]);
            fs.renameSync(file('demo.apk'), this.demo);
        }
        finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }
    state() {
        if (!fs.existsSync(this.stateFile))
            return;
        const value = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
        if (!devices.selectionFromAvd(this.baseAvd, value?.avd) || !verifyState(value, value.avd))
            throw new Error('Invalid native process state; inspect ' + this.stateFile);
        // Never use arbitrary executable paths from editable state as ownership evidence.
        if (value.emulatorExe !== this.emulator || value.appiumEntry !== this.bin('appium') || value.log !== path.join(this.projectDir, 'appium.log'))
            throw new Error('Native state does not match managed toolchain or project paths');
        return value;
    }
    save(state) {
        fs.mkdirSync(this.projectDir, { recursive: true });
        const temp = this.stateFile + '.' + randomUUID() + '.tmp';
        fs.writeFileSync(temp, JSON.stringify(state, null, 2) + '\n', { flag: 'wx' });
        fs.renameSync(temp, this.stateFile);
    }
    async startProcess(file, args, prefix) {
        const out = fs.openSync(path.join(this.projectDir, prefix + '.out.log'), 'a');
        const err = fs.openSync(path.join(this.projectDir, prefix + '.err.log'), 'a');
        try {
            const child = spawn(file, args, { cwd: this.root, env: this.env(), detached: true, windowsHide: true, stdio: ['ignore', out, err] });
            await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
            if (!child.pid)
                throw new Error('Process failed to start: ' + file);
            child.unref();
            return child.pid;
        }
        finally {
            fs.closeSync(out);
            fs.closeSync(err);
        }
    }
    adbRun(serial, args, allowFailure = true) {
        return this.invoke(this.adb, ['-s', serial, ...args], { capture: true, allowFailure, timeout: 8000 });
    }
    ownAvd(state) {
        if (!fs.existsSync(this.adb))
            return false;
        const result = this.adbRun(state.serial, ['emu', 'avd', 'name']);
        return result.status === 0 && result.stdout.split(/\r?\n/).some(line => line.trim() === state.avd);
    }
    alive(pid) {
        if (!pid)
            return false;
        try {
            process.kill(pid, 0);
            return true;
        }
        catch (error) {
            return error.code === 'EPERM';
        }
    }
    processMatches(pid, tokens) {
        if (!pid || !this.alive(pid))
            return false;
        const result = this.ps('[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $p=Get-CimInstance Win32_Process -Filter ("ProcessId="+$env:CM_PID); if ($p) { $p.CommandLine }', { env: { CM_PID: String(pid) }, capture: true, allowFailure: true, timeout: 15000 });
        const line = result.stdout.toLowerCase();
        return result.status === 0 && tokens.every(token => line.includes(token.toLowerCase()));
    }
    terminate(pid, tokens) {
        if (!pid || !this.alive(pid))
            return true;
        if (!this.processMatches(pid, tokens)) {
            console.warn('Refusing to terminate PID ' + pid + ' because its managed process identity could not be verified.');
            return false;
        }
        return this.invoke('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { allowFailure: true, capture: true, timeout: 15000 }).status === 0 || !this.alive(pid);
    }
    async stopState(state) {
        const appium = this.terminate(state.appiumPid, [state.appiumEntry, state.log]);
        const owned = this.ownAvd(state);
        if (owned) {
            this.adbRun(state.serial, ['emu', 'kill']);
            // Quick Boot may save several GB when exiting. Give the owned emulator
            // extra time to exit gracefully rather than interrupt a snapshot write.
            const deadline = Date.now() + (state.bootMode === 'quick' ? 90_000 : 10_000);
            while (Date.now() < deadline) {
                const stillOwned = this.ownAvd(state);
                const stillExiting = state.bootMode === 'quick' && (this.alive(state.emulatorPid) || !await portAvailable(state.consolePort) || !await portAvailable(state.consolePort + 1));
                if (!stillOwned && !stillExiting)
                    break;
                await sleep(500);
            }
            if (state.bootMode === 'quick' && (this.alive(state.emulatorPid) || this.ownAvd(state)))
                console.warn('Quick Boot shutdown did not finish in time; snapshot save is not guaranteed.');
        }
        const emulator = this.terminate(state.emulatorPid, [state.emulatorExe, state.avd]);
        const okay = appium && emulator && !this.ownAvd(state);
        if (okay)
            fs.rmSync(this.stateFile, { force: true });
        return okay;
    }
    async withLifecycleLock(callback) {
        await fsp.mkdir(this.projectDir, { recursive: true });
        const lock = path.join(this.projectDir, 'lifecycle.lock');
        try {
            await fsp.mkdir(lock);
        }
        catch {
            throw new Error('Another up/down operation may be running. Do not remove ' + lock + ' until you confirm it is inactive.');
        }
        try {
            return await callback();
        }
        finally {
            await fsp.rmdir(lock);
        }
    }
    async down() {
        return this.withLifecycleLock(() => this.downUnlocked());
    }
    async downUnlocked() {
        const state = this.state();
        if (!state) {
            console.log('Android stack is not running for this project.');
            return 0;
        }
        return await this.stopState(state) ? 0 : 1;
    }
    booted(state) {
        return this.ownAvd(state) && this.adbRun(state.serial, ['shell', 'getprop', 'sys.boot_completed']).stdout.trim() === '1';
    }
    androidServicesReady(state) {
        if (!this.booted(state))
            return false;
        const pm = this.adbRun(state.serial, ['shell', 'pm', 'path', 'android']);
        return pm.status === 0 && /^package:/m.test(pm.stdout);
    }
    async appiumReady(state) {
        try {
            const response = await fetch('http://127.0.0.1:' + state.appiumPort + '/status', { signal: AbortSignal.timeout(2500) });
            return response.ok && (await response.json()).value?.ready === true;
        }
        catch {
            return false;
        }
    }
    async ready(state) {
        return this.processMatches(state.appiumPid, [state.appiumEntry, state.log]) && this.androidServicesReady(state) && await this.appiumReady(state);
    }
    async healthChecks(state) {
        const checks = [];
        const check = (name, okay, detail) => { checks.push({ name, status: okay ? 'PASS' : 'FAIL', detail }); };
        const owned = this.ownAvd(state);
        check('Managed emulator', owned, owned ? state.avd : 'AVD ownership could not be verified; no further device commands sent');
        if (owned) {
            const adb = this.adbRun(state.serial, ['get-state']);
            const online = adb.status === 0 && adb.stdout.trim() === 'device';
            check('ADB device online', online, online ? state.serial : 'ADB transport is unavailable');
            if (online) {
                const boot = this.adbRun(state.serial, ['shell', 'getprop', 'sys.boot_completed']);
                const booted = boot.status === 0 && boot.stdout.trim() === '1';
                check('Android boot completed', booted, booted ? 'sys.boot_completed=1' : 'Android has not finished booting');
                const pm = booted ? this.adbRun(state.serial, ['shell', 'pm', 'path', 'android']) : undefined;
                const services = !!pm && pm.status === 0 && /^package:/m.test(pm.stdout);
                check('Android package manager', services, services ? 'Responsive' : 'Android services not ready');
                const api = this.adbRun(state.serial, ['shell', 'getprop', 'ro.build.version.sdk']);
                const expected = String(devices.apiLevel(devices.selectionFromAvd(this.baseAvd, state.avd).android));
                check('Android API level', api.status === 0 && api.stdout.trim() === expected, 'Expected ' + expected + '; reported ' + (api.status === 0 ? api.stdout.trim() || 'unknown' : 'unknown'));
                const screen = screenState(this.adbRun(state.serial, ['shell', 'dumpsys', 'power']));
                checks.push({ name: 'Device screen', status: screen === 'awake' ? 'PASS' : 'WARN', detail: screen === 'awake' ? 'Awake' : screen === 'asleep' ? 'Asleep or dozing; check the emulator screen' : 'Unable to determine screen state' });
            }
        }
        const appiumOwned = this.processMatches(state.appiumPid, [state.appiumEntry, state.log]);
        check('Managed Appium process', appiumOwned, appiumOwned ? 'Verified' : 'Appium process identity could not be verified');
        const appium = appiumOwned && await this.appiumReady(state);
        check('Appium server', appium, appium ? 'Ready at http://127.0.0.1:' + state.appiumPort : 'Not ready (server check only, not a UiAutomator2 session test)');
        return checks;
    }
    prepareDisplay(state) {
        // Only at new stack startup, never during an existing Cypress/Appium session.
        if (!this.ownAvd(state))
            throw new Error('Managed AVD ownership lost before screen setup');
        const stayOn = this.adbRun(state.serial, ['shell', 'svc', 'power', 'stayon', 'true']);
        if (stayOn.status !== 0)
            console.warn('Could not enable stay-awake while charging on the emulator.');
        this.adbRun(state.serial, ['shell', 'input', 'keyevent', '224']);
        this.adbRun(state.serial, ['shell', 'input', 'keyevent', '82']);
        const screen = screenState(this.adbRun(state.serial, ['shell', 'dumpsys', 'power']));
        if (screen !== 'awake')
            console.warn('Device screen state: ' + screen + '. If black, check the emulator display before running tests.');
        for (const name of ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale'])
            this.adbRun(state.serial, ['shell', 'settings', 'put', 'global', name, '0']);
    }
    async bootAndroid(state, mode) {
        state.bootMode = mode;
        delete state.bootMs;
        const profile = devices.profile(this.selection.device);
        const args = ['-avd', this.avd, '-port', String(this.consolePort), '-accel', 'on', '-gpu', 'auto', ...bootFlags(mode), '-no-audio', '-no-boot-anim', '-no-metrics', '-skin', profile.width + 'x' + profile.height];
        if (state.headless)
            args.push('-no-window');
        console.log(mode === 'quick' ? 'Boot policy: Quick Boot (emulator may cold boot if no valid snapshot exists)' : 'Boot policy: Cold Boot (snapshots disabled)');
        const started = Date.now();
        state.emulatorPid = await this.startProcess(this.emulator, args, 'emulator');
        this.save(state);
        console.log('Waiting for Android boot and services (up to 8 minutes)...');
        const deadline = Date.now() + 480_000;
        let stable = 0;
        while (stable < 2) {
            if (Date.now() > deadline)
                throw new Error('Android boot/services timed out; inspect ' + this.projectDir + ' logs');
            stable = this.androidServicesReady(state) ? stable + 1 : 0;
            if (stable < 2) {
                if (Date.now() - started > 15_000 && !this.alive(state.emulatorPid) && !this.ownAvd(state))
                    throw new Error('Emulator exited before Android was ready; inspect emulator logs');
                await sleep(2000);
            }
        }
        state.bootMs = Date.now() - started;
        this.save(state);
        console.log('Android services ready in ' + (state.bootMs / 1000).toFixed(1) + 's (selected policy: ' + mode + ')');
    }
    async bootWithFallback(state, mode) {
        try {
            await this.bootAndroid(state, mode);
        }
        catch (error) {
            if (mode === 'cold')
                throw error;
            console.warn('Quick Boot attempt failed: ' + error.message + '. Attempting one Cold Boot fallback.');
            if (!await this.stopState(state))
                throw new Error('Quick Boot failed and the owned stack could not be stopped safely; inspect logs');
            delete state.emulatorPid;
            await this.assertStartupPorts(state.appiumPort, state.consolePort);
            await this.bootAndroid(state, 'cold');
        }
    }
    async assertStartupPorts(appium, consolePort) {
        for (const port of [appium, consolePort, consolePort + 1])
            if (!await portAvailable(port))
                throw new Error('Port ' + port + ' is occupied; choose MOBILE_APPIUM_PORT or MOBILE_EMULATOR_PORT or stop the conflicting stack explicitly');
    }
    verifyAndroidApi(state) {
        const result = this.adbRun(state.serial, ['shell', 'getprop', 'ro.build.version.sdk']);
        const expected = String(devices.apiLevel(this.selection.android));
        if (result.status !== 0 || result.stdout.trim() !== expected)
            throw new Error('Expected Android API ' + expected + ', but ' + state.serial + ' reports ' + (result.stdout.trim() || 'unknown') + '. Check the managed AVD configuration.');
    }
    async up(flags, request = {}) {
        return this.withLifecycleLock(() => this.upUnlocked(flags, request));
    }
    async upUnlocked(flags, request = {}) {
        if (!fs.existsSync(path.join(this.root, 'cypress.mobile.config.cjs')))
            throw new Error('Run cypress-mobile init first');
        const previous = this.state();
        const bootRequest = requestedBootMode(flags);
        const active = previous ? devices.selectionFromAvd(this.baseAvd, previous.avd) : undefined;
        this.selection = devices.resolveDevice(request, active ?? this.lastSelection());
        this.avd = devices.avdName(this.baseAvd, this.selection);
        if (previous && previous.avd !== this.avd)
            throw new Error('Existing stack uses ' + devices.selectionLabel(active) + '. Run cypress-mobile down before switching devices.');
        console.log('Device: ' + devices.selectionLabel(this.selection));
        if (!await this.doctor())
            throw new Error('Host prerequisites failed');
        const accept = flags.has('--accept-android-licenses') || process.env.MOBILE_ACCEPT_ANDROID_LICENSES === '1';
        if (flags.has('--build') && !accept)
            throw new Error('A toolchain refresh requires explicit --accept-android-licenses');
        if (previous) {
            if (previous.appiumPort !== this.appiumPort || previous.consolePort !== this.consolePort)
                throw new Error('Existing state uses different ports; run down before changing ports');
            if (!flags.has('--build') && await this.ready(previous)) {
                if (bootRequest && bootRequest !== (previous.bootMode ?? 'cold'))
                    throw new Error('Existing stack uses ' + (previous.bootMode ?? 'cold') + ' boot policy. Run cypress-mobile down before changing boot policy.');
                this.verifyAndroidApi(previous);
                this.saveSelection();
                console.log('Android is already ready at http://127.0.0.1:' + this.appiumPort);
                console.log('Reusing the running emulator (no boot or snapshot restore). Use down before requesting a fresh boot.');
                if (previous.consolePolicy !== 'hidden-v1')
                    console.log('This stack predates hidden Appium subprocesses; run down and open again to apply the new policy.');
                if (previous.headless === undefined || previous.headless !== (process.env.MOBILE_HEADLESS === '1'))
                    console.log('Existing emulator window mode is unchanged. Run down and open again to apply the requested window mode.');
                return;
            }
            if (!flags.has('--build') && (this.alive(previous.emulatorPid) || this.alive(previous.appiumPid) || this.ownAvd(previous)))
                throw new Error('Existing Android stack is not ready. Run cypress-mobile status and logs; close any active tests, then run down before restarting it.');
            if (!await this.stopState(previous))
                throw new Error('Could not safely stop stale project processes; inspect logs');
        }
        await this.install(accept, flags.has('--build'));
        await this.ensureSystemImage(accept);
        if (!this.acceleration())
            throw new Error('Android hardware acceleration unavailable');
        await this.assertStartupPorts(this.appiumPort, this.consolePort);
        this.createAvd();
        this.buildDemo();
        const state = { version: 1, avd: this.avd, serial: this.serial, appiumPort: this.appiumPort, consolePort: this.consolePort, appiumEntry: this.bin('appium'), emulatorExe: this.emulator, log: path.join(this.projectDir, 'appium.log'), consolePolicy: process.env.MOBILE_WINDOWLESS === '0' ? 'legacy' : 'hidden-v1', headless: process.env.MOBILE_HEADLESS === '1' };
        try {
            await this.bootWithFallback(state, bootRequest ?? 'cold');
            this.verifyAndroidApi(state);
            this.prepareDisplay(state);
            const preload = state.consolePolicy === 'hidden-v1' ? ['--require', path.join(__dirname, 'windowless-preload.js')] : [];
            state.appiumPid = await this.startProcess(process.execPath, [...preload, state.appiumEntry, '--address', '127.0.0.1', '--port', String(this.appiumPort), '--base-path', '/', '--log', state.log], 'appium');
            this.save(state);
            const appiumDeadline = Date.now() + 90_000;
            while (true) {
                if (!this.alive(state.appiumPid) || Date.now() > appiumDeadline)
                    throw new Error('Appium startup failed; inspect ' + state.log);
                if (await this.appiumReady(state)) {
                    if (!this.processMatches(state.appiumPid, [state.appiumEntry, state.log]))
                        throw new Error('Appium status is reachable but managed process identity could not be verified');
                    break;
                }
                await sleep(1000);
            }
            this.saveSelection();
            console.log('Ready: Android emulator ' + this.serial + ' | Appium http://127.0.0.1:' + this.appiumPort);
        }
        catch (error) {
            try {
                if (!await this.stopState(state))
                    console.warn('Some owned processes could not be stopped; run down and inspect logs.');
            }
            catch (cleanupError) {
                console.warn('Cleanup failed: ' + cleanupError.message);
            }
            throw error;
        }
    }
    async status() {
        const state = this.state();
        if (!state) {
            console.log('Not running');
            return 1;
        }
        const checks = await this.healthChecks(state);
        const ready = checks.every(check => check.status !== 'FAIL');
        console.log((ready ? 'Ready' : 'Not ready') + ' — ' + state.serial + ' / Appium ' + state.appiumPort + ' / ' + devices.selectionLabel(devices.selectionFromAvd(this.baseAvd, state.avd)));
        console.log('Boot policy: ' + (state.bootMode ?? 'cold') + (state.bootMs === undefined ? '' : ' | Last Android services ready: ' + (state.bootMs / 1000).toFixed(1) + 's'));
        for (const check of checks)
            console.log(check.status + ' ' + check.name + ' — ' + check.detail);
        console.log('Read-only checks; Appium server readiness does not guarantee an active test session is healthy.');
        return ready ? 0 : 1;
    }
    async logs(follow) {
        const files = ['emulator.out.log', 'emulator.err.log', 'appium.out.log', 'appium.err.log'].map(name => path.join(this.projectDir, name));
        const offsets = new Map();
        do {
            for (const file of files) {
                if (!fs.existsSync(file))
                    continue;
                const size = fs.statSync(file).size;
                const previous = offsets.get(file) ?? Math.max(0, size - 32768);
                if (size <= previous) {
                    offsets.set(file, size);
                    continue;
                }
                const fd = fs.openSync(file, 'r');
                try {
                    const start = Math.max(previous, size - 65536);
                    const data = Buffer.alloc(size - start);
                    fs.readSync(fd, data, 0, data.length, start);
                    process.stdout.write('\n--- ' + path.basename(file) + ' ---\n' + data.toString('utf8'));
                    offsets.set(file, size);
                }
                finally {
                    fs.closeSync(fd);
                }
            }
            if (follow)
                await sleep(1000);
        } while (follow);
        return 0;
    }
    async inspect(flags) {
        const state = this.state();
        if (!state)
            throw new Error('No managed Android stack is running. Run cypress-mobile up or open first.');
        const { makeAdbCommand, runInspector } = require('./inspector.js');
        const verify = () => {
            const current = this.state();
            if (!current || current.appiumPid !== state.appiumPid || current.emulatorPid !== state.emulatorPid ||
                current.avd !== state.avd || current.serial !== state.serial || current.appiumPort !== state.appiumPort || !this.booted(current) ||
                !this.processMatches(current.appiumPid, [current.appiumEntry, current.log])) {
                throw new Error('Managed Android/Appium stack is not ready or changed. Start it, then reopen the inspector.');
            }
        };
        const aapt2 = makeAdbCommand(path.join(this.sdk, 'build-tools', TOOLS, 'aapt2.exe'), [], this.env());
        const pathForTools = (relative) => path.join(this.root, ...relative.split('/'));
        return runInspector({ serial: state.serial, deviceProfile: devices.profile(devices.selectionFromAvd(this.baseAvd, state.avd).device).label, appiumUrl: 'http://127.0.0.1:' + state.appiumPort,
            adb: makeAdbCommand(this.adb, [], this.env()), verify,
            apkTools: { root: this.root, pathForTools, badging: async (relative) => (await aapt2(['dump', 'badging', pathForTools(relative)], 30000)).toString('utf8') } }, !flags.has('--no-browser'));
    }
    async execute(command, flags, forwarded, request = {}) {
        switch (command) {
            case 'doctor': return await this.doctor() ? 0 : 1;
            case 'up':
                await this.up(flags, request);
                return 0;
            case 'down': return this.down();
            case 'status': return this.status();
            case 'logs': return this.logs(!flags.has('--no-follow'));
            case 'inspect': return this.inspect(flags);
            case 'run':
            case 'open': {
                const { viewerEnabled, headless } = resolveWindowsMode(command, flags);
                if (process.env.MOBILE_HEADLESS === undefined)
                    process.env.MOBILE_HEADLESS = headless ? '1' : '0';
                await this.up(flags, request);
                if (command === 'open')
                    console.log('Mobile Element Inspector: run npx cypress-mobile inspect in a second terminal after tests pause.');
                const config = forwarded.some(a => a === '--config-file' || a.startsWith('--config-file=')) ? [] : ['--config-file', 'cypress.mobile.config.cjs'];
                let status = 1;
                try {
                    status = this.invoke(process.execPath, [this.bin('cypress'), command, '--project', this.root, ...config, ...forwarded], { allowFailure: true, env: { CYPRESS_MOBILE_VIEWER: viewerEnabled ? '1' : '0' } }).status;
                }
                finally {
                    if (flags.has('--stop')) {
                        const down = await this.down();
                        if (status === 0 && down !== 0)
                            status = down;
                    }
                }
                return status;
            }
        }
        throw new Error('Unsupported Windows command ' + command);
    }
}
module.exports = { WindowsNative, resolveWindowsMode, mergeAvdProfile, parseChecksum, verifyState, portAvailable, getPort, requestedBootMode, bootFlags, screenState };
