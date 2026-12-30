# MAVIKA Build 25 — Recovery key hardening

Base branch: `feature/mavika-build-24-auth-recovery`
Working branch: `feature/mavika-build-25-recovery-key-hardening`

## Scope

Build 25 is a focused recovery-key reliability patch. It does not change account records, rotate keys, clear sessions, delete database rows, or alter the stable branch.

## Changes

- Normalize only whitespace in a pasted recovery key on Android and again at the API boundary. The key is URL-safe ASCII; case and all non-whitespace characters remain significant.
- Replace the transient Android Alert with a persistent, selectable recovery-key panel. The key remains visible until the user acknowledges that it has been saved.
- After acknowledgement, load the authenticated profile before returning to the signed-in state.
- Extend the integration test to verify that a valid recovery key with a copied line break and whitespace succeeds, while replay of the old key still fails.
- Bump Android versionCode to 25 and app version to 0.4.7.

## Test plan

- Run the full repository quality workflow.
- Build the Android APK.
- Deploy the matching backend branch to the test Render service only after CI passes.
- Test recovery using the existing key for the existing account. A successful recovery rotates that key; preserve the newly returned key securely.

## Safety

- No account deletion or database reset in Build 25.
- Do not log, transmit to chat, or store recovery keys in diagnostics.
- Build 26 database reset is a separate, destructive operation. It must not be run automatically; first take a backup, confirm the exact test database and scope, and obtain explicit confirmation immediately before deletion.
