# MAVIKA mobile client

This directory contains the native mobile client built with Expo SDK 58, React 19.3 and React Native 0.88.

## Current stage

The first commit is a native UI foundation:
- opens directly into a local demo space; no registration or sign-in screen;
- includes sample meetings, basic tab navigation, meeting details and local meeting creation in app state;
- does not call the backend or claim that demo data is synchronized or durably stored yet.

## Migration principles

- Keep the existing FastAPI backend, SQLite persistence and domain rules.
- Keep the current PWA as a separate web client while the native client is developed.
- Do not port browser-only DOM, IndexedDB, Service Worker or Web Push code directly into React Native.
- Replace browser persistence with a native-compatible local data layer; preserve the PWA's offline queue semantics only after they are mapped and tested.
- Keep authentication, email delivery and encryption integrations out of the default demo flow. Do not delete the existing auth or security architecture.
- Do not simulate server synchronization in demo mode.

## Next implementation stages

1. Introduce a typed API client for the existing FastAPI routes and environment-based API origin.
2. Add durable local storage and a repository layer for demo and offline data.
3. Port meetings, participants, notes, tasks, venue and finance modules screen by screen.
4. Implement a native offline outbox with explicit conflict and retry handling; do not reuse IndexedDB or service-worker code.
5. Add diagnostics, tests, Android development build and CI validation.
6. Revisit optional authentication and online collaboration only after the local-first experience is stable.

## Running

Use Node.js 22.13 or newer. From this directory:

```sh
npm install
npx expo start
```

SDK 58 dependency alignment and native builds must be validated in CI or a local Expo development environment before calling this scaffold build-ready.
