/// <reference types="cypress" />
export type MobileAssertion = 'exist' | 'not.exist' | 'be.visible' | 'not.be.visible' |
  'be.enabled' | 'be.disabled' | 'have.text' | 'contain.text';
export type WaitOptions = { timeout?: number };
export interface MobileElement {
  tap(): MobileElement;
  type(text: string): MobileElement;
  clear(): MobileElement;
  should(assertion: Exclude<MobileAssertion, 'have.text' | 'contain.text'>): MobileElement;
  should(assertion: 'have.text' | 'contain.text', expected: string): MobileElement;
  text(): Cypress.Chainable<string>;
}
export interface Mobile {
  launchApp(): Cypress.Chainable<null>;
  stop(): Cypress.Chainable<null>;
  get(selector: string, options?: WaitOptions): MobileElement;
  pressBack(): Cypress.Chainable<null>;
  hideKeyboard(): Cypress.Chainable<null>;
  swipe(direction: 'up' | 'down' | 'left' | 'right', options?: { duration?: number }): Cypress.Chainable<null>;
  screenshot(name?: string): Cypress.Chainable<string>;
  source(): Cypress.Chainable<string>;
}
export function installMobileCommands(): void;
declare global {
  namespace Cypress {
    interface cy { readonly mobile: Mobile; }
    interface Chainable {
      mobileLaunch(): Chainable<null>;
      mobileStop(): Chainable<null>;
      mobileTap(selector: string, options?: WaitOptions): Chainable<null>;
      mobileAssert(selector: string, assertion: MobileAssertion, expected?: string, options?: WaitOptions): Chainable<null>;
    }
  }
}
