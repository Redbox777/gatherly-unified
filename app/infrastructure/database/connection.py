from contextlib import contextmanager
from pathlib import Path
import sqlite3
from collections.abc import Iterator


MIGRATIONS: tuple[tuple[int, str], ...] = (
    (
        1,
        """
        CREATE TABLE events (
            id TEXT PRIMARY KEY,
            owner_id TEXT NOT NULL CHECK (length(trim(owner_id)) > 0),
            title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
            starts_at TEXT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX idx_events_owner_created ON events(owner_id, created_at);
        """,
    ),
    (
        2,
        """
        CREATE TABLE event_participants (
            id TEXT PRIMARY KEY,
            event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
            display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
            added_at TEXT NOT NULL,
            UNIQUE(event_id, display_name)
        );
        CREATE INDEX idx_event_participants_event ON event_participants(event_id, added_at);
        """,
    ),
    (
        3,
        """
        CREATE TABLE users (
            id TEXT PRIMARY KEY,
            created_at TEXT NOT NULL
        );

        CREATE TABLE auth_identities (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            provider TEXT NOT NULL CHECK (provider IN ('email', 'telegram')),
            provider_subject TEXT NOT NULL CHECK (length(trim(provider_subject)) > 0),
            password_hash TEXT NULL,
            verified_at TEXT NULL,
            created_at TEXT NOT NULL,
            UNIQUE(provider, provider_subject),
            CHECK (
                (provider = 'email' AND password_hash IS NOT NULL)
                OR (provider = 'telegram' AND password_hash IS NULL)
            )
        );
        CREATE INDEX idx_auth_identities_user ON auth_identities(user_id);

        CREATE TABLE auth_sessions (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            token_hash TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            revoked_at TEXT NULL,
            CHECK (expires_at > created_at)
        );
        CREATE INDEX idx_auth_sessions_user_expiry
            ON auth_sessions(user_id, expires_at);

        CREATE TABLE auth_email_tokens (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            token_hash TEXT NOT NULL UNIQUE,
            purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            consumed_at TEXT NULL,
            CHECK (expires_at > created_at)
        );
        CREATE INDEX idx_auth_email_tokens_user_purpose
            ON auth_email_tokens(user_id, purpose);
        """,
    ),
    (
        4,
        """
        CREATE TABLE auth_telegram_login_payloads (
            payload_hash TEXT PRIMARY KEY,
            consumed_at TEXT NOT NULL
        );
        CREATE INDEX idx_auth_telegram_login_payloads_consumed
            ON auth_telegram_login_payloads(consumed_at);
        """,
    ),
    (
        5,
        """
        ALTER TABLE event_participants
        ADD COLUMN linked_user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL;
        CREATE INDEX idx_event_participants_linked_user
            ON event_participants(linked_user_id);
        """,
    ),
    (
        6,
        """
        CREATE TABLE participant_invitations (
            id TEXT PRIMARY KEY,
            participant_id TEXT NOT NULL
                REFERENCES event_participants(id) ON DELETE CASCADE,
            target_email TEXT NOT NULL
                CHECK (length(trim(target_email)) > 0),
            token_hash TEXT NOT NULL UNIQUE
                CHECK (length(trim(token_hash)) > 0),
            created_by_owner_id TEXT NOT NULL
                CHECK (length(trim(created_by_owner_id)) > 0),
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            accepted_at TEXT NULL,
            revoked_at TEXT NULL,
            CHECK (expires_at > created_at),
            CHECK (accepted_at IS NULL OR revoked_at IS NULL)
        );
        CREATE INDEX idx_participant_invitations_participant
            ON participant_invitations(participant_id, created_at);
        CREATE INDEX idx_participant_invitations_target_email
            ON participant_invitations(target_email);
        """,
    ),
    (
        7,
        """
        CREATE TABLE smtp_rate_limit_events (
            id TEXT PRIMARY KEY,
            key_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX idx_smtp_rate_limit_events_key_created
            ON smtp_rate_limit_events(key_hash, created_at);
        CREATE INDEX idx_smtp_rate_limit_events_created
            ON smtp_rate_limit_events(created_at);
        """,
    ),
    (
        8,
        """
        ALTER TABLE auth_email_tokens
        ADD COLUMN activated_at TEXT NULL;
        UPDATE auth_email_tokens
        SET activated_at = created_at
        WHERE activated_at IS NULL;
        CREATE INDEX idx_auth_email_tokens_active_user_purpose
            ON auth_email_tokens(user_id, purpose, activated_at, consumed_at);
        """,
    ),
    (
        9,
        """
        CREATE TABLE auth_email_tokens_new (
            id TEXT PRIMARY KEY,
            identity_id TEXT NOT NULL
                REFERENCES auth_identities(id) ON DELETE CASCADE,
            token_hash TEXT NOT NULL UNIQUE,
            purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            consumed_at TEXT NULL,
            activated_at TEXT NULL,
            CHECK (expires_at > created_at)
        );

        INSERT INTO auth_email_tokens_new(
            id, identity_id, token_hash, purpose, created_at, expires_at,
            consumed_at, activated_at
        )
        SELECT
            token.id,
            CASE
                WHEN (
                    SELECT COUNT(*) FROM auth_identities AS identity
                    WHERE identity.user_id = token.user_id
                      AND identity.provider = 'email'
                ) = 1
                THEN (
                    SELECT identity.id FROM auth_identities AS identity
                    WHERE identity.user_id = token.user_id
                      AND identity.provider = 'email'
                    LIMIT 1
                )
                ELSE NULL
            END,
            token.token_hash,
            token.purpose,
            token.created_at,
            token.expires_at,
            token.consumed_at,
            token.activated_at
        FROM auth_email_tokens AS token;

        DROP TABLE auth_email_tokens;
        ALTER TABLE auth_email_tokens_new RENAME TO auth_email_tokens;

        CREATE INDEX idx_auth_email_tokens_identity_purpose
            ON auth_email_tokens(identity_id, purpose);
        CREATE INDEX idx_auth_email_tokens_active_identity_purpose
            ON auth_email_tokens(identity_id, purpose, activated_at, consumed_at);
        """,
    ),
    (
        10,
        """
        CREATE TABLE http_rate_limit_events (
            id TEXT PRIMARY KEY,
            key_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX idx_http_rate_limit_events_key_created
            ON http_rate_limit_events(key_hash, created_at);
        CREATE INDEX idx_http_rate_limit_events_created
            ON http_rate_limit_events(created_at);
        """,
    ),
    (
        11,
        """
        CREATE TABLE notifications (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            event_id TEXT NULL REFERENCES events(id) ON DELETE CASCADE,
            kind TEXT NOT NULL CHECK (
                kind IN ('event_updated', 'participant_added', 'event_reminder')
            ),
            title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
            body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 1000),
            dedupe_key TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL,
            read_at TEXT NULL,
            email_sent_at TEXT NULL,
            email_attempts INTEGER NOT NULL DEFAULT 0 CHECK (email_attempts >= 0),
            email_last_error TEXT NULL
        );
        CREATE INDEX idx_notifications_user_created
            ON notifications(user_id, created_at DESC);
        CREATE INDEX idx_notifications_email_pending
            ON notifications(email_sent_at, email_attempts, created_at);

        CREATE TABLE notification_preferences (
            user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            email_enabled INTEGER NOT NULL DEFAULT 1 CHECK (email_enabled IN (0, 1)),
            event_updates_enabled INTEGER NOT NULL DEFAULT 1
                CHECK (event_updates_enabled IN (0, 1)),
            participant_added_enabled INTEGER NOT NULL DEFAULT 1
                CHECK (participant_added_enabled IN (0, 1)),
            reminders_enabled INTEGER NOT NULL DEFAULT 1 CHECK (reminders_enabled IN (0, 1)),
            updated_at TEXT NOT NULL
        );

        CREATE TABLE event_reminder_preferences (
            event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
            owner_id TEXT NOT NULL CHECK (length(trim(owner_id)) > 0),
            offset_minutes INTEGER NOT NULL CHECK (offset_minutes IN (1440, 60, 15)),
            created_at TEXT NOT NULL,
            PRIMARY KEY(event_id, offset_minutes)
        );
        CREATE INDEX idx_event_reminders_owner
            ON event_reminder_preferences(owner_id, event_id);
        """,
    ),
    (
        12,
        """
        CREATE TABLE event_notes (
            id TEXT PRIMARY KEY,
            event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
            author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            content TEXT NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 5000),
            visibility TEXT NOT NULL CHECK (visibility IN ('private', 'shared')),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX idx_event_notes_event_created
            ON event_notes(event_id, created_at, id);
        CREATE INDEX idx_event_notes_author
            ON event_notes(author_id, event_id);
        """,
    ),
    (
        13,
        """
        CREATE TABLE event_tasks (
            id TEXT PRIMARY KEY,
            event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
            title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 160),
            description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
            due_at TEXT NULL,
            assignee_participant_id TEXT NULL
                REFERENCES event_participants(id) ON DELETE SET NULL,
            completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX idx_event_tasks_event_status_due
            ON event_tasks(event_id, completed, due_at, created_at);
        CREATE INDEX idx_event_tasks_assignee
            ON event_tasks(assignee_participant_id);
        """,
    ),
    (
        14,
        """
        CREATE TABLE event_venues (
            event_id TEXT PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
            venue_name TEXT NOT NULL CHECK (length(trim(venue_name)) BETWEEN 1 AND 160),
            address TEXT NOT NULL CHECK (length(trim(address)) BETWEEN 1 AND 500),
            latitude REAL NULL CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
            longitude REAL NULL CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
            CHECK ((latitude IS NULL) = (longitude IS NULL))
        );
        CREATE INDEX idx_event_venues_coordinates ON event_venues(latitude, longitude);
        """,
    ),
    (
        15,
        """
        CREATE TABLE event_expenses (
            id TEXT PRIMARY KEY,
            event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
            title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 160),
            description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
            amount_minor_units INTEGER NOT NULL CHECK (amount_minor_units > 0),
            currency TEXT NOT NULL CHECK (length(currency) = 3),
            paid_by_participant_id TEXT NULL
                REFERENCES event_participants(id) ON DELETE SET NULL,
            incurred_at TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX idx_event_expenses_event_incurred
            ON event_expenses(event_id, incurred_at DESC, created_at DESC);
        CREATE INDEX idx_event_expenses_payer
            ON event_expenses(paid_by_participant_id);
        """,
    ),
    (
        16,
        """
        CREATE TABLE event_expense_splits (
            expense_id TEXT PRIMARY KEY
                REFERENCES event_expenses(id) ON DELETE CASCADE,
            mode TEXT NOT NULL CHECK (mode IN ('equal', 'fixed', 'weighted'))
        );
        CREATE TABLE event_expense_allocations (
            id TEXT PRIMARY KEY,
            expense_id TEXT NOT NULL
                REFERENCES event_expenses(id) ON DELETE CASCADE,
            participant_id TEXT NULL
                REFERENCES event_participants(id) ON DELETE SET NULL,
            participant_name TEXT NOT NULL
                CHECK (length(trim(participant_name)) BETWEEN 1 AND 120),
            amount_minor_units INTEGER NOT NULL CHECK (amount_minor_units >= 0),
            weight INTEGER NULL CHECK (weight IS NULL OR weight > 0)
        );
        CREATE INDEX idx_event_expense_allocations_expense
            ON event_expense_allocations(expense_id, participant_name);
        CREATE INDEX idx_event_expense_allocations_participant
            ON event_expense_allocations(participant_id);
        """,
    ),
    (
        17,
        """
        ALTER TABLE event_expenses
        ADD COLUMN paid_by_participant_name TEXT NULL;
        UPDATE event_expenses
        SET paid_by_participant_name = (
            SELECT display_name FROM event_participants
            WHERE event_participants.id = event_expenses.paid_by_participant_id
        )
        WHERE paid_by_participant_id IS NOT NULL;

        CREATE TABLE event_settlements (
            id TEXT PRIMARY KEY,
            event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
            from_participant_id TEXT NULL
                REFERENCES event_participants(id) ON DELETE SET NULL,
            from_participant_name TEXT NOT NULL
                CHECK (length(trim(from_participant_name)) BETWEEN 1 AND 120),
            to_participant_id TEXT NULL
                REFERENCES event_participants(id) ON DELETE SET NULL,
            to_participant_name TEXT NOT NULL
                CHECK (length(trim(to_participant_name)) BETWEEN 1 AND 120),
            amount_minor_units INTEGER NOT NULL CHECK (amount_minor_units > 0),
            currency TEXT NOT NULL CHECK (length(currency) = 3),
            settled_at TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
            created_at TEXT NOT NULL,
            CHECK (
                from_participant_id IS NULL OR to_participant_id IS NULL
                OR from_participant_id != to_participant_id
            )
        );
        CREATE INDEX idx_event_settlements_event_currency_date
            ON event_settlements(event_id, currency, settled_at, id);
        CREATE INDEX idx_event_settlements_from_participant
            ON event_settlements(from_participant_id);
        CREATE INDEX idx_event_settlements_to_participant
            ON event_settlements(to_participant_id);

        CREATE TRIGGER snapshot_event_expense_payer_after_insert
        AFTER INSERT ON event_expenses
        WHEN NEW.paid_by_participant_id IS NOT NULL
        BEGIN
            UPDATE event_expenses
            SET paid_by_participant_name = (
                SELECT display_name FROM event_participants
                WHERE id = NEW.paid_by_participant_id
            )
            WHERE id = NEW.id;
        END;

        CREATE TRIGGER snapshot_event_expense_payer_after_update
        AFTER UPDATE OF paid_by_participant_id ON event_expenses
        WHEN NEW.paid_by_participant_id IS NOT NULL
        BEGIN
            UPDATE event_expenses
            SET paid_by_participant_name = (
                SELECT display_name FROM event_participants
                WHERE id = NEW.paid_by_participant_id
            )
            WHERE id = NEW.id;
        END;

        CREATE TRIGGER preserve_participant_finance_names_before_delete
        BEFORE DELETE ON event_participants
        BEGIN
            UPDATE event_expenses
            SET paid_by_participant_name = OLD.display_name
            WHERE paid_by_participant_id = OLD.id;
            UPDATE event_settlements
            SET from_participant_name = OLD.display_name
            WHERE from_participant_id = OLD.id;
            UPDATE event_settlements
            SET to_participant_name = OLD.display_name
            WHERE to_participant_id = OLD.id;
        END;
        """,
    ),
    (
        18,
        """
        CREATE TABLE bug_reports (
            id TEXT PRIMARY KEY,
            created_at TEXT NOT NULL,
            app_version TEXT NOT NULL CHECK (length(app_version) BETWEEN 1 AND 32),
            browser TEXT NOT NULL CHECK (
                browser IN ('Chrome', 'Firefox', 'Safari', 'Edge', 'Other')
            ),
            operating_system TEXT NOT NULL CHECK (
                operating_system IN ('Windows', 'macOS', 'Linux', 'Android', 'iOS', 'Other')
            ),
            module TEXT NOT NULL CHECK (module IN ('frontend', 'manual')),
            error_code TEXT NOT NULL CHECK (
                error_code IN ('window_error', 'unhandled_rejection', 'user_reported_issue')
            ),
            stack TEXT NOT NULL DEFAULT '' CHECK (length(stack) <= 1000)
        );
        CREATE INDEX idx_bug_reports_created_at ON bug_reports(created_at DESC);
        """,
    ),
    (
        19,
        """
        ALTER TABLE notification_preferences
        ADD COLUMN telegram_enabled INTEGER NOT NULL DEFAULT 0
            CHECK (telegram_enabled IN (0, 1));

        ALTER TABLE notifications
        ADD COLUMN telegram_sent_at TEXT NULL;
        ALTER TABLE notifications
        ADD COLUMN telegram_attempts INTEGER NOT NULL DEFAULT 0
            CHECK (telegram_attempts >= 0);
        ALTER TABLE notifications
        ADD COLUMN telegram_last_error TEXT NULL;

        CREATE INDEX idx_notifications_telegram_pending
            ON notifications(telegram_sent_at, telegram_attempts, created_at);
        """,
    ),
    (
        20,
        """
        ALTER TABLE notification_preferences
        ADD COLUMN telegram_consent_at TEXT NULL;
        ALTER TABLE notification_preferences
        ADD COLUMN telegram_consent_version TEXT NULL;
        """,
    ),
    (
        21,
        """
        ALTER TABLE notification_preferences
        ADD COLUMN push_enabled INTEGER NOT NULL DEFAULT 0
            CHECK (push_enabled IN (0, 1));
        ALTER TABLE notification_preferences
        ADD COLUMN push_consent_at TEXT NULL;
        ALTER TABLE notification_preferences
        ADD COLUMN push_consent_version TEXT NULL;

        CREATE TABLE push_subscriptions (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            endpoint_hash TEXT NOT NULL UNIQUE,
            subscription_ciphertext BLOB NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            revoked_at TEXT NULL
        );

        CREATE TABLE push_deliveries (
            id TEXT PRIMARY KEY,
            notification_id TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
            subscription_id TEXT NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
            attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
            sent_at TEXT NULL,
            last_error TEXT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(notification_id, subscription_id)
        );

        CREATE INDEX idx_push_subscriptions_user_active
            ON push_subscriptions(user_id, revoked_at);
        CREATE INDEX idx_push_deliveries_pending
            ON push_deliveries(sent_at, attempts, updated_at);
        """,
    ),
    (
        22,
        """
        CREATE TABLE notification_worker_leases (
            worker_name TEXT PRIMARY KEY CHECK (length(trim(worker_name)) > 0),
            owner_token TEXT NOT NULL CHECK (length(trim(owner_token)) > 0),
            lease_expires_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        """,
    ),
    (
        23,
        """
        ALTER TABLE notifications
        ADD COLUMN email_next_attempt_at TEXT NULL;
        ALTER TABLE notifications
        ADD COLUMN telegram_next_attempt_at TEXT NULL;
        ALTER TABLE push_deliveries
        ADD COLUMN next_attempt_at TEXT NULL;

        CREATE INDEX idx_notifications_email_retry
            ON notifications(email_sent_at, email_attempts, email_next_attempt_at);
        CREATE INDEX idx_notifications_telegram_retry
            ON notifications(telegram_sent_at, telegram_attempts, telegram_next_attempt_at);
        CREATE INDEX idx_push_deliveries_retry
            ON push_deliveries(sent_at, attempts, next_attempt_at);
        """,
    ),

    (
        24,
        """
        CREATE TABLE event_sync_state (
            event_id TEXT PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
            revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
            updated_at TEXT NOT NULL
        );

        INSERT INTO event_sync_state(event_id, revision, updated_at)
        SELECT id, 1, strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM events;

        CREATE TABLE offline_sync_idempotency (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            operation_id TEXT NOT NULL CHECK (length(trim(operation_id)) BETWEEN 1 AND 80),
            event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
            payload_hash TEXT NOT NULL CHECK (length(payload_hash) = 64),
            response_status INTEGER NOT NULL CHECK (response_status BETWEEN 100 AND 599),
            response_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            PRIMARY KEY(user_id, operation_id)
        );
        CREATE INDEX idx_offline_sync_idempotency_created
            ON offline_sync_idempotency(created_at);

        CREATE TRIGGER event_sync_state_after_event_insert
        AFTER INSERT ON events
        BEGIN
            INSERT INTO event_sync_state(event_id, revision, updated_at)
            VALUES (NEW.id, 1, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;

        CREATE TRIGGER event_sync_state_after_event_update
        AFTER UPDATE OF owner_id, title, starts_at ON events
        BEGIN
            INSERT INTO event_sync_state(event_id, revision, updated_at)
            VALUES (NEW.id, 2, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
            ON CONFLICT(event_id) DO UPDATE SET
                revision = event_sync_state.revision + 1,
                updated_at = excluded.updated_at;
        END;

        CREATE TRIGGER event_sync_state_after_participant_insert
        AFTER INSERT ON event_participants
        BEGIN
            UPDATE event_sync_state
            SET revision = revision + 1,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE event_id = NEW.event_id;
        END;
        CREATE TRIGGER event_sync_state_after_participant_update
        AFTER UPDATE OF display_name, linked_user_id ON event_participants
        BEGIN
            UPDATE event_sync_state
            SET revision = revision + 1,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE event_id = NEW.event_id;
        END;
        CREATE TRIGGER event_sync_state_after_participant_delete
        AFTER DELETE ON event_participants
        BEGIN
            UPDATE event_sync_state
            SET revision = revision + 1,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE event_id = OLD.event_id;
        END;

        CREATE TRIGGER event_sync_state_after_note_insert
        AFTER INSERT ON event_notes
        BEGIN
            UPDATE event_sync_state
            SET revision = revision + 1,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE event_id = NEW.event_id;
        END;
        CREATE TRIGGER event_sync_state_after_note_update
        AFTER UPDATE OF content, visibility ON event_notes
        BEGIN
            UPDATE event_sync_state
            SET revision = revision + 1,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE event_id = NEW.event_id;
        END;
        CREATE TRIGGER event_sync_state_after_note_delete
        AFTER DELETE ON event_notes
        BEGIN
            UPDATE event_sync_state
            SET revision = revision + 1,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE event_id = OLD.event_id;
        END;

        CREATE TRIGGER event_sync_state_after_task_insert
        AFTER INSERT ON event_tasks
        BEGIN
            UPDATE event_sync_state
            SET revision = revision + 1,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE event_id = NEW.event_id;
        END;
        CREATE TRIGGER event_sync_state_after_task_update
        AFTER UPDATE OF title, description, due_at, assignee_participant_id, completed
        ON event_tasks
        BEGIN
            UPDATE event_sync_state
            SET revision = revision + 1,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE event_id = NEW.event_id;
        END;
        CREATE TRIGGER event_sync_state_after_task_delete
        AFTER DELETE ON event_tasks
        BEGIN
            UPDATE event_sync_state
            SET revision = revision + 1,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE event_id = OLD.event_id;
        END;

        CREATE TRIGGER event_sync_state_after_venue_insert
        AFTER INSERT ON event_venues
        BEGIN
            UPDATE event_sync_state
            SET revision = revision + 1,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE event_id = NEW.event_id;
        END;
        CREATE TRIGGER event_sync_state_after_venue_update
        AFTER UPDATE OF venue_name, address, latitude, longitude ON event_venues
        BEGIN
            UPDATE event_sync_state
            SET revision = revision + 1,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE event_id = NEW.event_id;
        END;
        CREATE TRIGGER event_sync_state_after_venue_delete
        AFTER DELETE ON event_venues
        BEGIN
            UPDATE event_sync_state
            SET revision = revision + 1,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE event_id = OLD.event_id;
        END;
        """,
    ),

    (
        25,
        """
        CREATE TABLE mavika_profiles (
            user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            mavika_id TEXT NOT NULL UNIQUE
                CHECK (mavika_id GLOB 'MVK-[A-Z0-9][A-Z0-9][A-Z0-9][A-Z0-9][A-Z0-9][A-Z0-9]'),
            created_at TEXT NOT NULL
        );

        CREATE TABLE mavika_friend_requests (
            id TEXT PRIMARY KEY,
            sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined')),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            CHECK (sender_id <> recipient_id),
            UNIQUE(sender_id, recipient_id)
        );
        CREATE INDEX idx_mavika_friend_requests_recipient
            ON mavika_friend_requests(recipient_id, status, created_at);
        CREATE INDEX idx_mavika_friend_requests_sender
            ON mavika_friend_requests(sender_id, status, created_at);

        CREATE TABLE mavika_friendships (
            user_low_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            user_high_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at TEXT NOT NULL,
            PRIMARY KEY(user_low_id, user_high_id),
            CHECK (user_low_id < user_high_id)
        );
        CREATE INDEX idx_mavika_friendships_high
            ON mavika_friendships(user_high_id);
        """,
    ),
    (
        26,
        """
        CREATE TABLE mavika_accounts (
            user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            username TEXT NOT NULL,
            username_key TEXT NOT NULL UNIQUE,
            role TEXT NOT NULL CHECK (role IN ('founder', 'team', 'member')),
            invited_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
            level INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1),
            experience INTEGER NOT NULL DEFAULT 0 CHECK (experience >= 0),
            created_at TEXT NOT NULL
        );
        CREATE INDEX idx_mavika_accounts_invited_by
            ON mavika_accounts(invited_by);

        CREATE TABLE mavika_invite_codes (
            id TEXT PRIMARY KEY,
            code_hash TEXT NOT NULL UNIQUE,
            created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at TEXT NOT NULL,
            expires_at TEXT NULL,
            redeemed_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
            redeemed_at TEXT NULL,
            CHECK ((redeemed_by IS NULL) = (redeemed_at IS NULL)),
            CHECK (expires_at IS NULL OR expires_at > created_at)
        );
        CREATE INDEX idx_mavika_invite_codes_creator
            ON mavika_invite_codes(created_by, created_at);
        """,
    ),

    (
        27,
        """
        CREATE TABLE mavika_conversations (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL CHECK (kind IN ('direct', 'group')),
            pair_low_user_id TEXT NULL REFERENCES users(id) ON DELETE CASCADE,
            pair_high_user_id TEXT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            last_message_sequence INTEGER NOT NULL DEFAULT 0
                CHECK (last_message_sequence >= 0),
            CHECK (
                (kind = 'direct' AND pair_low_user_id IS NOT NULL
                 AND pair_high_user_id IS NOT NULL
                 AND pair_low_user_id < pair_high_user_id)
                OR
                (kind = 'group' AND pair_low_user_id IS NULL
                 AND pair_high_user_id IS NULL)
            )
        );
        CREATE UNIQUE INDEX idx_mavika_direct_pair
            ON mavika_conversations(pair_low_user_id, pair_high_user_id)
            WHERE kind = 'direct';

        CREATE TABLE mavika_conversation_members (
            conversation_id TEXT NOT NULL
                REFERENCES mavika_conversations(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            joined_at TEXT NOT NULL,
            left_at TEXT NULL,
            last_read_sequence INTEGER NOT NULL DEFAULT 0
                CHECK (last_read_sequence >= 0),
            PRIMARY KEY(conversation_id, user_id)
        );
        CREATE INDEX idx_mavika_conversation_members_user
            ON mavika_conversation_members(user_id, left_at, conversation_id);

        CREATE TABLE mavika_messages (
            id TEXT PRIMARY KEY,
            conversation_id TEXT NOT NULL
                REFERENCES mavika_conversations(id) ON DELETE CASCADE,
            sequence INTEGER NOT NULL CHECK (sequence >= 1),
            sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            client_operation_id TEXT NOT NULL
                CHECK (length(trim(client_operation_id)) BETWEEN 1 AND 80),
            body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 4000),
            created_at TEXT NOT NULL,
            UNIQUE(conversation_id, sequence),
            UNIQUE(sender_id, client_operation_id)
        );
        CREATE INDEX idx_mavika_messages_conversation_sequence
            ON mavika_messages(conversation_id, sequence DESC);
        CREATE INDEX idx_mavika_messages_sender_created
            ON mavika_messages(sender_id, created_at DESC);
        """,
    ),
    (
        28,
        """
        ALTER TABLE mavika_accounts ADD COLUMN password_hash TEXT NULL;
        ALTER TABLE mavika_accounts ADD COLUMN recovery_key_hash TEXT NULL;
        """,
    ),
)

 
def connect(database_path: str | Path) -> sqlite3.Connection:
    """Open an independent SQLite connection for one unit of application work.

    HTTP requests each receive their own connection. check_same_thread=False
    is retained because FastAPI may create a synchronous dependency in one
    worker thread and execute its endpoint in another; the connection is never
    shared between different requests.
    """
    path = str(database_path)
    if path != ":memory:":
        Path(path).parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path, timeout=5.0, check_same_thread=False)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 5000")
    return connection


def _execute_migration(connection: sqlite3.Connection, script: str) -> None:
    """Execute a migration script without implicitly committing its transaction."""
    pending: list[str] = []
    for line in script.splitlines():
        pending.append(line)
        statement = "\n".join(pending)
        if sqlite3.complete_statement(statement):
            if statement.strip():
                connection.execute(statement)
            pending.clear()
    if any(line.strip() for line in pending):
        raise sqlite3.OperationalError("Incomplete SQL migration statement")


def migrate(connection: sqlite3.Connection) -> None:
    """Apply each migration while holding SQLite's cross-connection write lock."""
    with transaction(connection):
        connection.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations "
            "(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)"
        )

    for version, sql in MIGRATIONS:
        # BEGIN IMMEDIATE serializes migration runners. Re-check the version
        # only after obtaining the lock so a second process sees the first
        # process's committed migration instead of applying it twice.
        with transaction(connection):
            applied = connection.execute(
                "SELECT 1 FROM schema_migrations WHERE version = ?", (version,)
            ).fetchone()
            if applied:
                continue
            _execute_migration(connection, sql)
            connection.execute(
                "INSERT INTO schema_migrations(version, applied_at) "
                "VALUES (?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
                (version,),
            )


@contextmanager
def transaction(connection: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """Run a group of database operations atomically.

    Each request owns its connection, so transaction state cannot be changed
    by another request. Nested transactions remain deliberately unsupported.
    """
    if connection.in_transaction:
        raise RuntimeError("Cannot start a transaction while another is active")
    try:
        connection.execute("BEGIN IMMEDIATE")
        yield connection
        connection.commit()
    except BaseException:
        connection.rollback()
        raise
