# MAVIKA Mobile — Security Notes

## Scope of 0.3.0

- The mobile app is offline-first and stores its personal-space data on the device.
- This build does not include sign-in, cloud sync, chat, shared spaces, or network transfer of personal records.
- Local profile details and records are not a server account.

## Local data protection

The app currently uses AsyncStorage. It is local persistence, **not application-level encryption**. Do not store passwords, authentication tokens, private keys, or other secrets in MAVIKA 0.3.0. A future encrypted-storage design requires a separate implementation and migration plan.

## Dependency audit — 2026-12-25

The production dependency audit reported 7 advisories: 5 moderate and 2 high. The high findings are transitive dependencies in the current Expo / React Native SVG dependency tree (including `domutils`); the report also identifies `css-what` and `minimatch`.

The automated `npm audit fix --force` recommendation would downgrade Expo and React Native SVG across major versions. That is not an acceptable blind fix for this app.

**Status: unresolved; not a clean audit.** Keep the audit visible in CI, do not force-downgrade packages, and revisit when compatible upstream fixes or a verified override are available. Any dependency change must pass Expo Doctor, Android bundle export, and a standalone Release APK build, followed by device testing.
