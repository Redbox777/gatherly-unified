# MAVIKA Redesign — Screen Map

## Goal

Expand the approved five-screen visual direction into a navigable product-wide UI map. This is a presentation and interaction prototype only; it does not imply that the listed product capabilities are implemented.

## Visual direction

- Apple Minimal as the primary layout language: restrained surfaces, clear hierarchy, whitespace and typography.
- MAVIKA identity through navy/graphite foundations and emerald/turquoise accents.
- Android-friendly touch targets and navigation.
- Light and dark themes remain separate.
- Glass effects are accents, not a blanket treatment.

## Prototype inventory

The preview contains 5 original top-level screens plus 54 feature entries grouped into 10 domains:

1. People and contacts (6): friends, add friend, invite/QR, contact profile, requests, contact groups.
2. Messaging and communication (7): inbox, new chat, group chat, chat information, attachments, calls, messaging security.
3. Spaces (6): personal space, shared space, create space, members, access rights, activity history.
4. Calendar and meetings (6): month, week, day, create meeting, meeting detail, reminders.
5. Tasks and projects (7): task list, create task, task detail, projects, project detail, project board, project team.
6. Notes and materials (5): notes list, note editor, note detail, files, object links.
7. Search and notifications (3): global search, notification center, notification settings.
8. PIKA assistant (2): assistant home, context and permissions.
9. Account and security (6): sign-in, recovery, active sessions, devices, sync, privacy.
10. Settings and support (5): appearance, backup, storage, diagnostics, help and feedback.

Total: 59 navigable screen states (5 initial screens + 54 feature entries).

## Prototype behavior and boundaries

- Feature catalogue and feature pages are local-only UI.
- Category-specific sample layouts are illustrative; all data is mock data unless a screen explicitly reads existing local profile/meeting/task data.
- No new API calls, database tables, migrations, authentication changes, sync behavior, encryption claims, or production actions are introduced.
- PIKA is a future concept and is not connected to an AI backend.
- Messaging security screen is an information architecture placeholder; it does not claim that E2EE is currently active.

## Recommended implementation sequence

1. Stabilize the screen map and visual language; collect review feedback.
2. Finish auth/recovery and messaging bug fixes independently.
3. Implement local-first personal calendar, meetings, tasks and notes using existing repositories after an audit.
4. Implement shared-space membership and server-side authorization only after API authentication compatibility is resolved.
5. Add notifications, files, device linking and opt-in sync with explicit data ownership boundaries.
6. Add PIKA only after permissions and context boundaries are designed.

Each feature should move from UI mockup to implementation through its own scoped task/branch, tests and review. Keep the stable app usable while work proceeds in isolated branches.
