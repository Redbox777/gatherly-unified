## MAVIKA Block 2 — Shared space and activity organization

Build this block on `feature/mavika-block-2-shared-space`, based on the user-accepted Block 1 branch. Keep it isolated from production and do not merge Block 1 or Block 2 automatically.

### Scope
- Shared spaces / groups and participant membership.
- Shared meetings with title, date, time, place, description and participants.
- Shared calendar view.
- Tasks and notes linked bidirectionally to meetings.
- Expense records only where the existing event model supports them; do not expand into a finance module.
- Explicit permissions: owner, editor, viewer; enforce on the server, not only in UI.
- Meeting details screen with edit/delete and linked tasks/notes.
- Keep personal-space data local and separate from shared-space data.
- Preserve existing local SQLite records, backups and Block 1 friends/messages.

### Required technical audit before implementation
- Map existing event, participant, invitation, task, note and expense APIs and repositories.
- Verify actual database backend and migrations for each repository; do not assume the documented PostgreSQL layer is the only persistence path.
- Verify mobile authentication headers/cookies against event endpoints before wiring mobile calls.
- Identify existing screens/navigation and reuse working components rather than creating duplicate data models.
- Check authorization for owner/member access, role enforcement, and removed participants.

### Acceptance criteria
1. Create a shared space and invite/add a participant.
2. Both authorized users can see the same shared meeting.
3. Meeting details show participants, linked tasks and linked notes.
4. Create/edit/complete/delete tasks according to permissions.
5. Create/edit/delete notes according to author/owner permissions and visibility.
6. Calendar distinguishes personal local events from shared server events.
7. Unauthorized users cannot read or mutate shared data through direct API calls.
8. Offline behavior is explicit: local personal data remains usable; shared writes queue safely or clearly report unavailable network; no silent data loss.
9. Existing Block 1 friend and message flows continue to pass.
10. CI, backend integration tests, mobile smoke tests and release APK build pass.

### Guardrails
- No production deploy, destructive migrations, bulk data moves, or auth-provider migration in this block.
- Do not change the accepted guest-mode behavior except where required for API compatibility; keep guest mode test-service-only.
- No Block 3 work until Block 2 is manually tested and accepted.
