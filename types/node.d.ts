export interface MobileOptions {
  serverUrl?: string;
  /** Path relative to project (portable), absolute on the Appium server, or APK URL. */
  app?: { path?: string; package?: string; activity?: string };
  capabilities?: Record<string, unknown>;
  timeout?: number;
  sessionTimeout?: number;
  requestTimeout?: number;
  artifactsDir?: string;
  screenshotOnFailure?: boolean;
}
export function defineMobileConfig<T extends MobileOptions>(options: T): T;
export function registerMobileTasks<T extends Record<string, any>>(
  on: (event: any, handler: any) => void, config: T, options?: MobileOptions
): T;
