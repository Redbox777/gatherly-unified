# MAVIKA mobile client

## MAVIKA 0.3.0 — Build 11 (Stability and Offline Workflow Upgrade)

MAVIKA is a mobile-first, offline-first personal space. The app opens directly into a local demo profile; no account, password, server or network connection is required.

### Included in this build

### Build 11 — stability and offline workflow upgrade

- Strict local date/time validation, local-time defaults, linked-record cleanup and integrity repair during backup restore.
- Bounded retry for encrypted local persistence and Android modal transition adjustment.
- On-device reminders for meetings and task due dates; recurring meeting occurrences are expanded in the calendar and next 12 reminders are scheduled.
- Search, category filters, deterministic sorting, archive views and local change history.
- Encrypted local attachments (5 MB per file) with protected portable-backup inclusion (15 MB total).
- Password-protected portable backups using PBKDF2-HMAC-SHA256 (524,288 iterations) and AES-256-GCM; restore by file selection.
- Expanded domain, attachment and backup regression smoke tests.

Native Android home-screen widgets are not yet shipped; Build 11 prepares a stable summary contract for the later widget provider.

- Light and Emerald themes; responsive phone and tablet navigation.
- Home dashboard and local Pika-Pika guidance.
- Meetings: create, view, edit and delete; date, time, place and description.
- Calendar: month navigation, day selection and meeting markers/list.
- Notes: create, edit and delete.
- Tasks: create, edit, complete and delete; due date and priority field.
- Local persistence with AsyncStorage and migration from the 0.2.x storage key/schema.
- Password-protected portable backup file export/import, including encrypted attachment payloads.
- Local diagnostics for storage readability, data structure and duplicate record IDs; diagnostic report can be shared.

### Deliberately deferred

- Supabase, server registration, authentication and cloud sync.
- Friends, invitations, shared multi-user meetings and chat/messages.
- Cloud file storage and remote AI for Pika-Pika.
- Custom app icon and splash artwork (awaiting approved image assets).

### Data and privacy

The app stores its working data locally on the device. Backup export contains the user's profile, meetings, notes, tasks and settings; the user controls where the exported JSON is shared. Restoring replaces the current local dataset after confirmation. Diagnostics do not intentionally include note or task text in their report.

### Run

Use Node.js 22.13 or newer. From this directory:

```sh
npm ci
npx expo start
```

The GitHub Actions workflow runs Expo Doctor, Android JS export, generates the native Android project, assembles a standalone release APK and uploads it as an artifact. CI success does not replace installation and runtime testing on a physical Android device.
