"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { parseHierarchy } = require('./inspector-selectors.js');
const { Protocol } = require('./protocol.js');
const { isPng } = require('./viewer.js');
const { MAX_APK_BYTES, ApkManager } = require('./apk-manager.js');
const MAX_BUFFER = 16 * 1024 * 1024;
function makeAdbCommand(file, prefix, env = process.env) {
    return (args, timeout = 10000) => new Promise((resolve, reject) => {
        execFile(file, [...prefix, ...args], { env, encoding: 'buffer', shell: false, windowsHide: true, timeout, maxBuffer: MAX_BUFFER }, (error, stdout, stderr) => {
            if (error)
                return reject(new Error('Android command failed or timed out: ' + (String(stderr || '').trim() || String(stdout || '').trim() || error.message).slice(0, 500)));
            resolve(stdout);
        });
    });
}
async function readDeviceInfo(target) {
    // Read actual runtime properties rather than guessing from the selected profile.
    const read = async (prop, pattern) => {
        try {
            const value = (await target.adb(['-s', target.serial, 'shell', 'getprop', prop], 5000)).toString('utf8').trim();
            return pattern.test(value) ? value : null;
        }
        catch {
            return null;
        }
    };
    return { profile: target.deviceProfile ?? 'Managed Android', android: await read('ro.build.version.release', /^[0-9][0-9A-Za-z._-]{0,20}$/), api: await read('ro.build.version.sdk', /^\d{1,3}$/) };
}
function pngDimensions(png) {
    if (!isPng(png) || png.toString('ascii', 12, 16) !== 'IHDR')
        throw new Error('Android did not return a valid PNG screenshot');
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    if (!width || !height || width > 8192 || height > 8192 || width * height > 32_000_000)
        throw new Error('Unsupported Android screenshot dimensions');
    return { width, height };
}
function sessionReader(target) {
    if (!/^emulator-\d{4}$/.test(target.serial))
        throw new Error('Inspector requires the managed emulator serial');
    const parsed = new URL(target.appiumUrl);
    if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || !parsed.port || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash)
        throw new Error('Inspector requires the managed loopback Appium server');
    const protocol = new Protocol(target.appiumUrl, 30000);
    return async () => {
        const value = (await protocol.request('GET', '/sessions', undefined, 5000)).value;
        if (!Array.isArray(value))
            throw new Error('Could not establish Appium session state; do not capture via ADB while a session may be active');
        return value;
    };
}
function makeCapture(target) {
    const sessions = sessionReader(target);
    const protocol = new Protocol(target.appiumUrl, 30000);
    const adb = (args, timeout) => target.adb(['-s', target.serial, ...args], timeout);
    return async () => {
        await target.verify?.();
        const active = await sessions();
        let xml, png, source;
        if (active.length) {
            const matches = active.filter(s => s && (s.capabilities?.udid ?? s.capabilities?.['appium:udid']) === target.serial && typeof s.id === 'string' && s.id.length > 0);
            if (matches.length !== 1)
                throw new Error('Cannot identify a unique active session for this emulator. Wait for tests to finish, or close the other session.');
            // Read only: never create, reset, change context, or delete an active session.
            const route = '/session/' + encodeURIComponent(matches[0].id);
            const raw = (await protocol.request('GET', route + '/source')).value;
            if (typeof raw !== 'string')
                throw new Error('Appium did not return native XML');
            xml = raw;
            const encoded = (await protocol.request('GET', route + '/screenshot')).value;
            if (typeof encoded !== 'string' || encoded.length > MAX_BUFFER * 2)
                throw new Error('Invalid Appium screenshot');
            png = Buffer.from(encoded, 'base64');
            source = 'appium';
        }
        else {
            // uiautomator dump is used only when there is no active Appium session.
            // Keep Android's temporary hierarchy private to this operation.
            const remote = '/data/local/tmp/cypress-mobile-inspector-' + randomUUID() + '.xml';
            try {
                await adb(['shell', 'uiautomator', 'dump', remote], 20000);
                xml = (await adb(['exec-out', 'cat', remote], 10000)).toString('utf8');
                png = await adb(['exec-out', 'screencap', '-p'], 5000);
            }
            finally {
                try {
                    await adb(['shell', 'rm', '-f', remote], 5000);
                }
                catch { }
            }
            if ((await sessions()).length)
                throw new Error('An Appium session started during capture. Wait until tests are idle and refresh again.');
            source = 'adb';
        }
        const dimensions = pngDimensions(png);
        return { source, ...dimensions, png: png.toString('base64'), nodes: parseHierarchy(xml), capturedAt: new Date().toISOString() };
    };
}
class InspectorServer {
    capture;
    assets;
    apk;
    device;
    server;
    started;
    origin = '';
    busy = false;
    route = '/' + randomUUID() + '/';
    constructor(capture, assets = path.join(__dirname, '..', 'templates', 'inspector'), apk, device) {
        this.capture = capture;
        this.assets = assets;
        this.apk = apk;
        this.device = device;
    }
    async request(req, res) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
        const send = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
        if (req.headers.host !== new URL(this.origin).host || (req.headers.origin && req.headers.origin !== this.origin)) {
            send(403, { error: 'Local inspector requests only' });
            return;
        }
        const pathname = new URL(req.url || '/', this.origin).pathname;
        if (pathname === this.route + 'device') {
            if (req.method !== 'GET') {
                send(405, { error: 'Method not allowed' });
                return;
            }
            send(200, this.device ?? { profile: 'Managed Android', android: null, api: null });
            return;
        }
        if (pathname === this.route + 'apk/status') {
            if (req.method !== 'GET') {
                send(405, { error: 'Method not allowed' });
                return;
            }
            send(200, { enabled: !!this.apk, app: this.apk?.status() ?? null, maxBytes: MAX_APK_BYTES });
            return;
        }
        const apkAction = ['load', 'install', 'generate'].find(action => pathname === this.route + 'apk/' + action);
        if (apkAction) {
            if (!this.apk) {
                send(501, { error: 'APK management is not available for this inspector.' });
                return;
            }
            // Mutating endpoints require a same-origin POST and the random URL token.
            if (req.method !== 'POST' || req.headers.origin !== this.origin) {
                send(403, { error: 'Use the local inspector APK controls' });
                return;
            }
            if (this.busy) {
                send(409, { error: 'Another inspector operation is already in progress' });
                return;
            }
            const lengthHeader = req.headers['content-length'];
            const length = typeof lengthHeader === 'string' && /^\d+$/.test(lengthHeader) ? Number(lengthHeader) : NaN;
            const limit = apkAction === 'load' ? MAX_APK_BYTES : 1024;
            if (!Number.isSafeInteger(length) || length < 1 || length > limit || req.headers['transfer-encoding']) {
                res.setHeader('Connection', 'close');
                send(413, { error: apkAction === 'load' ? 'Select a nonempty APK no larger than 512 MiB.' : 'Invalid request size' });
                return;
            }
            const mediaType = apkAction === 'load' ? 'application/vnd.android.package-archive' : 'application/json';
            if (req.headers['content-type'] !== mediaType) {
                send(415, { error: 'Unexpected request content type' });
                return;
            }
            this.busy = true;
            try {
                if (apkAction === 'load') {
                    const name = req.headers['x-apk-name'];
                    if (typeof name !== 'string')
                        throw Object.assign(new Error('Missing APK filename'), { status: 400 });
                    send(200, await this.apk.load(req, name, length));
                }
                else {
                    const chunks = [];
                    let received = 0;
                    for await (const raw of req) {
                        const chunk = Buffer.from(raw);
                        received += chunk.length;
                        if (received > 1024)
                            throw Object.assign(new Error('Request too large'), { status: 413 });
                        chunks.push(chunk);
                    }
                    let data;
                    try {
                        data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                    }
                    catch {
                        throw Object.assign(new Error('Invalid APK action'), { status: 400 });
                    }
                    if (typeof data?.id !== 'string' || !/^[a-f0-9-]{36}$/.test(data.id) || Object.keys(data).length !== 1)
                        throw Object.assign(new Error('Select an APK first'), { status: 400 });
                    send(200, apkAction === 'install' ? await this.apk.install(data.id) : await this.apk.generate(data.id));
                }
            }
            catch (error) {
                const err = error;
                if (!res.destroyed && !res.headersSent)
                    send(err.status && err.status >= 400 && err.status <= 599 ? err.status : 503, { error: err.message || 'APK operation failed' });
            }
            finally {
                this.busy = false;
            }
            return;
        }
        if (pathname === this.route + 'capture') {
            if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') {
                send(405, { error: 'Use the inspector Refresh button' });
                return;
            }
            // No request payload is necessary. Drain at most a tiny body.
            if (Number(req.headers['content-length'] || 0) > 1024 || req.headers['transfer-encoding']) {
                send(413, { error: 'Unexpected inspector request body' });
                return;
            }
            req.resume();
            if (this.busy) {
                send(409, { error: 'Capture already in progress' });
                return;
            }
            this.busy = true;
            try {
                send(200, await this.capture());
            }
            catch (error) {
                send(503, { error: error.message || 'Capture failed' });
            }
            finally {
                this.busy = false;
            }
            return;
        }
        if (req.method !== 'GET') {
            send(405, { error: 'Method not allowed' });
            return;
        }
        const files = { '': ['index.html', 'text/html; charset=utf-8'], 'app.js': ['app.js', 'text/javascript; charset=utf-8'], 'style.css': ['style.css', 'text/css; charset=utf-8'] };
        const filename = pathname.startsWith(this.route) ? pathname.slice(this.route.length) : '!';
        if (!Object.hasOwn(files, filename)) {
            send(404, { error: 'Not found' });
            return;
        }
        const [file, type] = files[filename];
        res.writeHead(200, { 'Content-Type': type });
        res.end(fs.readFileSync(path.join(this.assets, file)));
    }
    url() {
        if (this.started)
            return this.started;
        const server = http.createServer((req, res) => { void this.request(req, res).catch(() => { if (!res.headersSent)
            res.writeHead(500); res.end(); }); });
        this.server = server;
        server.requestTimeout = 180000;
        server.headersTimeout = 10000;
        this.started = new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', () => {
                server.removeListener('error', reject);
                const address = server.address();
                if (!address || typeof address === 'string') {
                    server.close();
                    reject(new Error('Invalid inspector address'));
                    return;
                }
                this.origin = 'http://127.0.0.1:' + address.port;
                resolve(this.origin + this.route);
            });
        });
        return this.started;
    }
    async close() {
        if (this.started)
            try {
                await this.started;
            }
            catch { }
        const server = this.server;
        this.server = undefined;
        this.started = undefined;
        if (server)
            await new Promise(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    }
}
async function runInspector(target, launchBrowser = true) {
    await target.verify?.();
    const manager = target.apkTools ? new ApkManager(target.apkTools, { serial: target.serial, adb: target.adb, verify: target.verify, sessions: sessionReader(target) }) : undefined;
    const device = await readDeviceInfo(target);
    await target.verify?.();
    const inspector = new InspectorServer(makeCapture(target), undefined, manager, device);
    const url = await inspector.url();
    console.log('Mobile Element Inspector: ' + url);
    console.log('Navigate on the emulator, pause tests, then click Refresh. Close Cypress sessions before Install & Launch. Ctrl+C closes only the inspector.');
    if (launchBrowser) {
        // No shell/terminal window. The printed link is always available as fallback.
        const child = spawn(process.platform === 'win32' ? 'explorer.exe' : 'xdg-open', [url], { windowsHide: true, stdio: 'ignore', detached: true, shell: false });
        child.once('error', () => console.log('Open the inspector URL above in your browser.'));
        child.unref();
    }
    await new Promise(resolve => {
        const stop = () => { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); void inspector.close().then(resolve); };
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
    });
    return 0;
}
module.exports = { readDeviceInfo, makeAdbCommand, makeCapture, pngDimensions, InspectorServer, runInspector };
