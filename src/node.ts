import type { ElementRef, WebDriverResponse } from './protocol';
const { Protocol, parseSelector, elementId, isTransient, sleep } = require('./protocol.js') as {
  Protocol: new (url: string, timeout?: number) => {
    request(method: string, route: string, data?: unknown, timeout?: number): Promise<WebDriverResponse>
  };
  parseSelector(selector: string): { using: string; value: string };
  elementId(ref: ElementRef): string;
  isTransient(error: unknown): boolean;
  sleep(ms: number): Promise<void>;
};
const fs = require('node:fs/promises') as typeof import('node:fs/promises');
const path = require('node:path') as typeof import('node:path');

type Assertion = 'exist' | 'not.exist' | 'be.visible' | 'not.be.visible' | 'be.enabled' | 'be.disabled' | 'have.text' | 'contain.text';
type Direction = 'up' | 'down' | 'left' | 'right';
type Options = {
  serverUrl?: string;
  app?: { path?: string; package?: string; activity?: string };
  capabilities?: Record<string, unknown>;
  timeout?: number;
  sessionTimeout?: number;
  requestTimeout?: number;
  artifactsDir?: string;
  screenshotOnFailure?: boolean;
};
type Config = Record<string, any>;
type EventHandler = (event: string, callback: any) => void;
type Arg = { selector?: string; text?: string; assertion?: Assertion; expected?: string; timeout?: number; name?: string; direction?: Direction; duration?: number };
const DEFAULT_TIMEOUT = 15_000;
const DEFAULT_SESSION_TIMEOUT = 180_000;
function finiteTimeout(value: unknown, fallback: number): number {
  const result = value === undefined ? fallback : value;
  if (typeof result !== 'number' || !Number.isInteger(result) || result < 1 || result > 600_000) throw new Error('Timeout must be an integer from 1 through 600000 ms');
  return result;
}
function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(label + ' must be a non-empty string');
  return value;
}
function resolveOptions(options: Options = {}, config: Config = {}) {
  const inDocker = process.env.CYPRESS_MOBILE_DOCKER === '1';
  const nativeWindows = process.env.CYPRESS_MOBILE_BACKEND === 'windows';
  const base = options.serverUrl || process.env.CYPRESS_MOBILE_URL || 'http://127.0.0.1:4723';
  const app = options.app || {
    path: '/opt/cypress-mobile/demo.apk',
    package: 'com.example.cypressmobile',
    activity: '.MainActivity'
  };
  let appPath = app.path;
  // The generated config's demo placeholder resolves differently on each backend.
  if (nativeWindows && appPath === '/opt/cypress-mobile/demo.apk') {
    appPath = process.env.CYPRESS_MOBILE_DEMO_APK;
    if (!appPath) throw new Error('Windows demo APK path is missing; use the cypress-mobile runner');
  }
  // Docker paths refer to the read-only bind; Windows Appium reads the local project.
  if (appPath && !/^https?:\/\//i.test(appPath) && !(nativeWindows ? path.win32.isAbsolute(appPath) : appPath.startsWith('/'))) {
    const relative = appPath.replace(/\\/g, '/');
    if (relative.split('/').includes('..')) throw new Error('Relative APK must stay inside the project directory');
    appPath = nativeWindows ? path.win32.resolve(config.projectRoot || process.cwd(), relative) : '/work/' + relative.replace(/^\.\//, '');
  }
  const caps: Record<string, unknown> = {
    platformName: 'Android',
    'appium:automationName': 'UiAutomator2',
    'appium:deviceName': 'android',
    'appium:udid': process.env.CYPRESS_MOBILE_UDID || 'emulator-5554',
    'appium:noReset': false,
    'appium:newCommandTimeout': 300,
    'appium:autoGrantPermissions': true
  };
  if (appPath) caps['appium:app'] = appPath;
  if (app.package) caps['appium:appPackage'] = app.package;
  if (app.activity) caps['appium:appActivity'] = app.activity;
  Object.assign(caps, options.capabilities || {});
  return {
    serverUrl: base, caps,
    timeout: finiteTimeout(options.timeout, DEFAULT_TIMEOUT),
    sessionTimeout: finiteTimeout(options.sessionTimeout, DEFAULT_SESSION_TIMEOUT),
    requestTimeout: finiteTimeout(options.requestTimeout, 30_000),
    artifactsDir: path.resolve(config.projectRoot || process.cwd(), options.artifactsDir || 'mobile-artifacts'),
    screenshotOnFailure: options.screenshotOnFailure !== false,
    inDocker
  };
}
class AndroidBridge {
  options: ReturnType<typeof resolveOptions>;
  protocol: InstanceType<typeof Protocol>;
  sessionId: string | undefined;
  constructor(options: Options = {}, config: Config = {}) {
    this.options = resolveOptions(options, config);
    this.protocol = new Protocol(this.options.serverUrl, this.options.requestTimeout);
  }
  async sessionRequest(method: string, route: string, data?: unknown, timeout?: number): Promise<any> {
    if (!this.sessionId) throw new Error('No mobile session. Call cy.mobile.launchApp() before interacting with Android.');
    return (await this.protocol.request(method, '/session/' + encodeURIComponent(this.sessionId) + route, data, timeout)).value;
  }
  async launchApp(): Promise<null> {
    await this.stop();
    const response = await this.protocol.request('POST', '/session', {
      capabilities: { alwaysMatch: this.options.caps, firstMatch: [{}] }
    }, this.options.sessionTimeout);
    const id = response.value?.sessionId || response.sessionId;
    if (typeof id !== 'string' || !id) throw new Error('Appium did not return a session ID');
    this.sessionId = id;
    return null;
  }
  async stop(): Promise<null> {
    if (!this.sessionId) return null;
    const id = this.sessionId;
    try {
      await this.protocol.request('DELETE', '/session/' + encodeURIComponent(id));
      this.sessionId = undefined;
    } catch (error) {
      if ((error as { code?: string }).code === 'invalid session id') this.sessionId = undefined;
      else throw error;
    }
    return null;
  }
  async cleanup(): Promise<void> {
    try { await this.stop(); }
    catch (error) { console.warn('[cypress-mobile] session cleanup:', (error as Error).message); }
  }
  async find(selector: string, deadline: number): Promise<string> {
    const locator = parseSelector(selector);
    const remaining = Math.max(1, Math.min(this.options.requestTimeout, deadline - Date.now()));
    const ref = await this.sessionRequest('POST', '/element', locator, remaining);
    return elementId(ref);
  }
  async inspect(id: string, route: string, deadline: number): Promise<any> {
    const remaining = Math.max(1, Math.min(this.options.requestTimeout, deadline - Date.now()));
    return this.sessionRequest('GET', '/element/' + encodeURIComponent(id) + route, undefined, remaining);
  }
  async poll<T>(description: string, arg: Arg, predicate: (deadline: number) => Promise<{ done: boolean; value?: T }>): Promise<T> {
    const timeout = finiteTimeout(arg.timeout, this.options.timeout);
    const deadline = Date.now() + timeout;
    do {
      try {
        const result = await predicate(deadline);
        if (result.done) return result.value as T;
      } catch (error) {
        if (!isTransient(error)) throw error;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await sleep(Math.min(200, remaining));
    } while (Date.now() < deadline);
    throw new Error('Timed out after ' + timeout + ' ms: ' + description);
  }
  async readyElement(arg: Arg): Promise<string> {
    const selector = requiredString(arg.selector, 'selector');
    return this.poll<string>('waiting for visible and enabled ' + selector, arg, async deadline => {
      const id = await this.find(selector, deadline);
      const visible = await this.inspect(id, '/displayed', deadline);
      const enabled = visible && await this.inspect(id, '/enabled', deadline);
      return { done: !!enabled, value: id };
    });
  }
  async tap(arg: Arg): Promise<null> {
    const id = await this.readyElement(arg);
    await this.sessionRequest('POST', '/element/' + encodeURIComponent(id) + '/click', {});
    return null;
  }
  async type(arg: Arg): Promise<null> {
    if (typeof arg.text !== 'string') throw new Error('type() expects a string');
    const id = await this.readyElement(arg);
    await this.sessionRequest('POST', '/element/' + encodeURIComponent(id) + '/value', { text: arg.text });
    return null;
  }
  async clear(arg: Arg): Promise<null> {
    const id = await this.readyElement(arg);
    await this.sessionRequest('POST', '/element/' + encodeURIComponent(id) + '/clear', {});
    return null;
  }
  async text(arg: Arg): Promise<string> {
    const selector = requiredString(arg.selector, 'selector');
    return this.poll<string>('reading text of ' + selector, arg, async deadline => {
      const id = await this.find(selector, deadline);
      return { done: true, value: String(await this.inspect(id, '/text', deadline)) };
    });
  }
  async assert(arg: Arg): Promise<null> {
    const selector = requiredString(arg.selector, 'selector');
    const assertion = arg.assertion;
    if (!assertion || !['exist','not.exist','be.visible','not.be.visible','be.enabled','be.disabled','have.text','contain.text'].includes(assertion)) {
      throw new Error('Unsupported mobile assertion: ' + assertion);
    }
    if (['have.text','contain.text'].includes(assertion) && typeof arg.expected !== 'string') throw new Error(assertion + ' requires expected text');
    await this.poll('expected ' + selector + ' to ' + assertion + (arg.expected === undefined ? '' : ' ' + JSON.stringify(arg.expected)), arg, async deadline => {
      let id: string;
      try { id = await this.find(selector, deadline); }
      catch (error) {
        if ((error as { code?: string }).code === 'no such element' && ['not.exist','not.be.visible'].includes(assertion)) return { done: true };
        throw error;
      }
      switch (assertion) {
        case 'exist': return { done: true };
        case 'not.exist': return { done: false };
        case 'be.visible': return { done: (await this.inspect(id, '/displayed', deadline)) === true };
        case 'not.be.visible': return { done: (await this.inspect(id, '/displayed', deadline)) === false };
        case 'be.enabled': return { done: (await this.inspect(id, '/enabled', deadline)) === true };
        case 'be.disabled': return { done: (await this.inspect(id, '/enabled', deadline)) === false };
        case 'have.text': return { done: (await this.inspect(id, '/text', deadline)) === arg.expected };
        case 'contain.text': return { done: String(await this.inspect(id, '/text', deadline)).includes(arg.expected!) };
      }
    });
    return null;
  }
  async back(): Promise<null> {
    await this.sessionRequest('POST', '/back', {});
    return null;
  }
  async hideKeyboard(): Promise<null> {
    const shown = await this.sessionRequest('GET', '/appium/device/is_keyboard_shown');
    if (shown) await this.sessionRequest('POST', '/appium/device/hide_keyboard', {});
    return null;
  }
  async swipe(arg: Arg): Promise<null> {
    if (!arg.direction || !['up','down','left','right'].includes(arg.direction)) throw new Error('swipe() expects up, down, left or right');
    const duration = finiteTimeout(arg.duration, 500);
    if (duration > 5_000) throw new Error('Swipe duration must be <= 5000 ms');
    const rect = await this.sessionRequest('GET', '/window/rect');
    const width = Number(rect.width), height = Number(rect.height);
    if (!(width > 0 && height > 0)) throw new Error('Invalid Android window size');
    const x = Math.round(width / 2), y = Math.round(height / 2);
    const l = Math.round(width * 0.2), r = Math.round(width * 0.8), t = Math.round(height * 0.2), b = Math.round(height * 0.8);
    const points = { up: [x,b,x,t], down: [x,t,x,b], left: [r,y,l,y], right: [l,y,r,y] }[arg.direction];
    await this.sessionRequest('POST', '/actions', { actions: [{ type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' }, actions: [
      { type: 'pointerMove', duration: 0, x: points[0], y: points[1], origin: 'viewport' },
      { type: 'pointerDown', button: 0 }, { type: 'pause', duration: 100 },
      { type: 'pointerMove', duration, x: points[2], y: points[3], origin: 'viewport' },
      { type: 'pointerUp', button: 0 }
    ] }] });
    await this.sessionRequest('DELETE', '/actions');
    return null;
  }
  async screenshot(arg: Arg = {}): Promise<string> {
    const encoded = await this.sessionRequest('GET', '/screenshot');
    if (typeof encoded !== 'string') throw new Error('Invalid Appium screenshot');
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length < 8 || !bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error('Appium screenshot is not PNG');
    const name = (arg.name || 'android').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^\.+/, '').slice(0,100) || 'android';
    await fs.mkdir(this.options.artifactsDir, { recursive: true });
    const output = path.join(this.options.artifactsDir, name + '-' + Date.now() + '-' + require('node:crypto').randomUUID().slice(0,8) + '.png');
    await fs.writeFile(output, bytes, { flag: 'wx' });
    return output;
  }
  async failureScreenshot(arg: Arg): Promise<string | null> {
    if (!this.options.screenshotOnFailure || !this.sessionId) return null;
    try { return await this.screenshot(arg); }
    catch (error) { console.warn('[cypress-mobile] failure screenshot:', (error as Error).message); return null; }
  }
  async source(): Promise<string> { return String(await this.sessionRequest('GET', '/source')); }
  tasks() {
    return {
      'mobile:launch': () => this.launchApp(),
      'mobile:stop': () => this.stop(),
      'mobile:tap': (a: Arg) => this.tap(a),
      'mobile:type': (a: Arg) => this.type(a),
      'mobile:clear': (a: Arg) => this.clear(a),
      'mobile:text': (a: Arg) => this.text(a),
      'mobile:assert': (a: Arg) => this.assert(a),
      'mobile:back': () => this.back(),
      'mobile:hideKeyboard': () => this.hideKeyboard(),
      'mobile:swipe': (a: Arg) => this.swipe(a),
      'mobile:screenshot': (a: Arg) => this.screenshot(a),
      'mobile:failureScreenshot': (a: Arg) => this.failureScreenshot(a),
      'mobile:source': () => this.source()
    };
  }
}
function registerMobileTasks(on: EventHandler, config: Config, options: Options = {}): Config {
  const bridge = new AndroidBridge(options, config);
  const { createManagedViewer } = require('./viewer.js') as {createManagedViewer(): {url():Promise<string>;close():Promise<void>;captureStep():Promise<boolean>;publish(frame:Buffer):void}|undefined};
  const viewer = createManagedViewer();
  const tasks: Record<string,(arg:any)=>Promise<any>> = bridge.tasks();
  if (viewer) {
    // All captures happen AFTER a successful action, while Cypress is waiting
    // for the task. HTTP requests never touch the Android device.
    for (const name of ['launch','tap','type','clear','back','hideKeyboard','swipe','screenshot','failureScreenshot']) {
      const key = 'mobile:'+name;
      const original = tasks[key];
      tasks[key] = async arg => {
        const result = await original(arg);
        try {
          if (name==='screenshot' || name==='failureScreenshot') {
            if (typeof result==='string') viewer.publish(await fs.readFile(result));
          } else await viewer.captureStep();
        } catch { /* A preview failure must never fail a test. */ }
        return result;
      };
    }
  }
  on('task', {
    ...tasks,
    'mobile:viewerUrl': async () => {
      if (!viewer) return null;
      try { return await viewer.url(); }
      catch (error) { console.warn('[cypress-mobile] could not start viewer:', (error as Error).message); return null; }
    }
  });
  on('after:spec', () => bridge.cleanup());
  // Keep the screen visible after spec completion; close when Cypress exits.
  on('after:run', async () => { try { await bridge.cleanup(); } finally { await viewer?.close(); } });
  config.env = { ...(config.env || {}), cypressMobile: {
    timeout: bridge.options.timeout,
    sessionTimeout: bridge.options.sessionTimeout,
    requestTimeout: bridge.options.requestTimeout,
    screenshotOnFailure: bridge.options.screenshotOnFailure,
    viewerEnabled: !!viewer
  } };
  return config;
}
function defineMobileConfig<T extends Options>(options: T): T { return options; }
module.exports = { registerMobileTasks, defineMobileConfig, AndroidBridge };
