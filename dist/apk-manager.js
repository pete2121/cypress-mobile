"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_APK_BYTES = void 0;
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
exports.MAX_APK_BYTES = 512 * 1024 * 1024;
class ApkError extends Error {
    status;
    constructor(message, status = 400) { super(message); this.status = status; this.name = 'ApkError'; }
}
const packagePattern = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+$/;
const activityPattern = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$/;
function parseBadging(text) {
    const packages = Array.from(text.matchAll(/^\s*package:\s+name='([^']+)'([^\r\n]*)/gm));
    if (packages.length !== 1 || !packagePattern.test(packages[0][1]))
        throw new ApkError('Could not read a valid Android package name from the APK manifest.');
    const packageName = packages[0][1], extras = packages[0][2];
    const launchableActivities = [...new Set(Array.from(text.matchAll(/^\s*launchable-activity:\s+name='([^']+)'/gm), match => {
            const value = match[1];
            return value.startsWith('.') ? packageName + value : !value.includes('.') ? packageName + '.' + value : value;
        }).filter(value => activityPattern.test(value)))];
    if (!launchableActivities.length)
        throw new ApkError('No launchable Android activity found. Choose a standalone app APK with a launcher activity, not a split APK or library.');
    const field = (name) => new RegExp('(?:^|\\s)' + name + "='([^']*)'").exec(extras)?.[1] || '';
    return { packageName, activity: launchableActivities[0], versionName: field('versionName'), versionCode: field('versionCode'), launchableActivities };
}
function uploadedName(encoded) {
    let name;
    try {
        name = decodeURIComponent(encoded);
    }
    catch {
        throw new ApkError('Invalid APK filename.');
    }
    if (!name || name.length > 255 || /[\\/\x00-\x1f\x7f]/.test(name) || !/\.apk$/i.test(name))
        throw new ApkError('Select a standalone .apk file.');
    return name;
}
async function projectDir(root, ...parts) {
    let current = await fsp.realpath(root);
    for (const segment of parts) {
        if (!segment || segment === '.' || segment === '..' || /[\\/\x00]/.test(segment))
            throw new ApkError('Invalid project path.');
        current = path.join(current, segment);
        try {
            await fsp.mkdir(current);
        }
        catch (error) {
            if (error.code !== 'EEXIST')
                throw error;
        }
        const stat = await fsp.lstat(current);
        if (!stat.isDirectory() || stat.isSymbolicLink())
            throw new ApkError('Project path must be a real directory, not a symbolic link: ' + segment);
    }
    return current;
}
async function digestFile(file) {
    const stat = await fsp.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink())
        throw new ApkError('APK path must be a regular file.');
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(file))
        hash.update(chunk);
    return hash.digest('hex');
}
async function writeNew(root, relative, content) {
    const segments = relative.split('/');
    const name = segments.pop();
    const dir = await projectDir(root, ...segments);
    const target = path.join(dir, name);
    try {
        await fsp.writeFile(target, content, { flag: 'wx', encoding: 'utf8' });
        return 'created';
    }
    catch (error) {
        if (error.code !== 'EEXIST')
            throw error;
        const stat = await fsp.lstat(target);
        if (!stat.isFile() || stat.isSymbolicLink())
            throw new ApkError('Refusing to overwrite a non-regular project file: ' + relative);
        return 'kept';
    }
}
function configFiles(app) {
    const configPath = 'cypress.mobile.' + app.key + '.config.cjs';
    const supportPath = 'cypress/support/mobile-apps/' + app.key + '.js';
    const specPath = 'cypress/e2e/mobile-apps/' + app.key + '/launch.cy.js';
    const q = (value) => JSON.stringify(value);
    return [
        { relative: supportPath, content: "const { installMobileCommands } = require('cypress-mobile/support');\ninstallMobileCommands();\n" },
        { relative: specPath, content: "describe(" + q(app.packageName) + ", () => {\n  it('launches the application', () => {\n    cy.mobile.launchApp();\n    cy.mobile.screenshot('app-launched');\n  });\n});\n" },
        { relative: configPath, content: [
                "const { registerMobileTasks } = require('cypress-mobile');",
                "",
                "module.exports = {",
                "  e2e: {",
                "    specPattern: " + q('cypress/e2e/mobile-apps/' + app.key + '/**/*.cy.{js,ts}') + ",",
                "    supportFile: " + q(supportPath) + ",",
                "    setupNodeEvents(on, config) {",
                "      return registerMobileTasks(on, config, {",
                "        app: {",
                "          path: " + q(app.relativePath) + ",",
                "          package: " + q(app.packageName) + ",",
                "          activity: " + q(app.activity),
                "        },",
                "        timeout: 15000,",
                "        screenshotOnFailure: true",
                "      });",
                "    }",
                "  },",
                "  video: false,",
                "  screenshotOnRunFailure: false,",
                "  experimentalInteractiveRunEvents: true",
                "};",
                ""
            ].join('\n') }
    ];
}
class ApkManager {
    tools;
    target;
    maxBytes;
    loaded;
    constructor(tools, target, maxBytes = exports.MAX_APK_BYTES) {
        this.tools = tools;
        this.target = target;
        this.maxBytes = maxBytes;
        if (!/^emulator-\d{4}$/.test(target.serial))
            throw new ApkError('APK management requires the managed emulator.');
    }
    status() { return this.loaded ?? null; }
    current(id) {
        if (!this.loaded || this.loaded.id !== id)
            throw new ApkError('Select and load the APK again. The selection has changed.', 409);
        return this.loaded;
    }
    async verifiedFile(app) {
        const dir = await projectDir(this.tools.root, 'apps');
        const file = path.join(dir, path.basename(app.relativePath));
        if (await digestFile(file) !== app.sha256)
            throw new ApkError('The saved APK has changed. Load it again before continuing.', 409);
    }
    async load(stream, encodedName, declared) {
        const filename = uploadedName(encodedName);
        if (declared !== undefined && (!Number.isSafeInteger(declared) || declared < 4 || declared > this.maxBytes))
            throw new ApkError('APK must be between 4 bytes and ' + Math.floor(this.maxBytes / 1024 / 1024) + ' MiB.', 413);
        const apps = await projectDir(this.tools.root, 'apps');
        const stage = await fsp.mkdtemp(path.join(apps, '.cypress-mobile-upload-'));
        const staged = path.join(stage, 'upload.apk');
        const relative = 'apps/' + path.basename(stage) + '/upload.apk';
        const hash = createHash('sha256');
        let bytes = 0, magic = Buffer.alloc(0);
        try {
            const handle = await fsp.open(staged, 'wx');
            try {
                for await (const raw of stream) {
                    const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
                    bytes += chunk.length;
                    if (bytes > this.maxBytes || (declared !== undefined && bytes > declared))
                        throw new ApkError('APK upload exceeds the allowed size.', 413);
                    if (magic.length < 4)
                        magic = Buffer.concat([magic, chunk.subarray(0, 4 - magic.length)]);
                    hash.update(chunk);
                    await handle.writeFile(chunk);
                }
            }
            finally {
                await handle.close();
            }
            if (bytes < 4 || !magic.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) || (declared !== undefined && bytes !== declared))
                throw new ApkError('Invalid, empty, or incomplete APK upload.');
            await this.target.verify?.();
            const metadata = parseBadging(await this.tools.badging(relative));
            const sha256 = hash.digest('hex');
            const slug = metadata.packageName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 60);
            let key = slug + '-' + sha256.slice(0, 12);
            // Existing paths are never overwritten. Reuse an identical file only.
            for (let attempt = 0;; attempt++) {
                const destination = path.join(apps, key + '.apk');
                try {
                    await fsp.copyFile(staged, destination, fs.constants.COPYFILE_EXCL);
                    break;
                }
                catch (error) {
                    if (error.code !== 'EEXIST')
                        throw error;
                    const stat = await fsp.lstat(destination);
                    if (stat.isFile() && !stat.isSymbolicLink() && stat.size === bytes && await digestFile(destination) === sha256)
                        break;
                    if (attempt >= 3)
                        throw new ApkError('Could not reserve a unique APK filename.', 409);
                    key = slug + '-' + sha256.slice(0, 12) + '-' + randomUUID().slice(0, 8);
                }
            }
            this.loaded = { id: randomUUID(), filename, relativePath: 'apps/' + key + '.apk', bytes, sha256, key, ...metadata };
            return this.loaded;
        }
        finally {
            await fsp.rm(stage, { recursive: true, force: true });
        }
    }
    async ensureIdle() {
        await this.target.verify?.();
        const sessions = await this.target.sessions();
        if (sessions.length)
            throw new ApkError('An Appium session is active. Close Cypress or end its session before installing or launching an APK. The inspector will not stop it for you.', 409);
    }
    async install(id) {
        const app = this.current(id);
        await this.verifiedFile(app);
        await this.ensureIdle();
        const adb = (args, timeout) => this.target.adb(['-s', this.target.serial, ...args], timeout);
        const installed = (await adb(['install', '-r', this.tools.pathForTools(app.relativePath)], 180000)).toString('utf8');
        if (!/^\s*Success\s*$/m.test(installed))
            throw new ApkError('ADB did not confirm APK installation: ' + installed.trim().slice(0, 400), 422);
        try {
            await this.ensureIdle();
            const result = (await adb(['shell', 'am', 'start', '-W', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-n', app.packageName + '/' + app.activity], 30000)).toString('utf8');
            if (!/^\s*Status:\s*ok\s*$/im.test(result) || /^\s*(Error|Exception):/im.test(result))
                throw new Error(result.trim().slice(0, 400) || 'Android did not confirm launch');
            return { installed: true, launched: true, message: 'APK installed and activity launched. Refresh the screen to inspect it.' };
        }
        catch (error) {
            return { installed: true, launched: false, message: 'APK installed, but launch was not confirmed: ' + error.message };
        }
    }
    async generate(id) {
        const app = this.current(id);
        await this.verifiedFile(app);
        const files = configFiles(app);
        const created = [], kept = [];
        for (const file of files) {
            (await writeNew(this.tools.root, file.relative, file.content) === 'created' ? created : kept).push(file.relative);
        }
        const configPath = files[2].relative;
        const config = { configPath, supportPath: files[0].relative, specPath: files[1].relative,
            command: 'npx cypress-mobile open -- --config-file ' + configPath, created, kept };
        app.config = config;
        return config;
    }
}
module.exports = { MAX_APK_BYTES: exports.MAX_APK_BYTES, ApkError, ApkManager, parseBadging, uploadedName, configFiles };
