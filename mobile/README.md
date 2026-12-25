# MAVIKA mobile client

## First usable mobile foundation — 0.2.0

This is the first functional local-first mobile shell for MAVIKA. It opens directly into the demo space; there is no mandatory registration or sign-in.

### Included

- MAVIKA-branded mobile shell and navigation.
- Two selectable workspaces: **Light** and **Emerald**.
- Home dashboard with upcoming meetings and the Pika-Pika local helper panel.
- Meetings: list, details and local creation.
- Notes: list and local creation.
- Tasks: list, creation and completion toggle.
- Profile/settings: local demo profile, theme selection, account/recovery explanation and demo reset.
- Durable on-device storage using AsyncStorage. Meetings, notes, tasks and theme survive an app restart.
- Demo data is seeded only on first launch or after a user-initiated demo reset.

### Deliberate boundaries

- Demo mode is the default entry point. No email, password or server authentication is required.
- The account screen explains the future online sign-in/recovery flow; it does not pretend to authenticate.
- No network calls, friend graph, messages, invitations or server synchronization are enabled.
- Pika-Pika is currently a small offline helper surface with local guidance, not a connected LLM, voice assistant or autonomous agent.
- The two color themes are implemented as Light and Emerald. The old design record clearly confirms the light navy/teal/emerald brand direction; Emerald is an implemented second theme based on the user's recollection and remains easy to rename/refine.
- This is a mobile-first native client. The desktop workspace remains a separate responsive design target and is not claimed to be complete here.

### Architecture

- Keep the existing FastAPI backend, SQLite persistence and domain rules.
- Keep the PWA as a separate web client while the native client is developed.
- Do not port browser-only DOM, IndexedDB, Service Worker or Web Push code into React Native.
- Local storage is behind the mobile client state boundary; replace/extend it with a repository abstraction and SQLite when the offline data model grows.
- Keep authentication, email delivery and encryption integrations out of the default demo flow. Do not delete the existing auth or security architecture.
- Do not simulate server synchronization in demo mode.

### Run

Use Node.js 22.13 or newer. From this directory:

```sh
npm install
npx expo start
```

The CI workflow runs Expo Doctor, Android JS export, native Android debug assembly and uploads the APK as a workflow artifact.
