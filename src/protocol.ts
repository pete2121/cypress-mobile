export type Locator = { using: string; value: string };
export type ElementRef = { [key: string]: string };
export type WebDriverResponse = { value?: any; sessionId?: string };
const ELEMENT_KEY = 'element-6066-11e4-a52e-4f735466cecf';

class WebDriverError extends Error {
  code: string;
  status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'WebDriverError';
    this.code = code;
    this.status = status;
  }
}
function parseSelector(selector: string): Locator {
  if (typeof selector !== 'string' || !selector.trim()) throw new Error('Mobile selector must be a non-empty string');
  const strategies: [string, string][] = [
    ['~', 'accessibility id'], ['id=', 'id'], ['xpath=', 'xpath'],
    ['android=', '-android uiautomator'], ['class=', 'class name']
  ];
  for (const [prefix, using] of strategies) {
    if (selector.startsWith(prefix)) {
      const value = selector.slice(prefix.length);
      if (!value.trim()) throw new Error('Empty mobile selector after ' + prefix);
      return { using, value };
    }
  }
  throw new Error('Unsupported mobile selector: ' + selector + '. Use ~accessibilityId, id=, xpath=, android=, or class=');
}
function elementId(ref: ElementRef): string {
  const id = ref?.[ELEMENT_KEY] || ref?.ELEMENT;
  if (!id) throw new Error('Appium returned an invalid element reference');
  return id;
}
function isTransient(error: unknown): boolean {
  return error instanceof WebDriverError && ['no such element', 'stale element reference'].includes(error.code);
}
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
class Protocol {
  base: string;
  requestTimeout: number;
  constructor(url: string, requestTimeout = 30_000) {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Appium URL must use HTTP or HTTPS');
    if (parsed.search || parsed.hash) throw new Error('Appium URL cannot contain a query or fragment');
    this.base = parsed.href.replace(/\/$/, '');
    this.requestTimeout = requestTimeout;
  }
  async request(method: string, route: string, data?: unknown, timeout = this.requestTimeout): Promise<WebDriverResponse> {
    let response: Response;
    try {
      response = await fetch(this.base + route, {
        method, headers: { 'Content-Type': 'application/json' },
        body: data === undefined ? undefined : JSON.stringify(data),
        signal: AbortSignal.timeout(timeout)
      });
    } catch (error) {
      throw new Error('Cannot reach Appium at ' + this.base + route + ': ' + (error as Error).message);
    }
    let payload: WebDriverResponse;
    try { payload = await response.json() as WebDriverResponse; }
    catch { throw new Error('Appium returned non-JSON HTTP ' + response.status + ' for ' + method + ' ' + route); }
    if (!payload || typeof payload !== 'object') throw new Error('Invalid Appium response');
    if (!response.ok || payload.value?.error) {
      const value = payload.value || {};
      throw new WebDriverError(value.message || 'Appium HTTP ' + response.status, value.error || 'unknown error', response.status);
    }
    return payload;
  }
}
module.exports = { Protocol, WebDriverError, parseSelector, elementId, isTransient, sleep, ELEMENT_KEY };
