# MAVIKA Mobile — Security Notes

## Scope of 0.3.0

- The app is offline-first and stores personal-space data on the device.
- No sign-in, cloud sync, chat, shared spaces, or network transfer of personal records is included.
- The local profile is not a server account.

## Local data protection

The app currently uses AsyncStorage. It is local persistence, **not application-level encryption**. Do not store passwords, authentication tokens, private keys, or other secrets in MAVIKA 0.3.0. Encrypted storage requires a separate implementation and migration plan.

## Dependency remediation — 2026-12-25

The feature branch now tests these dependency changes without downgrading Expo, React Native, or react-native-svg:

- css-select is overridden to 7.x, whose dependency chain uses css-what 8.x, domhandler 6.x, and domutils 4.x.
- css-what is pinned to the patched 8.1.x line.
- @expo/fingerprint's minimatch is overridden to 11.0.10 or later. This override previously passed the MAVIKA Android CI workflow, Expo Doctor, bundle export, and standalone Release APK assembly; the next CI run retests it alongside the selector changes.
- react-native-svg 15.16.0's CSS adapter contains its own older subset-removal algorithm. A local patch replaces its repeated array scans/splices with Set-based deduplication and cached ancestor traversal. This matters because upgrading the transitive domutils package alone does not patch code copied into that adapter.
- CI runs a focused CSS selector compatibility smoke test and a blocking production dependency audit before Android build steps.

The cross-major css-select override is deliberately treated as a compatibility change, not assumed safe. The smoke test exercises the custom adapter API and deep-tree selector behavior. Expo Doctor, Android export, native prebuild, and standalone APK assembly provide additional integration checks.

## Minimatch advisory scope

Expo maintainers state that the reported minimatch resource-exhaustion issues in Expo's fingerprint/build tooling are not reachable as a vulnerability in the shipped app runtime, and that SDK 58's dependency migration retains minimatch 10 in fingerprint because of breaking changes. MAVIKA still tests a scoped minimatch 11 override rather than silently accepting the audit finding. If the compatibility tests fail, we will not conceal the warning or force an unsafe upgrade; the correct fallback is to keep the build-tool advisory explicitly classified as non-runtime while waiting for an upstream-compatible Expo release.

Do not run npm audit fix --force: it proposes incompatible major-version changes and can downgrade the Expo / React Native toolchain.
