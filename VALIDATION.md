# Validation record — v0.7.0

## Changes in v0.7.0 — Emulator Lifecycle & Performance

- Windows-only opt-in native Quick Boot; explicit/default Cold Boot retains the existing no-snapshot flags. One Cold Boot fallback after safe cleanup and port checks. No custom snapshot cache or test state restoration. AVDs, toolchain cache and Appium reset configuration are preserved.
- Boot policy and elapsed Android services-ready timing recorded in backwards-compatible process state, with no claim that a native snapshot was actually loaded. Quick Boot shutdown allows additional time for emulator exit.
- Detailed, read-only status checks and targeted screen wake/stay-awake on new boot. Package-manager readiness required on reuse. A still-running unhealthy stack is reported without silently stopping existing tests.
- Automated mock regressions cover policy flags, fallback bounds, unsafe cleanup refusal, occupied ports, read-only health checks, unknown/asleep screen, startup readiness timing, ownership, active unhealthy stack and Linux flag rejection.
- Automated suite: 69/69 passed in the local build (mocked lifecycle coverage). Linux Docker unchanged.

### Maintainer Windows verification (v0.7.0)

On January 1, 2027 the maintainer supplied PowerShell screenshots from a Windows x64 PC with WHPX and 16 GB RAM, running Pixel 9-like / Android 15 / API 35. The reported Android services-ready timings were:

| Boot policy | Readiness time |
| --- | ---: |
| Cold Boot | 34.1 s |
| First Quick Boot-enabled launch | 32.7 s |
| Second Quick Boot-enabled launch | 10.0 s |

The last observation was 24.1 s (70.7%) shorter than the Cold Boot observation. Both Quick Boot status checks had all eight checks passing, including screen awake, managed Appium process and server ready. The maintainer subsequently reported that the tests passed after Quick Boot. These are maintainer-observed results, not an independently repeated integration run. The readiness timer does not include provisioning or Appium startup, and the selected policy alone does not establish that a native snapshot was restored. Sample size is one sequence; do not generalize the speedup.

Early Cold Boot status checks reported Appium identity/server not ready. One shutdown refused to terminate a PID whose managed process identity could not be verified; a subsequent down and both Quick Boot launches completed. The underlying causes have not been established. Quick Boot remains opt-in in this release. Additional profile/host measurements, explicit fallback on a real device, longer screen-idle testing, active session failure diagnosis and the tablet issue remain pending.

## Changes in v0.6.0 — device profiles and Android versions

- Native Windows support for Samsung S24-like (Android 14/API 34), Samsung S25-like (15/35), Pixel 8-like (14/34), Pixel 9-like (15/35), and Android Tablet (14/34 or 15/35).
- Validated CLI options on up/open/run; safe default and last-successful selection; active-stack switch requires down. Existing default AVD name/data and v0.2 toolchain cache retained. Additional system images provisioned with license consent, separately from the shared tools.
- Inspector displays selected profile and actual Android release/API read using targeted ADB; unknown properties are reported as unknown. No screenshot polling was added.
- Linux Docker default remains unchanged; alternate profile requests fail explicitly before startup.
- Automated tests cover the matrix, invalid options, independent AVD names, profile configuration, cache and consent, switch guard, persistence, runtime metadata and existing regressions.
- The existing intermittent Android ANR issue was not addressed.

### Maintainer Windows verification (v0.6.0)

- The project maintainer reported successful Pixel 9-like / Android 15 use on Windows and supplied an Inspector screenshot showing the runtime Android 15 / API 35 properties, 1080 × 2424 display and native hierarchy. The CLI catalog screenshot shows all six supported combinations. The maintainer also supplied an original 278-frame animated GIF (22.22 seconds) showing both native demo tests passing on the Pixel 9-like Android 15 AVD: valid credentials produce the welcome screen, invalid credentials produce the expected error, and the final Cypress runner shows two green tests. This is maintainer-recorded evidence, not an independently repeated integration run.
- Tablet testing exposed an error during failure screenshot capture: Appium could not proxy the screenshot request to UiAutomator2 because its instrumentation process was no longer running (the driver suggested a possible crash). The primary test failure and root cause have not been established. Both tablet configurations are documented as experimental; diagnosis is deferred to a later bug-fix release.
- Full verification of all Android versions, other new profiles, cross-profile persistence and additional APK/application tests remains pending. These screenshots and reports are real-host evidence supplied by the maintainer, not a repeated integration run in this workspace.

## Real Windows baseline (v0.2.0 and v0.3.1)

The project user confirmed both native Android demo tests green on Windows x64, WHPX and 16 GB RAM with v0.2.0. v0.3.0 connected the embedded preview but exhibited screen cropping, Android Pixel Launcher ANR and Appium assertion timeout; the cause was not conclusively isolated. v0.3.1 replaced repeated ADB captures with bounded step snapshots, and the user confirmed both green native demo tests and correctly sized embedded preview. The screenshot also showed repeated metadata fetch log entries. These are user-observed results, not tests performed in this workspace.

The user confirmed v0.4.0 native demo tests after manually dismissing an intermittent Pixel Launcher ANR, and shared a working screenshot of the inspector generating a password accessibility locator. The ANR root cause is not resolved.

## Changes in v0.5.2 — literal resource ID hotfix

The project owner reported a real Windows test failure after copying an unqualified resource ID from the Inspector. The same test worked after switching to an exact resource-ID XPath. To avoid UiAutomator2's automatic application-package prefixing, the Inspector now recommends an exact, quote-safe attribute XPath for noncanonical resource IDs. Canonical package-qualified IDs still use the native `id=` strategy; accessibility IDs keep priority. Duplicate IDs are not presented as unique. Existing tests and APK configuration are not rewritten.

New regression tests check literal IDs, canonical IDs (including Android framework IDs), quote escaping, duplicates, actual browser script copy actions, and the W3C locator sent through the bridge to a mock Appium server. The project owner verified the exact-XPath workaround, then installed the v0.5.2 tarball locally on Windows, shared a screenshot showing the new Resource ID XPath suggestion in the Inspector, and reported that the application test worked. This is user-observed verification on a real Android emulator, not an independently repeated integration run in this workspace. No change to timeouts, Android setup, or session handling is included in this hotfix.

## Changes in v0.5.1

- Registry-first installation docs, release-versioned public screenshot links, GitHub repository/homepage/issues metadata and consistent CLI version reporting.
- No change to Android provisioning, Appium bridge, selector behavior, APK installation or test APIs.
- v0.5.0 was published to npm according to the project owner. v0.5.1 was built and checked locally; publishing this new version and checking its live npm README remain release steps.

## Changes in v0.5.0

- Local browser file picker and bounded streaming APK upload, hash-addressed storage, AAPT2 manifest detection, explicit install and launch on the managed emulator.
- Session checks prevent taking over an already active Appium session. Recheck before launch, without interrupting tests or clearing app data.
- Separate, non-overwriting Cypress config/support/starter spec generation and copied launch command.
- HTTP mutation routes are same-origin, loopback/token-path scoped. APK selection is in-memory; files stay in the local project.
- Standalone APKs only, 512 MiB upload cap, first detected launcher when multiple are available.

## User-observed Windows APK workflow (v0.5.0)

The project user reported that the new workflow appeared to work and supplied real screenshots of APK installation progress, detected package/activity/version, confirmed activity launch, native hierarchy selection and generated locator code. This is evidence of a successful install/launch and inspect session on the user’s Windows PC, not an independently repeated integration test or proof of a complete generated-config test run. The public README APK screenshots were edited to anonymize the original application; they are illustrative, not raw diagnostic evidence. The automated checks were rerun for v0.5.1.

## Retained v0.4.0 behavior

- Managed fresh Windows open defaults to the interactive native emulator; optional open --embedded retains the step viewer. Fresh run defaults headless. Existing running stack is reused, with a window-mode notice; reset environment overrides and use down before changing modes.
- Preserved scoped Appium subprocess console hiding and the existing v0.2 toolchain cache, demo APK, Cypress API and Linux image.
- Added inspect command: loopback-only browser UI, manual snapshot refresh, screen hit-testing, hierarchy search, selector candidates, generated Cypress snippets and clipboard actions.
- Inspector reads source/screenshot from an existing managed Appium 2 session, never creates/deletes it, or uses ADB dump/screencap only when no active session is found. No automatic polling or direct manual device input through the inspector snapshot.
- Selector selection checks uniqueness in the source snapshot, decodes XML entities and supports quote-safe XPath; positional fallback is explicitly labeled fragile. Password text is omitted from the parsed hierarchy; screenshots may still contain sensitive data.
- Browser UI draws captured Android pixels rather than a simulated device. Screenshot and hierarchy are sequential, so inspect only while the UI is stable and tests are paused.

## Local checks

| Check | Result |
|---|---|
| Strict TypeScript compilation | PASS |
| Local automated suite | 59 passed, 0 failed |
| v0.6.0 Pixel 9-like boot / Android 15 / API 35 Inspector and both native demo tests | PASS (maintainer screenshot and original animated recording) |
| v0.6.0 tablet testing | Known UiAutomator2 session issue; experimental, unresolved |
| Default native Windows open / embedded opt-in / run headless | PASS (mock provider) |
| v0.3 viewer, bridge, subprocess wrapper, and lifecycle regressions | PASS (automated) |
| Native XML hierarchy, duplicate IDs, XPath escaping, password field handling | PASS |
| Literal resource ID suggestions, Inspector clipboard, mock Appium exact XPath | PASS |
| v0.5.2 Windows Inspector and APK test replay | PASS (reported by project owner; not independently reproduced) |
| Bounds hit-testing, generated Cypress code, browser click/parent/copy interactions | PASS (DOM/canvas fixture, not real browser) |
| Appium existing-session read-only calls and no-session ADB fallback, cleanup and rejection cases | PASS (mock HTTP/ADB) |
| Loopback HTTP routes, token path, cross-origin rejection and no unsolicited capture | PASS |
| APK upload bounds, parser, file integrity, safe installation and non-overwriting config | PASS (mock AAPT2/ADB, local filesystem and HTTP) |
| APK picker, install error and auto refresh, config and copied command | PASS (DOM/Canvas fixture) |
| Real v0.5.0 Windows emulator / APK installation / generated Cypress launch | NOT RUN |
| Linux Docker build, KVM probe and emulator boot | NOT RUN |

No Windows host or real Android emulator is available in this workspace. The Chromium launcher references a missing executable, so browser-rendered visual QA could not run. The new APK workflow has user-observed installation and inspection evidence, but must still be verified end to end on a real Windows host with a trusted standalone APK. Locators are suggestions; they may vary with native hierarchy and app state. The first verification should close Cypress, run up and inspect, load a trusted APK, check detected metadata, install and launch, inspect an element, generate the config, and run the generated launch spec using the copied command. Then re-run the original demo to confirm its configuration was preserved. Try the active-session path only when Cypress is paused, not while actions execute. No prebuilt Android Docker image has been published.
