# Cypress Mobile — Technical Reference

[← Back to the README](../README.md)

This reference covers the full v0.7.0 setup, managed backends, integration and lifecycle details.

**Install → Spin up → Test native Android using Cypress.**

A local-first, experimental TypeScript npm package for Android UI automation. It automatically chooses a managed native Windows backend or a Linux Docker/KVM backend. It is not an official Cypress or Samsung product.

## Quick start (Windows or Linux x64)

Requirements: Node.js 20+ (22 LTS recommended), npm, internet for the first provision, x86_64 CPU with hardware virtualization enabled, approximately 16 GB RAM and 25+ GB free disk.

- **Windows:** Windows 11 x64 recommended, CPU virtualization in BIOS/UEFI, Windows Hypervisor Platform (WHPX) enabled. No Docker or Android Studio required. Run the package in native Windows PowerShell or Command Prompt with Windows Node, not WSL.
- **Linux:** x86_64, Docker Engine, Docker Compose v2.20+, usable `/dev/kvm` on both the Linux host and the Docker engine. WSL2 is an experimental route only if those requirements are genuinely met.

Create a new project and install from the [public npm registry](https://www.npmjs.com/package/cypress-mobile):

```bash
npm init -y
npm install -D cypress-mobile
npx cypress-mobile doctor
```

Read the [Android SDK terms](https://developer.android.com/studio/terms). If you agree, the following command automatically creates the test scaffold, provisions all missing tooling, boots Android, starts Appium and runs the two demo tests:

```bash
npx cypress-mobile run --accept-android-licenses
```

On later runs, the cached Android environment is reused:

```bash
npx cypress-mobile run
```

You can separate lifecycle and testing:

```bash
npx cypress-mobile up --device samsung-s24 --accept-android-licenses
npx cypress-mobile run
npx cypress-mobile status
npx cypress-mobile logs --no-follow
npx cypress-mobile down
```

`init` is optional and never replaces an existing file. `run` and `up` scaffold automatically when necessary. The first provisioning can take many minutes and download several GB. The Android emulator is left running after tests, to inspect it. Use `run --stop` for one-shot cleanup.

**MVP status:** The project user confirmed both native demo tests on Windows in v0.2.0 and again in v0.3.1 after the embedded-viewer regression in v0.3.0. The user also verified v0.4.0 native emulator tests after dismissing an intermittent Pixel Launcher ANR dialog, and the Mobile Element Inspector on Windows. v0.5.0 adds local APK loading, install and launch, and separate Cypress config generation. Local automated checks pass. User-provided v0.5.0 Windows screenshots show successful APK installation, launch and native element inspection; the generated spec still needs full end-to-end confirmation. Linux Docker boot remains unverified. See the [validation record](../VALIDATION.md). The npm package is published; no prebuilt Android image is distributed. A release tarball or a source build can also be installed locally.

## Choose a backend

| Host | Default backend | Emulator execution | Cypress |
|---|---|---|---|
| Windows x64 | `windows` | Native Windows Android emulator, WHPX | Cached managed Windows Cypress |
| Linux x64 | `docker` | Android Linux container, KVM | Official Cypress container |
| WSL2 | `docker` if usable KVM | Experimental, depends on both WSL kernel and Docker engine | Official Cypress container |
| macOS / ARM | Unsupported in this MVP | — | — |

The Android app under test and the `cy.mobile` API are identical on both backends. Both default to a real Android 14 Google APIs system image and an S24-like AVD (1080 x 2340, 420 dpi, 4 GB device RAM, 4 vCPUs). Windows v0.6.0 additionally provides S25-like, Pixel 8-like, Pixel 9-like and tablet profiles; Android 15/API 35 is downloaded on demand. See the README for the supported matrix. Linux Docker remains on the default profile. The maintainer verified Pixel 9-like Android 15 boot, Inspector and both native login demo tests on Windows; tablet profiles are experimental after a reported UiAutomator2 instrumentation/session failure during screenshot capture. Other profile combinations and full cross-profile testing await real-host validation. It is **not** Samsung One UI, Knox or a genuine physical Samsung phone.

### Windows: managed native, no Docker

If the host is not already prepared for virtualization:

1. Open **Turn Windows features on or off** from Start.
2. Enable **Windows Hypervisor Platform**.
3. Restart when required. Hardware virtualization (VT-x/SVM) must also be enabled in firmware.
4. Run `npx cypress-mobile doctor` again. The official emulator's `-accel-check` runs after the emulator is downloaded and is the authoritative acceleration test for this toolchain.

The CLI does not change Windows features, firmware or global PATH, and will not request elevation. It stops with a clear error if acceleration cannot be used.

The first setup downloads the official Android command-line tools (revision 15859902, pinned SHA-256), Microsoft JDK 17.0.21.1-1 (verified against its official SHA-256 file), SDK, emulator, Android API 34 x86_64 image and build-tools 34.0.0. It installs Appium 2.19.0, UiAutomator2 4.2.9 and Cypress 15.1.0 through npm. The original, local demo APK is compiled and debug-signed directly with Android tools; no Gradle or Android Studio needed.

Toolchain cache: `%LOCALAPPDATA%\CypressMobile\0.2.0` (override with `MOBILE_HOME`). AVD, test APK, debug key, process state and logs live under the project's `.cypress-mobile/native/`. The toolchain cache is intentionally unchanged from v0.2.0. On Windows, `up`, `open` and `run` accept `--device <id> --android 14|15` before the Cypress argument separator. `device.json` in the project native directory records the last successfully started selection; state ownership is verified against the managed AVD names for this project. The default S24 retains its existing AVD name, and additional combinations have separate names/data directories. Use `down` before changing the profile or Android version; this preserves device data. The Inspector reads the actual release and SDK properties at startup. Standalone `up` and fresh `open` open the real, live native emulator window by default; `open --embedded` and `run` start it headless unless you explicitly set `MOBILE_HEADLESS=0`. A stack that is already running is reused; shut it down first to change window mode or apply the new subprocess policy. Appium binds to IPv4 loopback, not the LAN. The shared ADB server is not killed during cleanup. `down` only terminates processes identified as owned by that project's AVD and Appium command line; if ownership cannot be established, it reports a failure rather than killing an unrelated process.

PowerShell example for headless CI (optional):

```powershell
$env:MOBILE_HEADLESS = '1'
npx cypress-mobile run --stop --accept-android-licenses
```

### Optional Android step preview in the Cypress runner (Windows)

The package uses the ordinary Cypress application-under-test (AUT) pane, not a fork or a private Cypress UI modification. When a mobile test calls `cy.mobile.launchApp()` in `cypress-mobile open --embedded`, the support file navigates to a lightweight local viewer. The actual emulator display is fit inside the viewport, with its aspect ratio preserved. Appium remains a managed Node server outside the browser.

The preview shows cached PNG step snapshots, not continuous video. After successful launch or a mutating action, a bounded ADB capture may run (at most once per 1.5 seconds, with a 2.5-second timeout and 15-second failure backoff). The mobile task awaits this capture briefly, so it does not run alongside the next Cypress mobile action. Existing explicit and failure screenshots are reused. The browser only requests cached frames and lightweight revision metadata; HTTP never triggers device commands. The viewer stays visible after the spec. It is read-only and does not provide direct device input or replace Appium selectors.

The viewer's HTTP listener binds only to 127.0.0.1, chooses an ephemeral port, requires an unguessable path, and serves the frame in memory. The viewer is opt-in via `open --embedded` (or `MOBILE_VIEWER=1`); disabled by default, for `run`, and on the Linux backend. Test isolation remains enabled, and the viewer is revisited for each `launchApp()`. If you mix web tests and mobile tests in one spec, use separate configs or disable the viewer to avoid navigating away from your web AUT.

**Upgrade an existing project:**

Close Cypress, then from the same existing project:

```powershell
npx cypress-mobile down
npm install -D cypress-mobile@latest
Remove-Item Env:MOBILE_VIEWER,Env:MOBILE_HEADLESS,Env:MOBILE_WINDOWLESS -ErrorAction SilentlyContinue
npx cypress-mobile open
```

The existing SDK, Appium, Cypress cache and project AVD are reused. The native emulator is interactive. Run `npx cypress-mobile open --embedded` instead if you want the older read-only snapshot view (stop the existing stack first to change window mode).

### Mobile Element Inspector

Open the Android stack with `npx cypress-mobile open` (or `up` for an already installed app). In a second terminal in the same project:

```bash
npx cypress-mobile inspect
```

The inspector prints a private loopback URL and attempts to open your default browser. Use `--no-browser` to print the URL only. Navigate on the real Android emulator or the Linux noVNC viewer. Pause/finish Cypress tests, then click **Refresh screen**. If an app has closed at session cleanup, manually reopen it on Android first. Select an element on the screenshot (the smallest visible matching bounds are chosen), select its parent, or search and select a node in the hierarchy. Choose a locator strategy and a command (get, tap, assert visible, type, or assert text). Copy the selector or complete Cypress code, for example:

```js
cy.mobile.get("~login-button").tap();
cy.mobile.get("id=com.example:id/email").type('your text');
cy.mobile.get("xpath=//*[@text='Sign in']").should('be.visible');
```

The inspector recommends accessibility ID, resource ID, text XPath, combined attributes, or class name when unique within the captured hierarchy. In v0.5.2, the `id=` recommendation is limited to canonical package-qualified IDs (for example `com.example:id/email` or `android:id/message`). Literal resource IDs such as `LoginScreen.UsernameField` instead receive `xpath=//*[@resource-id='LoginScreen.UsernameField']` (labeled Resource ID XPath), preserving the hierarchy value exactly and avoiding Appium package auto-prefixing. Both locator alternatives and generated Cypress snippets use the same safe selector. Existing test specs are not rewritten; recopy old literal-ID suggestions. Positional XPath is a last-resort fallback and can become unstable as the UI changes. Generated selectors are candidates, not a guarantee of matching in every application state. The live device window remains the place for manual taps and text input.

Element capture is manual and read-only; there is no continuous polling, device input injection, or new inspector Appium session. The explicit APK installation action below is separate and changes the emulator. For an existing managed Appium 2 session, the inspector reads native source and screenshot through that session. With no active sessions it uses ADB uiautomator dump and screencap, removing its temporary XML afterwards. It refuses to attach to an ambiguous session. Keep the screen stable during capture; the hierarchy and screenshot are sequential, not atomic. Do not refresh while tests are executing: device automation may compete. WebView/HTML context is not supported. Screenshots and hierarchy can contain sensitive data; avoid inspecting real passwords. The inspector binds to an ephemeral 127.0.0.1 port with a random URL path and does not persist screenshots on the host. Ctrl+C in the inspector terminal closes just the inspector, not Android or Cypress.

### Load your own APK in the inspector (v0.5.0)

You do not need to look up the package name or launch activity yourself. Close Cypress, keep the managed emulator running, and in the project run:

```bash
npx cypress-mobile up
npx cypress-mobile inspect
```

1. **Load APK** opens the local file picker. Select a standalone Android APK (up to 512 MiB).
2. The inspector saves it under `apps/<package-slug>-<hash>.apk` and uses the managed Android Build Tools (`aapt2 dump badging`) to detect the package, launcher activity and version. If several launcher activities are reported, it selects the first and shows a notice. Loading does not install or launch anything.
3. **Install & Launch** runs ADB on the managed device and opens the detected activity. A successful launch triggers a fresh inspector capture. Navigate directly on the emulator, and refresh/copy selectors as usual.
4. **Generate Cypress config** creates a dedicated config, support file and starter launch/screenshot spec for the selected APK. The result shows the exact config path and a **Copy run command** button.

The files follow these patterns:

- `cypress.mobile.<package-slug>-<hash>.config.cjs`
- `cypress/support/mobile-apps/<package-slug>-<hash>.js`
- `cypress/e2e/mobile-apps/<package-slug>-<hash>/launch.cy.js`

Run the copied command in the project terminal (keep the inspector in its own terminal):

```bash
npx cypress-mobile open -- --config-file cypress.mobile.com-example-application-HASH.config.cjs
```

Use the actual generated filename, not the example placeholder. Existing demo, web and generated test files are never overwritten. Config generation creates only a starter launch/screenshot test, not application-specific assertions. You can edit the starter spec and add the inspector's selector snippets. The generated config references the saved local APK; keep that file in the project, and avoid committing proprietary APKs to a public repository.

Installation is explicitly requested, using `adb install -r` rather than uninstalling the previous app. Android may reject incompatible ABI/API levels, signatures, or version downgrades. APK files must be trusted, compatible standalone installable packages; AAB, split APK sets and non-launchable libraries are not supported. Close Cypress and end other Appium sessions before installing: an active managed session blocks installation. Do not start a new test during loading or installation. Install & Launch preserves existing app data where Android permits, but the normal Cypress Appium session may reset app state according to its capabilities. The inspector does not retain the loaded selection after its server stops; the saved APK and generated files remain on disk. Identical bytes can be selected again without duplicating the file. The inspector is local-only, and APK mutations additionally require same-origin requests.

### Windows quiet subprocesses

The managed Appium Node process loads a scoped preload that sets `windowsHide: true` for its Node child-process launches, including ADB utilities. The managed emulator is also launched with its console hidden, while the actual GUI is optionally available. This addresses common Windows CMD flashing; native executables that create their own windows independently may still display something. No global process patch, Windows setting or Cypress binary modification is made. Actual suppression requires verification on Windows. Native emulator helpers (for example netsim) may independently create a console; the preload targets recurrent Appium/ADB subprocess popups. For diagnosis only, set `MOBILE_WINDOWLESS=0` and restart the stack to bypass the Appium preload. Debug logs remain available through `cypress-mobile logs`.

The Windows integration is designed for native x64 Windows Node. Direct Docker Desktop on Windows is deliberately not the default: nested virtualization in a Linux VM and KVM availability depend on the machine, WSL version and Docker engine. If a WSL environment has working KVM, Docker may be used there instead, running the CLI from Linux Node. `up` contains an additional KVM acceleration probe inside the Android image so that host checks alone do not incorrectly advertise a usable Docker backend. No Windows Docker runtime has been verified here.

### Linux: two-container Docker stack

- **android**: SDK, emulator, OpenJDK 17, Appium, driver, AVD, original demo APK and noVNC. A single container simplifies ADB/device discovery and APK path mapping.
- **runner**: preinstalled Cypress, browsers and Node; mounts the user's project. The Android service is addressed at `http://android:4723` over the private Compose network.

The first `up` builds the Android image locally. Subsequent runs reuse it. The runner is pulled from the official Cypress images. The Android viewer is available after successful boot at http://127.0.0.1:6080/vnc.html?autoconnect=1&resize=scale . Appium and noVNC ports bind to host loopback only.

Set `MOBILE_ANDROID_IMAGE` to an authorized compatible image tag/digest for a registry-backed environment; if not locally available, the CLI pulls it. No public image is included. Registry release requires reviewing Android SDK and system image redistribution terms and pinning immutable build inputs.

## How it works

```text
Cypress browser / command queue
     | cy.mobile custom selector facade
     | cy.task('mobile:...')
     v
Cypress Node plugin (TypeScript -> JS)
     | HTTP W3C WebDriver protocol
     v
Appium 2.19.0 + UiAutomator2 4.2.9
     | ADB and UiAutomator2
     v
Android 14 / API 34 or Android 15 / API 35 (Windows) actual emulator
     | Windows AUT step preview / native window OR Linux noVNC viewer
```

The package talks W3C WebDriver directly using Node's built-in fetch, avoiding WebdriverIO and extra runtime dependencies. Appium is the automation engine; Cypress is the runner.

## Example tests

`init` creates a standalone `cypress.mobile.config.cjs` so an existing web Cypress project is not overwritten, a support file and two native tests.

```js
describe('Native Android login', () => {
  beforeEach(() => {
    cy.mobile.launchApp();
  });

  it('signs in', () => {
    cy.mobile.get('~email').should('be.visible').type('test@example.com');
    cy.mobile.get('~password').type('demo123');
    cy.mobile.hideKeyboard();
    cy.mobile.get('~login-button').tap();
    cy.mobile.get('~welcome-message')
      .should('be.visible')
      .should('have.text', 'Welcome!');
    cy.mobile.screenshot('success');
  });
});
```

The demo credentials are hard-coded, local test data. No external server or real user data.

### Test your own APK

The easiest option is the Inspector workflow above. For manual setup, copy a debug/test APK into `apps/application.apk` in your project and update a dedicated Cypress config:

```js
const { registerMobileTasks } = require('cypress-mobile');

module.exports = {
  e2e: {
    specPattern: 'cypress/e2e/mobile/**/*.cy.{js,ts}',
    supportFile: 'cypress/support/mobile.js',
    setupNodeEvents(on, config) {
      return registerMobileTasks(on, config, {
        app: {
          path: 'apps/application.apk',
          package: 'com.example.application',
          activity: '.MainActivity'
        },
        timeout: 20000,
        sessionTimeout: 180000,
        requestTimeout: 30000,
        artifactsDir: 'mobile-artifacts',
        screenshotOnFailure: true
      });
    }
  },
  experimentalInteractiveRunEvents: true,
  video: false
};
```

The support file:

```js
const { installMobileCommands } = require('cypress-mobile/support');
installMobileCommands();
```

Use relative APK paths for portability. Docker maps these into `/work/`; the Windows native backend resolves them against the local project. Explicit absolute paths must exist on the Appium server's own filesystem. A URL may be used if Appium can reach it. The generated default demo path `/opt/cypress-mobile/demo.apk` is a reserved placeholder that the Windows runner resolves to the locally built demo. 
The plugin accepts an explicit `serverUrl` and W3C/Appium `capabilities`. Supplying `app: {}` disables the bundled demo, allowing custom capabilities. The managed runner sets the device UDID and Appium URL. External Appium endpoints are configurable but not tested.

### API

| Method | Behavior / return |
|---|---|
| `cy.mobile.launchApp()` | Deletes previous session and launches a new Appium session |
| `cy.mobile.stop()` | Deletes session |
| `cy.mobile.get(selector, {timeout: 15000})` | Lazy native selector facade |
| `.tap()` / `.type(text)` / `.clear()` | Resolves visible, enabled element and queues action |
| `.should(assertion, expected?)` | Native assertion with explicit bounded polling |
| `.text()` | Cypress chainable yielding snapshot of native text |
| `cy.mobile.pressBack()` | Android Back |
| `cy.mobile.hideKeyboard()` | Hides keyboard when shown |
| `cy.mobile.swipe('up', {duration: 500})` | W3C touch gesture |
| `cy.mobile.screenshot(name)` | Native PNG in `mobile-artifacts/`; yields path |
| `cy.mobile.source()` | Yields native XML page source |

Mobile assertions: `exist`, `not.exist`, `be.visible`, `not.be.visible`, `be.enabled`, `be.disabled`, `have.text`, `contain.text`.

`cy.mobile.get()` returns a purpose-built lazy selector facade, not a Cypress DOM subject. Its tap/type/clear/should methods return the same facade. `text()` returns a real Cypress chainable, but ordinary assertions on its text work on a single snapshot. Native assertion polling resolves elements again, without repeating non-idempotent actions. Conventional custom commands `cy.mobileLaunch()`, `cy.mobileStop()`, `cy.mobileTap()` and `cy.mobileAssert()` are also provided.

| Syntax | Strategy |
|---|---|
| `~login-button` | Accessibility ID / Android content-description |
| `id=com.example:id/login` | Android resource ID |
| `xpath=//android.widget.Button` | XPath |
| `android=new UiSelector().text("OK")` | Android UIAutomator |
| `class=android.widget.Button` | Android class name |

Prefer stable accessibility IDs or resource IDs over XPath. Native selectors do not understand CSS. Apps need to expose elements through Android accessibility/UIAutomator.

### Existing Cypress projects

Add `registerMobileTasks` to the mobile config's `setupNodeEvents` and `installMobileCommands` to its support file. Keep normal web tests/config separate or deliberately combine them. The plugin registers `task`, `after:spec` and `after:run`; compose callbacks with other plugins when needed to avoid event handler conflicts.

Use `run -- --spec cypress/e2e/mobile/login.cy.js` or `run -- --config-file other.config.cjs` to forward Cypress flags. For TypeScript projects, import the installer in a TypeScript support file or include `import 'cypress-mobile/support';` in a declaration file. Public declarations are included.

## Emulator lifecycle (Windows)

On a fresh managed stack, `--quick-boot` enables the native Android Emulator Quick Boot policy; `--cold-boot` (the default in v0.7.0) disables loading and saving snapshots. Neither option wipes AVD userdata. Both apply to up/open/run. They are mutually exclusive and Windows-only. No flag changes the boot policy of an existing healthy running stack: close test clients and run down before switching or benchmarking. A failed Quick Boot attempt is followed by at most one Cold Boot after ownership-aware cleanup and port availability checks. The launcher reports selected policy and elapsed Android service readiness; the emulator itself decides whether a usable native snapshot exists. A graceful stop may take longer to allow snapshot saving. No custom snapshot cache, snapshot deletion or test-specific restore is implemented.

The read-only Windows status command checks ownership, ADB, boot, package manager, expected API, screen state, and Appium process/server readiness. A core failure exits nonzero; an asleep/unknown screen is a warning. A newly booted device is configured to stay awake while charging and woken before Appium starts. No new UI actions are injected during reuse; active test sessions are not repaired or restarted. Appium server status is not proof of UiAutomator2 session health. The existing Appium capabilities and per-test launch semantics are unchanged. Existing unmanaged processes are never terminated as part of recovery. The Linux backend is unchanged.

## CLI reference

```bash
npx cypress-mobile init
npx cypress-mobile doctor
npx cypress-mobile devices
npx cypress-mobile up --device samsung-s24 --accept-android-licenses
npx cypress-mobile run -- --spec cypress/e2e/mobile/login.cy.js
npx cypress-mobile run --stop
npx cypress-mobile open
npx cypress-mobile open --embedded
npx cypress-mobile inspect
npx cypress-mobile status
npx cypress-mobile logs --no-follow
npx cypress-mobile down
```

On Windows, `open` uses the automatically cached Cypress CLI/binary. On Linux, containerized headless `run` needs no local Cypress; optional interactive `open` requires a local compatible Cypress binary (`npm install -D cypress@15.1.0`). 

| Environment variable | Purpose |
|---|---|
| `MOBILE_BACKEND` | auto (default), windows, docker; explicit unsupported combinations fail |
| `MOBILE_HOME` | Windows managed toolchain cache override |
| `MOBILE_HEADLESS=1` | Windows native emulator without a window; default only for run and open --embedded |
| `MOBILE_VIEWER=1` | Opt into Windows embedded read-only viewer (or use open --embedded) |
| `MOBILE_WINDOWLESS=0` | Diagnostic opt-out of Appium subprocess console hiding; restart stack |
| `MOBILE_EMULATOR_PORT` | Windows even emulator console port 5554–5682, default 5554 |
| `MOBILE_APPIUM_PORT` | Appium loopback port (default 4723) |
| `MOBILE_VNC_PORT` | Linux noVNC loopback port (default 6080) |
| `MOBILE_COMPOSE_PROJECT` | Override the Linux Compose project name |
| `MOBILE_ACCEPT_ANDROID_LICENSES=1` | Explicitly accept licenses for provisioning/approved CI |
| `MOBILE_ANDROID_IMAGE` | Linux compatible prebuilt image tag/digest |
| `CYPRESS_MOBILE_URL` | Appium URL for a manually run Cypress project; managed runners set it for their backend |

`up --build --accept-android-licenses` rebuilds the Linux image or refreshes the installed Windows toolchain. On Windows, use `down` before changing ports. A project has one managed stack and one session; concurrent test runs are outside MVP scope. The native provider uses setup and lifecycle locks. A force-killed setup may leave a lock; remove that directory only after confirming the corresponding CLI process is inactive.

## Development

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
npm pack
```

Source: `src/` TypeScript, `types/` public declarations, `dist/` JavaScript, and `templates/android/` emulator image, original Java demo, APK build and healthcheck. The Windows provider compiles the same APK source using the Windows SDK. The supplied unit tests exercise the local HTTP mock of Appium's W3C protocol, Cypress facade, backend selection, path mapping, archive checksum parsing and native lifecycle logic. A user verified Windows v0.2.0 provisioning and both native login tests. The user also confirmed the v0.3.1 embedded preview and both tests on Windows. The user verified the v0.4.0 inspector on Windows. The v0.5.0 APK workflow has automated mocked device and DOM coverage; user-provided screenshots confirm successful Windows APK install/launch and native inspection. The project owner subsequently confirmed that the v0.5.2 Inspector generated literal-resource-ID XPath selectors and that their APK test worked on Windows. Independently repeated generated-spec end-to-end execution and Linux Android boot remain unverified. GitHub Actions includes automated unit jobs and manually dispatched self-hosted KVM/WHPX smoke workflows (not run here).

## Security and known limitations

- No port authentication. Loopback-only Appium/noVNC. Do not expose to public networks or use untrusted tests and APKs. 
- Native Windows provider downloads verified official tool archives into a user-controlled cache, does not alter global environment or OS security/virtualization settings. It uses official npm packages and may run their normal package install scripts. Direct version pinning is not a full supply-chain lock: emulator/system image/SDK package selectors, Debian and npm transitive deps may change. 
- Native Windows process stop verifies ownership before termination; it does not kill the shared ADB server. Process state must not be edited manually. 
- Input text is hidden in the Cypress task log but may still be visible in Appium/device logs. Avoid real passwords. Native screenshot and XML source may contain sensitive data. This version does not encrypt artifacts.
- Docker runner may write artifacts as root on Linux. Adjust ownership of your own test artifacts if necessary.
- Optional embedded viewer and inspector frames are transient screenshots, not interactive video, with no touch injection or native window reparenting. Screens can contain sensitive app data. Inspector candidates are best-effort snapshot locators, not verified against every Appium app state.
- One emulator/session per project; parallel emulators/test execution, physical devices, device farms, hybrid/WebView and Chrome automation, APK bundles, native video capture and logcat artifacts are beyond the MVP.
- Cypress DOM APIs, `cy.intercept()` and standard retry semantics do not automatically work across native Android. Use the mobile namespace.
- Linux Docker image build requires user acceptance of Android SDK terms; redistribution needs its own review. Windows is native, not a prebuilt Windows Docker stack.
- macOS, ARM and direct Windows Docker Desktop remain unsupported. Windows v0.2.0, v0.3.1 and v0.4.0 real demos passed (v0.4.0 after dismissing a Pixel Launcher ANR). The intermittent ANR is not resolved by v0.5.0. The v0.5.0 Windows APK installation and inspection were user-observed; the complete generated-config test flow needs further validation, and Linux Docker needs real KVM validation.

## Upstream references

- [Cypress cy.task](https://docs.cypress.io/api/commands/task)
- [Cypress Docker images](https://github.com/cypress-io/cypress-docker-images)
- [Cypress binary cache](https://docs.cypress.io/app/continuous-integration/overview)
- [Appium 2 native page source and session discovery](https://appium.io/docs/en/2.15/commands/base-driver/)
- [UiAutomator2 driver](https://github.com/appium/appium-uiautomator2-driver)
- [Android emulator acceleration and WHPX](https://developer.android.com/studio/run/emulator-acceleration)
- [Android AAPT2](https://developer.android.com/tools/aapt2)
- [Android Debug Bridge](https://developer.android.com/tools/adb)
- [Android command-line tools](https://developer.android.com/studio)
- [Microsoft OpenJDK downloads](https://learn.microsoft.com/java/openjdk/download)
- [WSL nested virtualization](https://learn.microsoft.com/windows/wsl/wsl-config)
- [Docker Desktop networking](https://docs.docker.com/desktop/features/networking)
