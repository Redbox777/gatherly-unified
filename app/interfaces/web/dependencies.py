"""Request-scoped service composition for the HTTP adapter."""

import os
import sqlite3
from collections.abc import Callable

from app.application.auth_identities_service import AuthIdentitiesService
from app.application.auth_sessions_service import AuthSessionsService
from app.application.authentication_service import AuthenticationService
from app.application.email_verification_service import EmailVerificationService
from app.application.events import EventsService
from app.application.event_tasks_service import EventTasksService
from app.application.notes_service import NotesService
from app.application.personal_notes_service import PersonalNotesService
from app.application.personal_tasks_service import PersonalTasksService
from app.application.participants import ParticipantsService
from app.application.participant_invitations import ParticipantInvitationsService
from app.application.password_reset_request_service import PasswordResetRequestService
from app.application.password_reset_service import PasswordResetService
from app.infrastructure.database.auth_email_tokens_repository import AuthEmailTokensRepository
from app.infrastructure.database.auth_identities_repository import AuthIdentitiesRepository
from app.infrastructure.database.auth_sessions_repository import AuthSessionsRepository
from app.infrastructure.database.account_linking_repository import AccountLinkingRepository
from app.infrastructure.database.events_repository import EventsRepository
from app.infrastructure.database.event_tasks_repository import EventTasksRepository
from app.infrastructure.database.event_expenses_repository import EventExpensesRepository
from app.infrastructure.database.event_expense_splits_repository import EventExpenseSplitsRepository
from app.infrastructure.database.event_finance_repository import EventFinanceRepository
from app.infrastructure.database.event_venues_repository import EventVenuesRepository
from app.infrastructure.database.notes_repository import NotesRepository
from app.infrastructure.database.personal_notes_repository import PersonalNotesRepository
from app.infrastructure.database.personal_tasks_repository import PersonalTasksRepository
from app.infrastructure.database.offline_sync_repository import OfflineSyncRepository
from app.infrastructure.database.notifications_repository import NotificationsRepository
from app.infrastructure.database.participant_invitations_repository import (
    ParticipantInvitationsRepository,
)
from app.infrastructure.database.participants_repository import ParticipantsRepository
from app.infrastructure.database.privacy_repository import PrivacyRepository
from app.infrastructure.database.erasure_ledger import AccountErasureLedger
from app.infrastructure.database.push_subscriptions_repository import (
    PushSubscriptionsRepository,
)
from app.infrastructure.database.smtp_rate_limits_repository import SmtpRateLimitsRepository
from app.infrastructure.email.smtp_email_sender import SmtpEmailSender
from app.interfaces.web.runtime_config import SmtpRateLimitSettings


def _email_sender() -> SmtpEmailSender:
    """Build the SMTP adapter from environment configuration."""
    return SmtpEmailSender(
        host=os.environ.get("SMTP_HOST", "localhost"),
        port=int(os.environ.get("SMTP_PORT", "587")),
        username=os.environ.get("SMTP_USERNAME", ""),
        password=os.environ.get("SMTP_PASSWORD", ""),
        sender=os.environ.get("SMTP_SENDER", "no-reply@gatherly.local"),
        use_starttls=os.environ.get("SMTP_STARTTLS", "true").casefold() == "true",
        timeout=float(os.environ.get("SMTP_TIMEOUT", "10")),
    )


class Dependencies:
    """Construct request-scoped services around a database connection and mail adapter."""

    def __init__(
        self,
        connection: sqlite3.Connection,
        smtp_rate_limit_settings: SmtpRateLimitSettings,
        email_sender_factory: Callable[[], SmtpEmailSender] | None = None,
        erasure_ledger: AccountErasureLedger | None = None,
    ) -> None:
        self.connection = connection
        self.smtp_rate_limits = SmtpRateLimitsRepository(
            connection,
            recipient_limit=smtp_rate_limit_settings.recipient_limit,
            recipient_window_seconds=smtp_rate_limit_settings.recipient_window_seconds,
            requester_limit=smtp_rate_limit_settings.requester_limit,
            requester_window_seconds=smtp_rate_limit_settings.requester_window_seconds,
        )
        identity_repository = AuthIdentitiesRepository(connection)
        token_repository = AuthEmailTokensRepository(connection)
        session_repository = AuthSessionsRepository(connection)
        self.identities = AuthIdentitiesService(identity_repository)
        self.verification = EmailVerificationService(token_repository)
        self.resets = PasswordResetService(token_repository)
        self.sessions = AuthSessionsService(session_repository)
        self.authentication = AuthenticationService(self.identities, self.sessions)
        self.events = EventsService(EventsRepository(connection))
        participant_repository = ParticipantsRepository(connection)
        self.participants = ParticipantsService(self.events, participant_repository)
        self.participant_invitations_repository = ParticipantInvitationsRepository(
            connection
        )
        self.participant_invitations = ParticipantInvitationsService(
            events=self.events,
            participants=participant_repository,
            invitations=self.participant_invitations_repository,
        )
        self.email_sender = (email_sender_factory or _email_sender)()
        self.notifications = NotificationsRepository(connection)
        self.notes_repository = NotesRepository(connection)
        self.notes = NotesService(self.notes_repository)
        self.personal_notes_repository = PersonalNotesRepository(connection)
        self.personal_notes = PersonalNotesService(self.personal_notes_repository)
        self.personal_tasks_repository = PersonalTasksRepository(connection)
        self.personal_tasks = PersonalTasksService(self.personal_tasks_repository)
        self.offline_sync = OfflineSyncRepository(connection)
        self.event_tasks_repository = EventTasksRepository(connection)
        self.event_tasks = EventTasksService(self.event_tasks_repository)
        self.event_venues = EventVenuesRepository(connection)
        self.event_expenses = EventExpensesRepository(connection)
        self.event_expense_splits = EventExpenseSplitsRepository(connection)
        self.event_finance = EventFinanceRepository(connection)
        self.privacy = PrivacyRepository(connection)
        self.erasure_ledger = erasure_ledger
        self.account_linking = AccountLinkingRepository(connection)
        self.push_subscriptions = PushSubscriptionsRepository(connection)
        self.reset_requests = PasswordResetRequestService(
            identities=self.identities,
            resets=self.resets,
            email_sender=self.email_sender,
            reset_url=os.environ.get(
                "PASSWORD_RESET_URL", "http://localhost:8000/reset-password"
            ),
        )
