# MAVIKA invite-based identity (test implementation)

## Flow

- The first account is bootstrapped with the server-side `MAVIKA_FOUNDER_CODE` secret.
- The first successful activation receives the immutable `founder` role.
- Every activated account receives a public `MVK-XXXXXX` ID and one fresh, single-use invitation code.
- A user can create another invitation through `POST /mavika/invitations`.
- Redeeming an invitation creates a separate `member` account, records who invited it, and consumes the invitation atomically.
- Usernames are case-folded for uniqueness. Roles and progression are separate; level/experience start at 1/0.

## API

### Activate an account

`POST /mavika/auth/activate`

```json
{
  "username": "nickname",
  "promo_code": "one-time-invitation-code"
}
```

Returns the new account profile, a bearer access token, and the next one-time invitation code. The invitation code is returned once; only its SHA-256 digest is stored.

### Read the current account

`GET /mavika/auth/me`

Requires `Authorization: Bearer <access_token>`.

### Create another invitation

`POST /mavika/invitations`

Requires a bearer session and returns a single-use invitation code.

### Friends API

The existing `/mavika/*` friends endpoints now also accept bearer sessions, so native Android clients do not need to extract an HTTP-only browser cookie.

## Render test setup

Before testing the first founder activation, add a secret environment variable in Render:

- Key: `MAVIKA_FOUNDER_CODE`
- Value: generate a long random value and keep it private; do not commit it to GitHub or share it with invitees.

Deploy the branch only after reviewing this PR. The current Render test service uses ephemeral SQLite storage; accounts and invitation records can disappear after restart/redeploy. Do not use real personal data.

## Security and current limitations

- Invitation codes are single-use and stored as hashes.
- The founder bootstrap code is server-side configuration and can create only the first founder.
- A bearer session is issued to the device after activation; the Android client must store it in secure storage.
- The initial implementation does not yet include a username/password login or Telegram account recovery. A new device needs a separately designed recovery/device-link flow. Do not treat a public MAVIKA ID as a credential.
- Existing email endpoints are retained for legacy web compatibility; the MAVIKA mobile flow uses invite activation instead.
- Backup encryption/password management is not changed by this PR. The existing encrypted backup must be reviewed separately before claiming password recovery or Telegram recovery is implemented.
