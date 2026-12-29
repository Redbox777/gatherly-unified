# MAVIKA Build 24 — Authentication and Recovery

Base branch: `feature/mavika-build-23-message-performance`
Working branch: `feature/mavika-build-24-auth-recovery`

## Goal

Make registration/activation, password login, and recovery predictable and testable in the Android app without changing local SQLite data or deleting server accounts.

## Findings from Build 23 source review

- `mobile/src/screens/FriendsScreen.js` already contains activation, login, and recovery UI handlers.
- It imports and calls `activateAccount`, `loginAccount`, and `recoverAccount` from `MavikaApi.js`.
- `mobile/src/services/MavikaApi.js` sends login as `{ username, password }` and recovery as `{ username, recovery_key, new_password }`.
- Backend `app/interfaces/web/mavika_password_auth.py` returns HTTP 401 with `Invalid username or password` for login failures, but `Invalid recovery credentials` for recovery-key failures.
- Successful recovery rotates the recovery key, revokes prior sessions, creates a new session, and returns the replacement key.
- The mobile recovery handler displays the replacement key in an Alert before completing authentication.

## Required work

1. Trace the actual navigation path to `FriendsScreen` and confirm which installed APK/build the user tested.
2. Trace activation/registration storage and username normalization end-to-end (client, API schema, PostgreSQL repository).
3. Confirm whether the reported “incorrect username or password” message came from the login action; distinguish it from the recovery endpoint's error.
4. Improve error mapping so login and recovery failures cannot be confused. Preserve useful server diagnostics without exposing internal details.
5. Review recovery-key input handling (leading/trailing whitespace, accidental line breaks, case sensitivity); do not silently mutate the key beyond safe trimming unless the backend format explicitly permits it.
6. Verify password constraints and username normalization match between client and server.
7. Ensure successful recovery clearly shows the replacement recovery key, requires acknowledgement, and does not lose it if the user dismisses the app unexpectedly. Consider a dedicated reveal/copy/save screen rather than a transient Alert.
8. Add automated tests for login success/failure, recovery success/failure, key rotation, revoked sessions, and client error mapping.
9. Run relevant mobile smoke tests and backend tests; inspect CI results.
10. Build a new APK only after tests pass.

## Safety constraints

- Do not delete PostgreSQL accounts, sessions, invitations, friends, or messages as part of this build.
- Do not clear or replace local SQLite data.
- Do not modify the stable Build 23 branch.
- Never ask the user to send passwords or recovery keys in chat.
- A recovery attempt must not rotate a key unless the server confirms successful recovery.

## Acceptance criteria

- Existing account can log in with the correct username/password.
- Incorrect username/password produces a clear login-specific message.
- Recovery with the correct username/key sets the new password, revokes old sessions, and returns a replacement key exactly once.
- Incorrect recovery credentials produce a recovery-specific message, not a login message.
- User can securely capture the replacement recovery key before leaving the success screen.
- Existing local data remains unchanged.
- CI tests pass and APK artifact is available for user testing.
