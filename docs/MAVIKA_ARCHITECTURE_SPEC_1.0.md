# MAVIKA — Unified Architecture Specification 1.0

**Status:** Proposed engineering baseline  
**Date:** 2026-12-29  
**Scope:** Native Android application, local-first core, Online Core, messaging foundation, explicit sharing and future shared spaces.

This document is the implementation contract for the next MAVIKA development stages. It does not authorize deployment, production migration, automatic cloud upload, or publication of a release APK.

## 1. Product and architectural principles

MAVIKA is a personal and shared-life system, not a messenger clone. The personal workspace remains useful without an account or network. Online features add identity, friendships, conversations and explicitly shared collaboration; they must not take ownership of the user's local data.

Non-negotiable rules:

1. **Offline-first:** local operations must not depend on network availability.
2. **Local by default:** meetings, notes, tasks, files, records and memories remain on the device unless the owner explicitly shares a selected object.
3. **No implicit access:** a relation/link between objects is not an access grant. Linking a private note to a shared meeting does not expose the note.
4. **Explicit consent:** sharing names the recipient(s), object(s), permission level and action. Group membership does not grant blanket access to a user's private workspace.
5. **Server authorization is authoritative:** local flags, cached membership, MAVIKA IDs and queued payloads are never proof of access.
6. **Incremental change:** preserve working meetings, calendar, notes, tasks, SQLite, backup/restore, encrypted attachments, reminders and diagnostics. No big-bang rewrite.
7. **Recoverability:** migrations, sync and destructive operations must be transactional and testable.
8. **Honest security claims:** HTTPS and encrypted local storage are not end-to-end encryption. Do not describe messaging as E2EE until a separate cryptographic protocol, key lifecycle and multi-device recovery have been implemented and audited.

## 2. Current baseline (verified from repository)

- Native app: React Native + Expo SDK 58; SQLite via `expo-sqlite`; SecureStore for the native bearer session.
- Local repository: `mobile/src/storage/MavikaLocalRepository.js`; current SQLite schema version 3.
- Personal records currently persisted as encrypted payloads in `mavika_records`, grouped by `meetings`, `notes`, `tasks`; metadata and spaces are stored separately. Revision history exists.
- SQLite v3 creates `mavika_outbox`, but the current repository does not yet expose a complete native sync/outbox workflow. Do not assume it is implemented.
- Current native local repository uses AsyncStorage only for legacy import; it should not be reintroduced as the primary store.
- Existing encrypted portable backup uses PBKDF2-HMAC-SHA256 and AES-256-GCM. Existing attachment encryption and backup inclusion must remain regression-tested.
- Online identity and friend API are on `feature/mavika-friends-api`; invite-only activation and Bearer support were merged in PR #122, commit `87b987791278f454e8ebb50b08653f1f127fc9c3`.
- Android Friends client is PR #121, branch `feature/mavika-native-friends-client`, still Draft at the time of this specification. Its branch was created from the pre-#122 base and must be updated/retested against the current backend base before integration.
- The backend currently has no native message/conversation API or message/chat persistence tables in the inspected tree.
- The current Render test service uses ephemeral SQLite storage. It is not a production persistence layer; production requires persistent database and object storage.

## 3. Logical architecture

Use five explicit layers:

### 3.1 Local Core
Owns personal data and all offline-capable workflows:
- profile/preferences stored locally;
- calendar and meetings;
- notes and tasks;
- plans, records and memories;
- local files and encrypted attachments;
- personal spaces and local object relationships;
- local backup/restore and diagnostics.

Local Core must not call Online Core as a prerequisite for creating, editing, reading or deleting personal records.

### 3.2 Online Core
Owns only server-side collaboration primitives:
- MAVIKA account identity and device sessions;
- MAVIKA ID lookup;
- friend requests and accepted friendships;
- direct conversations and group conversations;
- conversation membership and message delivery state;
- explicit share grants for selected local objects;
- remote encrypted attachment blobs and their access metadata;
- server-side notifications/push delivery metadata.

Online Core must not silently import the personal SQLite database or scan local files.

### 3.3 Integration and Sync Layer
Owns:
- local outbox and retry scheduling;
- server change cursors;
- idempotency keys;
- per-conversation ordering;
- conflict/error classification;
- network state and explicit sync controls;
- attachment upload/download jobs.

The integration layer translates local domain commands into allowlisted API operations. It does not send arbitrary URLs or SQL supplied by the client.

### 3.4 Security Layer
Owns:
- SecureStore bearer session;
- local encryption and backup cryptography;
- server authorization checks;
- share-grant evaluation;
- attachment key handling;
- session expiry/revocation;
- audit-safe diagnostics.

### 3.5 Presentation Layer
Owns screens and reusable components. Screens call application use cases, not raw SQL or ad-hoc HTTP. UI redesign is a separate later stage after module behavior and component contracts stabilize.

## 4. Domain boundaries and ownership

Every record has a stable local ID and an explicit owner. A record may be related to another record without becoming shared.

Recommended object access levels:
- `private`: owner only;
- `selected_people`: explicitly named MAVIKA accounts;
- `shared_space`: only members with an explicit grant in that space;
- `public`: future capability; disabled until separately designed and reviewed.

Permission capabilities should be explicit, not inferred from a single boolean:
- `view`
- `comment`
- `edit`
- `manage_access`

The owner remains the source of truth for local objects. The server stores only the shared representation or encrypted payload that the owner deliberately publishes. Revoking a grant blocks future server access; it cannot erase copies already downloaded by a recipient. The UI must explain this limitation.

## 5. Friends and account lifecycle

### 5.1 Friends MVP
- invite-only activation creates a MAVIKA account and bearer session;
- public MAVIKA ID is an address/lookup identifier, never a credential;
- a friend request remains pending until recipient acceptance;
- friendship exists only after mutual consent;
- either side can remove the friendship;
- friend removal must not silently delete conversation history or previously downloaded copies;
- future message sending must re-check conversation membership and applicable block/restriction state.

### 5.2 Session lifecycle
- access token is stored only in SecureStore on native devices;
- logout clears local credentials immediately;
- server-side revocation is required before production;
- expired/revoked sessions stop sync and require reauthentication;
- new-device recovery/device linking is a separate required design, not solved by MAVIKA ID;
- never persist invite plaintext for later server retrieval. A newly issued invitation is a new one-time secret; show it once and provide copy/share at creation.

## 6. Messaging MVP — scope and sequence

Implement in stages; do not build groups and file sharing before direct messaging is stable.

### Stage M1 — one-to-one text conversations
- create/open a direct conversation between accepted friends;
- one canonical conversation per unordered pair of accounts;
- paginated history;
- send text message;
- local optimistic display with `queued` state;
- retry after network interruption using the same operation ID;
- server-authoritative message ID, sender, timestamp and sequence;
- sent/delivered/read states with precise semantics;
- message failure and retry UI;
- no automatic import of notes, meetings or attachments.

### Stage M2 — message operations
- edit own message within a defined edit window (or omit editing from first release);
- delete for self;
- delete for everyone only as a server-authorized tombstone with an explicit policy;
- reply/reference to a message;
- reactions only after core delivery correctness;
- block/report and conversation mute controls before wider rollout.

### Stage M3 — attachments and selected object sharing
- attach a file only after explicit user selection;
- encrypt file locally before upload;
- upload encrypted bytes, not plaintext private files;
- issue a per-recipient or per-conversation key grant only to authorized participants;
- show upload/download progress, size/type limits and failure/retry;
- share a local note/meeting/task only through a separate confirmation showing recipient, object and permissions;
- a message containing a link to a local object is not enough to grant access; server must verify an explicit share grant.

### Stage M4 — group conversations
- explicit group creation and member selection;
- roles: owner/admin/member (with narrowly defined capabilities);
- membership changes are auditable;
- new members do not automatically receive old private objects;
- leaving/removal revokes future server access but cannot retract downloaded copies;
- group membership never grants access to the creator's personal space.

## 7. Data model — proposed server entities

Use UUID primary keys and UTC timestamps. Keep account identity separate from chat identity.

### 7.1 `mavika_conversations`
- `id`
- `kind` = `direct` | `group`
- `created_by`
- `created_at`
- `updated_at`
- `last_message_sequence`
- unique canonical pair key for direct conversations (normalized low/high account IDs).

### 7.2 `mavika_conversation_members`
- `conversation_id`
- `user_id`
- `role`
- `joined_at`
- `left_at` nullable
- `last_read_sequence`
- `muted_until` nullable
- unique active membership per conversation/user.

### 7.3 `mavika_messages`
- `id`
- `conversation_id`
- `sequence` (monotonic within conversation)
- `sender_id`
- `client_operation_id` (idempotency key)
- `kind` = `text` | `attachment` | `system`
- `body` or `encrypted_payload` depending on selected security mode
- `created_at` server UTC
- `edited_at` nullable
- `deleted_at` nullable
- unique `(sender_id, client_operation_id)`
- unique `(conversation_id, sequence)`.

### 7.4 `mavika_message_receipts`
For MVP, prefer member-level read cursor in `mavika_conversation_members` instead of one receipt row per message. Add per-message receipts only if product behavior requires them. Delivery means server accepted and persisted the message; it does not prove a recipient device displayed it. Read means the recipient explicitly advanced the read cursor.

### 7.5 `mavika_attachments`
- `id`
- `conversation_id`
- `message_id`
- `uploaded_by`
- `object_key`
- `content_type`
- `byte_size`
- `sha256_ciphertext`
- `encryption_version`
- `created_at`
- lifecycle state and expiry metadata.

The object store is private. Download URLs must be short-lived and issued only after membership/permission checks. Do not store plaintext file keys in a public metadata endpoint.

### 7.6 `mavika_share_grants`
- `id`
- `owner_user_id`
- `object_type`
- `object_id` (opaque client object ID)
- `recipient_type` = `user` | `conversation` | `space`
- `recipient_id`
- `permissions` (validated capability set)
- `created_at`
- `revoked_at` nullable
- `revision`.

A grant must be independently created/revoked. Do not infer it from a message, friend relationship, object link or group membership.

## 8. Data model — proposed native SQLite entities

Add a separate migration series for collaboration tables; do not overload the current `mavika_records` snapshot collections.

Suggested tables:
- `mavika_local_conversations`
- `mavika_local_conversation_members`
- `mavika_local_messages`
- `mavika_local_attachments`
- `mavika_local_outbox`
- `mavika_local_sync_state`
- `mavika_local_share_grants`

Store message content encrypted at rest using the existing security module or a versioned message-encryption envelope. Keep indexes on conversation + sequence, status + created time, and operation ID. Foreign keys should cascade only for strictly dependent local rows; user-visible deletion should use explicit tombstones where sync needs to propagate the action.

Do not put bearer tokens or invite codes in the message outbox. Outbox records contain only operation IDs, conversation IDs, payloads, timestamps, attempt metadata and status. Session credentials are read from SecureStore at send time.

## 9. Sync and delivery contract

### 9.1 Message send
1. Generate a UUID `client_operation_id` once.
2. Write the message and outbox row in one local SQLite transaction.
3. Display it immediately as `queued`.
4. When online and authenticated, send the same operation ID and payload.
5. Server verifies active session, conversation membership, sender identity, payload limits and idempotency.
6. Server allocates sequence and persists the message atomically.
7. Client marks it `sent` after server acknowledgement and stores canonical server ID/sequence/time.
8. Retry timeouts with the same operation ID; never create a new ID just because the response was lost.

### 9.2 Receive and reconcile
- fetch by conversation cursor/sequence;
- deduplicate by server message ID and sequence;
- never trust client-provided sender ID or server timestamp;
- update local read cursor only when UI/product semantics say the conversation was read;
- keep one ordered sender per conversation;
- a permanent 4xx validation/authorization error becomes `failed` and is shown to the user;
- network/5xx errors remain retryable with capped exponential backoff and jitter;
- 429 respects `Retry-After`;
- 401 pauses all network work until a valid session is restored.

### 9.3 Conflict behavior
Messages are append-only for the first MVP. Avoid last-write-wins. Edit/delete actions, if enabled, are separate commands with their own idempotency IDs and authorization checks. Conversation sequence is allocated server-side in the same transaction as message insert.

## 10. API contract — proposed

All native routes require `Authorization: Bearer <token>` and enforce server-side membership.

- `POST /mavika/conversations/direct` — create-or-return canonical direct conversation with an accepted friend.
- `GET /mavika/conversations?cursor=...` — list conversations visible to current account.
- `GET /mavika/conversations/{id}/messages?before_sequence=...` — paginated history.
- `POST /mavika/conversations/{id}/messages` — create message with `client_operation_id`.
- `POST /mavika/conversations/{id}/read` — advance member read cursor.
- `POST /mavika/conversations/{id}/attachments/init` — authorize attachment metadata and upload intent.
- `POST /mavika/conversations/{id}/attachments/complete` — verify uploaded encrypted blob and finalize.
- `POST /mavika/shares` / `DELETE /mavika/shares/{id}` — create/revoke explicit object access grant.

Do not implement a generic `/sync` endpoint that accepts arbitrary mutations. Each operation has a typed schema, strict size limits and a dedicated authorization path.

## 11. Attachment and object-sharing rules

- Local attachments remain local until the user selects one for upload.
- The upload pipeline must encrypt before bytes leave the device.
- Server stores ciphertext and minimal routing metadata only.
- Each recipient must be authorized before key material or a download URL is issued.
- A shared object should use a versioned, explicit shared snapshot; do not expose a live local database row by ID.
- Revocation prevents future access but cannot claw back copies already downloaded or photographed.
- The owner can stop future updates or revoke the grant without deleting the original local object.

## 12. Application code structure

Keep `App.js` as composition/navigation entry only over time. Extract incrementally:

- `src/domain/`: pure entities, invariants, validation and migrations;
- `src/application/`: use cases (create meeting, send message, grant access);
- `src/storage/`: SQLite repositories and transaction boundaries;
- `src/services/api/`: typed HTTP client and route adapters;
- `src/sync/`: outbox, retry, cursors and reconciliation;
- `src/security/`: encryption, secure session and permission checks;
- `src/screens/`: screen-level state and presentation;
- `src/components/`: reusable UI primitives and design tokens.

No screen should issue raw SQL. No domain module should import React Native, Expo UI or fetch. No UI component should silently trigger remote upload.

## 13. Testing and quality gates

### Existing features — regression gate
- launch with airplane mode;
- create/edit/delete meeting, note and task;
- calendar navigation and reminders;
- backup export, restore and wrong-password rejection;
- encrypted attachment add/open/remove;
- migration from each supported prior schema;
- diagnostics and database integrity;
- light/dark theme rendering;
- no unexpected network calls from Local Core.

### Friends gate
- founder bootstrap exactly once;
- invitation chain and replay rejection;
- Bearer authentication for every Friends route;
- two distinct accounts on separate clients;
- send, incoming list, accept, outgoing list, remove;
- self-request, duplicate request, unknown ID and expired session;
- invite copy/share and reissue after lost one-time code;
- logout clears local token; server revocation once implemented.

### Messaging gate
- offline enqueue survives app restart;
- replay after lost response does not duplicate;
- same operation ID with changed payload is rejected;
- non-member cannot read/send;
- sender identity cannot be spoofed;
- sequence ordering under concurrent sends;
- read cursor isolation per member;
- 401/403/404/409/422/429/5xx handling;
- local message encryption and backup/restore;
- attachment ciphertext hash/size checks;
- no private object becomes accessible from a conversation without a grant.

### Release gate
- unit + integration + mobile smoke tests pass;
- migration upgrade tested on a copy of existing user database;
- physical Android install and two-device scenario pass;
- production persistent DB and private object storage configured;
- backups and restore tested;
- security review of token revocation, invite abuse, message authorization and attachment access;
- no release/deploy until explicitly approved.

## 14. Delivery roadmap

1. **Audit and stabilize Friends:** update PR #121 to the merged backend base; implement invite copy/share/reissue, remove redundant profile call, harden error/loading/logout behavior, add two-account integration tests.
2. **M1 direct messages:** local schema + repository + typed backend tables/routes + send/receive + idempotent outbox + history pagination.
3. **M2 message lifecycle:** read cursor, deletion/edit policy, retry/error UI, notification integration.
4. **M3 explicit sharing and encrypted attachments:** file upload pipeline and object grants.
5. **M4 groups and shared spaces:** roles, membership lifecycle, selected shared records.
6. **Architecture refactor:** extract App.js responsibilities incrementally while preserving behavior.
7. **UI Kit and visual redesign:** consolidate components, tokens, navigation, interaction states and themes after feature contracts stabilize.
8. **Production readiness:** persistent database, private object storage, server session revocation, device recovery, backups, observability and security review.

## 15. Explicit non-goals for this phase

- no automatic cloud backup or whole-database sync;
- no automatic access to all personal objects for friends/groups;
- no public profiles/search beyond the minimal MAVIKA ID lookup already designed;
- no contact-book upload;
- no email-based requirement for MAVIKA activation;
- no E2EE marketing claim before an audited protocol exists;
- no production deployment on ephemeral Render filesystem;
- no destructive rewrite of the current personal Local Core.
