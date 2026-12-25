# MAVIKA Mobile — Security Notes

## Scope of 0.3.0

- Offline-first local storage for personal-space data.
- No sign-in, cloud sync, chat, shared spaces, or network transfer of personal records.
- AsyncStorage is local persistence, **not application-level encryption**. Do not store passwords, tokens, private keys, or other secrets.

## Dependency remediation — Build 6

The dependency audit findings from the previous build have been addressed without downgrading Expo, React Native, or react-native-svg.

- **domutils:** upgraded from 3.2.2 to 4.1.2 by moving the transitive selector engine from css-select 5.2.2 to 7.0.0. The resulting chain uses domhandler 6.0.1 and css-what 8.1.0.
- **SVG adapter:** react-native-svg 15.16.0 contains its own subset-removal helper. The postinstall patch replaces repeated array scans and splices with Set-based deduplication and memoized ancestor traversal. The focused smoke test checks the patch and exercises the css-select 7 adapter.
- **minimatch:** the dependency tree is forced to patched 11.0.10. Expo SDK 58's @expo/fingerprint 0.22.0 declares minimatch ^10.2.6, so this is a cross-major override. CI now runs the actual Expo fingerprint API to test this compatibility rather than assuming it.
- **CI gates:** clean lockfile regeneration, npm ci, resolved dependency-tree inspection, SVG selector smoke test, Expo fingerprint generation, npm audit --omit=dev --audit-level=low, Expo Doctor, Android bundle export, native prebuild, and standalone Release APK assembly.

## Security scope and limitations

Expo maintainers have stated that the minimatch resource-exhaustion advisories in their fingerprint/build tooling are not reachable as a vulnerability in the shipped app runtime. MAVIKA nevertheless uses a patched minimatch version and tests the actual fingerprint API. The minimatch override is retained only if the fingerprint and Android build checks pass.

The app still uses unencrypted AsyncStorage. The dependency audit being clean does not mean local app data is encrypted. Encrypted storage requires a separate implementation and migration plan.

Do not run npm audit fix --force: it previously proposed incompatible major-version changes, including downgrading the Expo / React Native toolchain.
