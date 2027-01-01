<div align="center">

# Cypress Mobile

**Real Android. Familiar Cypress tests.**

Native Android UI automation with a managed Android Emulator, Appium and the Cypress test runner.

Created by **Petros Plakogiannis**.

[![npm version](https://img.shields.io/npm/v/cypress-mobile?style=flat-square&color=16a085)](https://www.npmjs.com/package/cypress-mobile)
[![npm downloads](https://img.shields.io/npm/dm/cypress-mobile?style=flat-square)](https://www.npmjs.com/package/cypress-mobile)
![Android](https://img.shields.io/badge/Android-14%20%2F%2015%20%7C%20API%2034%20%2F%2035-3DDC84?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-339933?style=flat-square)
![Windows](https://img.shields.io/badge/Windows-x64%20%2F%20WHPX-0078D4?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-64748B?style=flat-square)

[Quick start](#quick-start) · [Quick Boot](#quick-boot-windows-x64) · [Device profiles](#device-profiles-windows-x64) · [Test your own APK](#test-your-own-apk) · [Element Inspector](#mobile-element-inspector) · [API](#mobile-api) · [CLI](#cli-reference)

**Install. Spin up. Inspect. Test.**

[View on npm](https://www.npmjs.com/package/cypress-mobile) · [GitHub repository](https://github.com/pete2121/cypress-mobile) · [Report an issue](https://github.com/pete2121/cypress-mobile/issues)

</div>

Install in your Node.js test project:

```bash
npm install -D cypress-mobile
```

[![Animated demonstration: Cypress runs both native Android login tests on the Pixel 9-like Android 15 emulator](https://raw.githubusercontent.com/pete2121/cypress-mobile/v0.6.0/docs/screenshots/pixel-9-android-15-demo.gif)](https://raw.githubusercontent.com/pete2121/cypress-mobile/v0.6.0/docs/screenshots/pixel-9-android-15-demo.gif)

*Real Windows demonstration: Pixel 9-like / Android 15 (API 35). Both native Android demo tests pass (valid and invalid credentials). The emulator remains interactive alongside the Cypress runner.*

> Cypress Mobile is an independent, experimental open-source bridge. It does not modify Cypress or pretend that native Android elements are browser DOM elements. Cypress executes and reports the tests; Appium drives the real Android UI.

## New in v0.7.0 — Emulator Lifecycle & Performance

**Same tests. Faster startup. More visible device health.**

Windows native now supports opt-in Android Emulator Quick Boot and detailed read-only health checks. Cold Boot remains the default in this release; enable Quick Boot explicitly. There is no custom per-test snapshot cache or test state restoration, and the existing `cy.mobile.launchApp()` / Appium reset behavior is unchanged.

### Quick Boot (Windows x64)

Close Cypress and the Inspector before stopping the managed stack. Run these commands on the same project and device profile:

```powershell
npx cypress-mobile down
npx cypress-mobile up --device pixel-9 --android 15 --quick-boot
npx cypress-mobile status
npx cypress-mobile down
npx cypress-mobile up --device pixel-9 --android 15 --quick-boot
npx cypress-mobile status
npx cypress-mobile run
```

The first Quick Boot-enabled launch may take a full boot if the Android Emulator has no usable native snapshot; shutdown may take longer while the emulator saves its state. Subsequent launches may be faster when a compatible snapshot is available. If Android cannot finish booting and become responsive, the manager attempts one Cold Boot after safely stopping the failed stack and checking the ports. Use `--quick-boot` with `up`, `open` or `run` (before the Cypress argument separator). To disable snapshot loading and saving explicitly:

```powershell
npx cypress-mobile down
npx cypress-mobile up --cold-boot
```

An already-running healthy emulator is reused without a new boot. To measure a fresh startup or change boot mode, first use `down`. Output reports the **selected boot policy** and elapsed Android services readiness time, not proof that the emulator actually restored a snapshot. Compare repeated runs on the same host and device before making performance claims.

Native Quick Boot necessarily uses the emulator's own AVD-local state files. It does **not** create an application-state cache between specs/tests, wipe user data, or override Appium capabilities. A snapshot can retain installed apps, local data and RAM, and Cold Boot also retains ordinary AVD disk data. Keep using `cy.mobile.launchApp()` as before; an isolated app state still depends on the configured Appium reset behavior and your app/test setup. Use dedicated non-sensitive test devices, and do not share or commit AVD snapshots.

### Device health checks (Windows x64)

```powershell
npx cypress-mobile status
npx cypress-mobile logs --no-follow
```

`status` now reports managed AVD ownership, ADB online state, Android boot, package-manager responsiveness, expected API level, screen state and managed Appium process/server readiness. Confirmed asleep or unrecognized screen state produces a warning; core failed checks return a nonzero exit code. The startup path requires consecutive Android service checks, enables stay-awake while charging, wakes the managed screen, and then starts Appium. Reusing an existing stack does not inject wake or unlock input. A still-running unhealthy stack is not silently restarted; close active tests and use `down` before restarting. No business-test retries, automatic ANR dismissals, or active UiAutomator2 session repair are introduced.

### Measured startup on Windows

On the maintainer's Windows x64/WHPX host (16 GB RAM), using the Pixel 9-like AVD with Android 15/API 35:

| Startup policy | Android services ready |
| --- | ---: |
| Cold Boot | 34.1 s |
| First Quick Boot-enabled launch | 32.7 s |
| Second Quick Boot-enabled launch | 10.0 s |

**70.7% less time to Android service readiness** in the second Quick Boot-enabled launch compared with the recorded Cold Boot (24.1 s saved). Both Quick Boot status checks reported all eight checks passing, and the maintainer reported that the tests passed after Quick Boot.

This is one real-host sequence, not a statistically controlled benchmark or a guarantee of snapshot restoration or end-to-end startup speed on every machine. The measurement excludes provisioning and Appium startup. Initial Cold Boot status checks reported Appium not ready, and one shutdown refused to terminate an unverified process; a subsequent shutdown and both Quick Boot launches succeeded. The cause of those initial warnings is not established. Quick Boot is opt-in while broader testing continues. Tablet stability and additional profiles remain to be verified; Linux Docker is unchanged.

## v0.6.0 — Multi-Device Support

Choose your Android virtual device and OS version without rebuilding your test project. Windows now offers **five device profiles and six device/Android combinations**, with Android 14 (API 34) and Android 15 (API 35), on-demand system image provisioning, separate persistent device data and runtime device metadata in the Inspector.

```bash
npx cypress-mobile devices
npx cypress-mobile up --device pixel-9 --android 15 --accept-android-licenses
```

**Pixel 9-like / Android 15 has been verified on Windows by the project maintainer: both native demo tests passed and the Inspector reported Android 15 / API 35.** Other new profiles are available for early testing; the tablet profile is experimental due to a reported UiAutomator2 session issue. See the [device matrix](#device-profiles-windows-x64) and [release notes](https://github.com/pete2121/cypress-mobile/blob/v0.6.0/docs/releases/v0.6.0.md).

## Why Cypress Mobile?

Write Android end-to-end tests with the Cypress command queue and a familiar test syntax, without manually assembling the Android SDK, an emulator, Appium and native driver configuration.

```js
describe('Native Android login', () => {
  beforeEach(() => {
    cy.mobile.launchApp();
  });

  it('signs in with valid credentials', () => {
    cy.mobile.get('~email').should('be.visible').type('test@example.com');
    cy.mobile.get('~password').type('demo123');
    cy.mobile.hideKeyboard();
    cy.mobile.get('~login-button').tap();

    cy.mobile.get('~welcome-message')
      .should('be.visible')
      .should('have.text', 'Welcome!');

    cy.mobile.screenshot('login-success');
  });
});
```

This example uses the included, locally built demo application and test-only credentials. No external login service is required.

| Feature | What you get |
| --- | --- |
| **Managed Android environment** | Automatic provisioning, cached toolchain, emulator startup and Appium lifecycle |
| **Quick Boot & device health (Windows)** | Opt-in native Quick Boot with Cold Boot fallback; detailed read-only status checks |
| **Multi-device support (Windows)** | Choose a phone or experimental tablet profile and a supported Android version; reuse the toolchain and separate device data |
| **Live device interaction** | A real, interactive native emulator window on Windows; noVNC on Linux |
| **Cypress integration** | Custom `cy.mobile` commands, native assertions, screenshots and normal Cypress test execution |
| **Mobile Element Inspector** | Select visible elements, search the Android hierarchy, inspect attributes and copy locator code |
| **APK workflow** | Load a local APK, detect its package/activity/version, install and launch it |
| **Config generation** | Dedicated Cypress config, support file and starter spec for each loaded APK |
| **Existing projects** | Separate mobile test configuration; existing files are not overwritten |
| **Local-first** | No hosted device farm required; local APKs and test artifacts remain in your project |

## Supported environments

| Environment | Backend | Validation status |
| --- | --- | --- |
| Windows x64 | Native Android Emulator + WHPX | Primary development and user-tested platform |
| Linux x86_64 | Docker Compose + KVM | Implemented; real KVM/emulator boot still requires validation |
| WSL2 | Linux Docker backend with usable KVM | Experimental |
| macOS / ARM | — | Not supported in this MVP |

Both managed backends support Android 14 (API 34) Google APIs x86_64. Starting with v0.6.0, Windows also supports Android 15 (API 35) and selectable device profiles. Linux Docker remains on the original samsung-s24 / Android 14 configuration. All profiles approximate hardware characteristics; they do not emulate OEM firmware, Samsung One UI or physical devices.

### Device profiles (Windows x64)

| CLI device ID | Hardware profile | Android | API | Validation status |
| --- | --- | --- | --- | --- |
| `samsung-s24` | Samsung Galaxy S24-like (default) | 14 | 34 | Established Windows baseline; v0.6.0 retest pending |
| `samsung-s25` | Samsung Galaxy S25-like | 15 | 35 | Available; real-host validation pending |
| `pixel-8` | Google Pixel 8-like | 14 | 34 | Available; real-host validation pending |
| `pixel-9` | Google Pixel 9-like | 15 | 35 | Windows boot, Inspector and both demo tests verified by maintainer |
| `tablet` | Android Tablet | 14 or 15 | 34 or 35 | **Experimental — known session issue** |

[![Windows terminal listing the five device profiles and six supported Android combinations](https://raw.githubusercontent.com/pete2121/cypress-mobile/v0.6.0/docs/screenshots/device-catalog-v060.png)](https://raw.githubusercontent.com/pete2121/cypress-mobile/v0.6.0/docs/screenshots/device-catalog-v060.png)

*The device catalog also lists the display resolution and density of each hardware profile.*

```bash
npx cypress-mobile devices
npx cypress-mobile up --device pixel-9 --android 15 --accept-android-licenses
npx cypress-mobile inspect
```

The first Android 15 selection downloads its Google APIs system image into the existing SDK cache. Java, Appium, Cypress and the Android 14 image are reused. The Inspector displays the configured profile and reads the actual Android release/API from the running emulator.

[![Mobile Element Inspector connected to a Google Pixel 9-like Android 15 API 35 emulator](https://raw.githubusercontent.com/pete2121/cypress-mobile/v0.6.0/docs/screenshots/pixel-9-android-15-inspector.webp)](https://raw.githubusercontent.com/pete2121/cypress-mobile/v0.6.0/docs/screenshots/pixel-9-android-15-inspector.webp)

*The maintainer's Windows session: Google Pixel 9-like, Android 15, API 35, with native hierarchy and 1080 × 2424 display.*

The [animated demo above](#cypress-mobile) shows both built-in native login tests passing on the same Pixel 9-like profile.

Stop the current stack before switching devices:

```bash
npx cypress-mobile down
npx cypress-mobile open --device samsung-s24 --android 14
```

Both `open` and `run` accept the same device flags (place them before the Cypress argument separator `--`). After a successful startup, subsequent commands without device flags reuse the project's last selected profile/version. The original S24 AVD is preserved. Each other combination has its own persistent AVD, so installed apps and device data are not shared across profiles. Install your APK on each new device or let the configured Appium session install it. Only one managed stack per project runs at a time; close the Inspector and Cypress before switching and reopen them afterward. Allow additional disk space for the new image and each AVD.

> [!NOTE]
> **Tablet is experimental in v0.6.0.** The maintainer reported a tablet test failure where Appium could not proxy a failure screenshot because the UiAutomator2 instrumentation process was no longer running. The root cause is not confirmed. Use a phone profile for more established behavior while tablet stability is investigated. Multi-device selection currently applies to Windows x64 only; Linux Docker remains on the original S24-like Android 14 configuration.

### Prerequisites

- Node.js 20+ (Node.js 22 recommended) and npm.
- x86_64 CPU with hardware virtualization enabled in BIOS/UEFI.
- Windows: Windows Hypervisor Platform (WHPX). **Docker and Android Studio are not required.**
- Linux: Docker Engine, Docker Compose v2.20+ and a usable `/dev/kvm` accessible from the Docker engine.
- Approximately 16 GB RAM, 25+ GB free disk space and internet for first-time provisioning.

## Quick start

### 1. Install

Install directly from the [public npm registry](https://www.npmjs.com/package/cypress-mobile):

```bash
mkdir mobile-tests
cd mobile-tests
npm init -y
npm install -D cypress-mobile
npx cypress-mobile doctor
```

If you already have a Node.js or Cypress project, run only the install and doctor commands in its root. To pin this exact release, use `npm install -D cypress-mobile@0.6.0`.

Prefer installing from a file? Download the tarball from [GitHub Releases](https://github.com/pete2121/cypress-mobile/releases) and run `npm install -D ./cypress-mobile-0.6.0.tgz`.

### 2. Spin up Android

Review the [Android SDK terms](https://developer.android.com/studio/terms). If you agree, explicitly accept the licenses on the first provision:

```bash
npx cypress-mobile up --accept-android-licenses
```

The first run installs the required managed components, prepares the Android Virtual Device, builds the demo APK and starts the emulator and Appium. It can take several minutes and download several GB. The cached toolchain is reused on subsequent runs.

Already provisioned? Simply run `npx cypress-mobile up`.

### 3. Run the included demo

Open Cypress interactively (on Windows, the managed native emulator is displayed next to it):

```bash
npx cypress-mobile open
```

Select `cypress/e2e/mobile/login.cy.js` in the runner. Or run the demo headlessly:

```bash
npx cypress-mobile run
```

The demo tests cover successful and invalid login. A standalone mobile configuration and support file are generated automatically, without overwriting existing project files.

For an optional read-only step snapshot inside the Cypress AUT pane on Windows, use `npx cypress-mobile open --embedded`. This is not a live stream or an interactive device control. Stop a running stack first if you need to change its window mode. On Linux, headless Cypress runs inside the runner container, and the emulator can be viewed through [noVNC on localhost:6080](http://127.0.0.1:6080/vnc.html?autoconnect=1&resize=scale). Linux interactive Cypress `open` requires a local compatible Cypress binary.

### 4. Stop the environment

```bash
npx cypress-mobile status
npx cypress-mobile logs --no-follow
npx cypress-mobile down
```

The emulator remains available after tests for investigation. Use `npx cypress-mobile run --stop` if you want cleanup automatically after the run.

## Test your own APK

**No manual package or launch activity lookup required.** Close Cypress and any active Appium session before installing a different APK, then keep the emulator running:

```bash
npx cypress-mobile up
npx cypress-mobile inspect
```

### From APK to a running application

1. **Load APK** — choose a trusted standalone APK from your computer. The Inspector copies it into the project's `apps/` folder and reads the Android manifest with AAPT2.
2. **Install & Launch** — install the APK on the managed emulator and open its detected launcher activity.
3. **Inspect** — navigate directly on the Android emulator, refresh the snapshot and select UI elements to discover native locators.
4. **Generate Cypress config** — create an isolated config, support file and starter launch/screenshot test.
5. **Copy run command** — paste the generated command into a second project terminal to launch the new test project in Cypress.

[![Mobile Element Inspector installing a loaded APK with detected package, launcher activity and version](https://raw.githubusercontent.com/pete2121/cypress-mobile/v0.6.0/docs/screenshots/apk-install.png)](https://raw.githubusercontent.com/pete2121/cypress-mobile/v0.6.0/docs/screenshots/apk-install.png)

[![Mobile Element Inspector showing a loaded example APK, its selected Create account element and generated Cypress XPath code](https://raw.githubusercontent.com/pete2121/cypress-mobile/v0.6.0/docs/screenshots/apk-sprite.png)](https://raw.githubusercontent.com/pete2121/cypress-mobile/v0.6.0/docs/screenshots/apk-sprite.png)

*Illustrative screenshots adapted from a real Windows APK installation and inspection session. The example app is renamed Sprite, recolored and its APK metadata anonymized for public documentation. Neither screenshot implies affiliation with the original app or any brand.*

### Generated files

Each APK gets its own hash-addressed filename and isolated Cypress configuration:

```text
apps/<package-slug>-<hash>.apk
cypress.mobile.<package-slug>-<hash>.config.cjs
cypress/
  support/mobile-apps/<package-slug>-<hash>.js
  e2e/mobile-apps/<package-slug>-<hash>/launch.cy.js
```

The Inspector returns the exact command to run this config. It looks like:

```bash
npx cypress-mobile open -- --config-file cypress.mobile.com-example-sprite-HASH.config.cjs
```

Replace the example filename with the actual generated filename, or use **Copy run command** directly. To run headlessly, use `run` instead of `open` with the same config argument.

The generated spec is a starting point for your own tests, not automatically generated business assertions. Existing configurations and files remain untouched.

> [!IMPORTANT]
> Use trusted, compatible standalone `.apk` files up to 512 MiB. AABs and split APK sets are not supported. An active Appium session blocks installation to avoid interfering with tests. Keep private APKs and generated data out of public repositories.

## Mobile Element Inspector

[![Cypress Mobile Element Inspector showing a native login screen, selected password field, UI hierarchy and generated Cypress locator](https://raw.githubusercontent.com/pete2121/cypress-mobile/v0.6.0/docs/screenshots/element-inspector.webp)](https://raw.githubusercontent.com/pete2121/cypress-mobile/v0.6.0/docs/screenshots/element-inspector.webp)

*Inspect a native Android screen, select elements in the hierarchy and generate Cypress commands.*

```bash
npx cypress-mobile inspect
```

The CLI starts a local browser-based inspector. Inspect an already running device without opening Cypress; no additional Appium session is created.

| Device screen | UI hierarchy | Selected element |
| --- | --- | --- |
| Actual Android screenshot | Search by text, class or resource ID | Native attributes and locator candidates |
| Click a captured element to inspect it | Select a node or its parent | Generate a Cypress command and copy the code |

Navigate **on the live emulator**, then click **Refresh screen** in the Inspector to capture the current Android hierarchy and screenshot. Refresh only while tests are paused or stopped; the snapshot is read-only and not live video.

[![Native Android inspector hierarchy showing the Chrome browser surface and XPath-based locator](https://raw.githubusercontent.com/pete2121/cypress-mobile/v0.6.0/docs/screenshots/native-browser-hierarchy.webp)](https://raw.githubusercontent.com/pete2121/cypress-mobile/v0.6.0/docs/screenshots/native-browser-hierarchy.webp)

*The inspector can also expose native Android views from other apps, including browser surfaces. This example does not demonstrate DOM or WebView automation.*

### Example selectors

```js
cy.mobile.get('~login-button').tap();
cy.mobile.get('id=com.example:id/email').type('your text');
cy.mobile.get("xpath=//*[@text='Sign in']").should('be.visible');
```

The inspector suggests unique locators from the captured hierarchy, preferring accessibility IDs and resource IDs when available. Since v0.5.2, fully qualified Android resource IDs still use `id=`, while literal/unqualified resource IDs (including Compose-style test tags) use an exact resource-ID XPath to avoid Appium automatically adding the app package name.

```js
// Fully qualified resource ID
cy.mobile.get('id=com.example:id/email').type('your text');
// Literal resource ID captured from the native hierarchy
cy.mobile.get("xpath=//*[@resource-id='LoginScreen.UsernameField']").type('your text');
```

Already copied an unqualified `id=` selector from an older Inspector? Reopen the Inspector and copy its corrected suggestion. Existing test files are not changed automatically. Text-based and positional XPath may be fragile as app state or language changes; validate candidates in your tests.

Close the inspector with Ctrl+C in its terminal. The running emulator and Cypress are not shut down by this action.

## How it works

```mermaid
flowchart TD
    A["Cypress specs · cy.mobile"] -->|cy.task| B["Cypress Mobile Node plugin"]
    B -->|W3C WebDriver HTTP| C["Appium + UiAutomator2"]
    C --> D["Real Android emulator"]
    E["Mobile Element Inspector"] -->|Snapshot / hierarchy| C
    E -->|ADB fallback when idle / APK install| D
```

The package talks directly to Appium's W3C WebDriver endpoint. The Cypress browser queues custom commands; its Node plugin sends the device requests through Appium. Native Android screenshots and element hierarchy come from the emulator, through Appium or ADB.

On Windows the SDK, JDK, emulator, Appium and Cypress are provisioned into a managed cache. On Linux, the Android and Cypress runner services use Docker Compose. Windows does not require nested virtualization through Docker.

## Mobile API

| Command | Purpose |
| --- | --- |
| `cy.mobile.launchApp()` | Start a new Appium session and launch the app |
| `cy.mobile.stop()` | End the active session |
| `cy.mobile.get(selector, options?)` | Select a native Android element using a lazy locator facade |
| `.tap()` / `.type(text)` / `.clear()` | Perform native element actions |
| `.should(assertion, expected?)` | Assert native visibility, existence, enabled state or text |
| `.text()` | Yield a snapshot of the element's text |
| `cy.mobile.pressBack()` | Press Android Back |
| `cy.mobile.hideKeyboard()` | Hide the on-screen keyboard when present |
| `cy.mobile.swipe('up', { duration: 500 })` | Perform a W3C touch gesture |
| `cy.mobile.screenshot('name')` | Save a native screenshot to the artifacts folder |
| `cy.mobile.source()` | Return the native UI hierarchy XML |

**Supported locator formats**

| Locator | Example |
| --- | --- |
| Accessibility ID | `~login-button` |
| Resource ID | `id=com.example:id/login` |
| XPath | `xpath=//android.widget.Button` |
| UIAutomator | `android=new UiSelector().text("OK")` |
| Class name | `class=android.widget.Button` |

Supported assertions include `exist`, `not.exist`, `be.visible`, `not.be.visible`, `be.enabled`, `be.disabled`, `have.text` and `contain.text`.

Native locators are not CSS selectors. `cy.mobile.get()` returns a native selector facade rather than a Cypress DOM subject; normal `cy.get()`, `cy.intercept()` and browser retry behavior do not automatically apply to native Android.

## CLI reference

| Command | Purpose |
| --- | --- |
| `npx cypress-mobile doctor` | Check host requirements and available acceleration |
| `npx cypress-mobile init` | Create mobile test scaffolding without replacing existing files |
| `npx cypress-mobile devices` | List available device profiles, supported Android/API levels, resolutions and densities |
| `npx cypress-mobile up --device samsung-s24 --android 14` | Select and start a managed profile |
| `npx cypress-mobile up --device pixel-9 --android 15` | Start Android 15 on the Pixel 9-like profile (Windows; add license acceptance for first image download) |
| `npx cypress-mobile open --device pixel-9 --android 15` | Open Cypress on a selected profile (Windows) |
| `npx cypress-mobile run --device pixel-9 --android 15` | Run Cypress headlessly on a selected profile (Windows) |
| `npx cypress-mobile open` | Interactive Cypress workflow |
| `npx cypress-mobile open --embedded` | Optional Windows AUT step preview |
| `npx cypress-mobile inspect` | Start the local element Inspector |
| `npx cypress-mobile inspect --no-browser` | Print the Inspector URL without opening a browser |
| `npx cypress-mobile run` | Headless Cypress test execution |
| `npx cypress-mobile run --stop` | Execute tests and stop the managed stack |
| `npx cypress-mobile up --quick-boot` | Enable native Quick Boot on a fresh Windows stack |
| `npx cypress-mobile up --cold-boot` | Disable snapshot loading/saving on a fresh Windows stack |
| `npx cypress-mobile status` | Show environment status and detailed Windows device health checks |
| `npx cypress-mobile logs --no-follow` | Print runtime logs |
| `npx cypress-mobile down` | Stop the managed environment |

Pass Cypress arguments after `--`:

```bash
npx cypress-mobile run -- --spec cypress/e2e/mobile/login.cy.js
```

For manual configuration, advanced Appium capabilities, existing Cypress integrations, backend internals and environment variables, see the [Technical Reference](https://github.com/pete2121/cypress-mobile/blob/v0.7.0/docs/REFERENCE.md).

## Development

Clone this repository and run the following in its root:

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
npm pack
```

`npm pack` builds the distributable tarball. Install it into a separate consumer project to test the packaged CLI.

The repository includes GitHub Actions for automated Windows and Linux unit tests, plus explicitly dispatched smoke workflows for appropriately configured self-hosted WHPX and KVM runners.

| Validation | Evidence |
| --- | --- |
| TypeScript compilation and automated suite | 69/69 tests passed in the v0.7.0 local build (including mocked lifecycle regressions) |
| Package installation and config generation | Verified locally with mock device integration |
| Windows native demo and Inspector | Confirmed in earlier user tests |
| v0.5.0 APK installation and inspection | User-provided Windows screenshots show successful launch and element inspection |
| Literal resource ID selector regression | User confirmed v0.5.2 Inspector-generated literal-ID XPath selectors and the application test on a Windows Android emulator; automated regressions pass |
| New device profiles and Android 15 | Automated catalog, CLI, AVD isolation, image caching and Inspector metadata tests; Pixel 9-like Android 15 boot, Inspector and both native login demo tests confirmed by maintainer on Windows |
| Windows Quick Boot and device health | Maintainer observed 34.1 s Cold Boot vs 10.0 s second Quick Boot-enabled launch to Android services ready; all eight Quick Boot status checks passed and tests passed after Quick Boot; additional profiles pending |
| Android Tablet | Experimental; UiAutomator2 instrumentation no longer running during failure-screenshot capture in a maintainer test (root cause unresolved) |
| Linux KVM smoke and independently repeated generated-spec integration test | Full end-to-end verification still pending |

See [Validation record](https://github.com/pete2121/cypress-mobile/blob/v0.7.0/VALIDATION.md) for the distinction between automated mocks, user-observed device results and checks still pending.

### Contributing

Issues, reproducible bug reports, documentation improvements and pull requests are welcome. For emulator or Appium issues, include platform, Node version, CLI version, relevant sanitized logs and the smallest reproducible steps. Do **not** attach proprietary APKs, credentials or sensitive screenshots.

## Project status and limitations

Cypress Mobile **v0.7.0** is an early MVP, not a production-stability guarantee. Quick Boot is opt-in; the maintainer verified the Pixel 9-like Android 15 workflow on one Windows host, with broader validation pending.

- Native Android automation on a managed x64 emulator; physical devices, OEM-specific firmware, device farms, parallel suites, iOS and macOS/ARM support are not part of this version. Windows Pixel 9-like / Android 15 boot, Inspector and both demo tests were maintainer-verified; S25-like, Pixel 8-like and full cross-profile/session validation remain pending.
- Tablet profiles are experimental; a UiAutomator2 session loss was reported during tablet testing. Investigation is deferred to a later bug-fix release.
- WebView/HTML context and browser DOM automation are out of scope.
- Intermittent Android system ANR dialogs have been observed on Windows. The root cause is not resolved.
- The Inspector and embedded preview use snapshots, not a continuous interactive video stream.
- Appium/noVNC services are intended for loopback use; do not expose them on public networks. Test only trusted APKs.
- Android SDK/system image downloads require acceptance of the upstream terms. No hosted prebuilt Android image is included; the published npm package provisions its managed toolchain on first use.

## Documentation

- [Technical Reference](https://github.com/pete2121/cypress-mobile/blob/v0.7.0/docs/REFERENCE.md) — configuration, lifecycle, selectors and backend details.
- [Greek Quick Start](https://github.com/pete2121/cypress-mobile/blob/v0.7.0/QUICKSTART.el.md) — οδηγίες εγκατάστασης και χρήσης στα ελληνικά.
- [Validation record](https://github.com/pete2121/cypress-mobile/blob/v0.7.0/VALIDATION.md) — automated checks and real-device validation status.

## License and acknowledgments

[MIT License](https://github.com/pete2121/cypress-mobile/blob/v0.7.0/LICENSE) — applies to this project's own source code. Third-party components retain their respective licenses and terms.

Built around the excellent [Cypress](https://www.cypress.io/), [Appium](https://appium.io/), [Android Emulator](https://developer.android.com/studio/run/emulator), [UiAutomator2](https://github.com/appium/appium-uiautomator2-driver) and [Docker](https://www.docker.com/) ecosystems.

Cypress Mobile is an independent community project and is not affiliated with or endorsed by Cypress, Appium, Google, Samsung or the owners of the third-party apps shown in the documentation.

<div align="center">

**Install. Spin up. Inspect. Test.**

</div>
