export type MobileAssertion = 'exist' | 'not.exist' | 'be.visible' | 'not.be.visible' | 'be.enabled' | 'be.disabled' | 'have.text' | 'contain.text';
type Runtime = {
  cy: { task: (name: string, arg: unknown, options: {timeout: number; log?: boolean}) => any; visit?: (url:string,options:{log:boolean})=>any };
  Cypress: { env: (name: string) => any; Commands: { add: (name: string, handler: (...args: any[]) => any) => void } };
  afterEach?: (handler: (this: any) => void) => void;
};
type WaitOptions = { timeout?: number };
function installMobileCommands(runtime: Runtime = globalThis as unknown as Runtime) {
  const { Cypress, cy } = runtime;
  if (!Cypress || !cy) throw new Error('installMobileCommands() must run in a Cypress support file');
  const marker = Symbol.for('cypress-mobile.installed');
  if ((cy as any)[marker]) return;
  if ('mobile' in cy) throw new Error('A different plugin already defines cy.mobile');
  const config = () => Cypress.env('cypressMobile') || {};
  function task(name: string, arg: Record<string, unknown> | null = null, options: WaitOptions = {}, log = true) {
    const settings = config();
    const request = settings.requestTimeout ?? 30_000;
    const wait = options.timeout ?? settings.timeout ?? 15_000;
    const budget = name === 'launch'
      ? (settings.sessionTimeout ?? 180_000) + request + 5_000
      : wait + 3 * request + 5_000;
    return cy.task('mobile:' + name, arg, { timeout: budget, log });
  }
  function get(selector: string, options: WaitOptions = {}) {
    // A selector facade, not a DOM subject or a thenable. Each operation queues a new Node task.
    const element = {
      tap() { task('tap', { selector, ...options }, options); return element; },
      type(text: string) { task('type', { selector, text, ...options }, options, false); return element; },
      clear() { task('clear', { selector, ...options }, options); return element; },
      should(assertion: MobileAssertion, expected?: string) {
        task('assert', { selector, assertion, expected, ...options }, options);
        return element;
      },
      text() { return task('text', { selector, ...options }, options); }
    };
    return element;
  }
  const mobile = {
    launchApp: () => {
      // Cypress test isolation clears the AUT. Visit our own preview before each
      // native session, using standard Cypress navigation (no private UI hooks).
      if (config().viewerEnabled && typeof cy.visit === 'function') {
        cy.task('mobile:viewerUrl', null, { timeout: 10000, log: false }).then((url: unknown) => {
          if (typeof url === 'string') return cy.visit!(url, { log: false });
        });
      }
      return task('launch');
    },
    stop: () => task('stop'),
    get,
    pressBack: () => task('back'),
    hideKeyboard: () => task('hideKeyboard'),
    swipe: (direction: 'up'|'down'|'left'|'right', options: {duration?: number} = {}) => task('swipe', { direction, ...options }),
    screenshot: (name?: string) => task('screenshot', { name }),
    source: () => task('source')
  };
  Object.defineProperty(cy, 'mobile', { configurable: true, enumerable: false, value: mobile });
  Object.defineProperty(cy, marker, { value: true });
  // Conventional Cypress custom commands are also provided for teams avoiding the namespace facade.
  Cypress.Commands.add('mobileLaunch', () => mobile.launchApp());
  Cypress.Commands.add('mobileStop', () => mobile.stop());
  Cypress.Commands.add('mobileTap', (selector: string, options: WaitOptions = {}) => task('tap', { selector, ...options }, options));
  Cypress.Commands.add('mobileAssert', (selector: string, assertion: MobileAssertion, expected?: string, options: WaitOptions = {}) =>
    task('assert', { selector, assertion, expected, ...options }, options));
  if (typeof runtime.afterEach === 'function') {
    runtime.afterEach(function () {
      const current = this.currentTest;
      if (current?.state === 'failed' && config().screenshotOnFailure !== false) {
        const name = typeof current.fullTitle === 'function' ? current.fullTitle() : current.title || 'failed-test';
        task('failureScreenshot', { name });
      }
    });
  }
}
module.exports = { installMobileCommands };
