# Event planning tasks

Tasks belong to one event and are managed by that event's owner. A currently linked event participant can view the task list but cannot change it.

- A task has a required title, optional description, optional due date, and optional participant assignee.
- The event owner can list, create, edit, complete, reopen, and delete tasks. A linked participant can list tasks only.
- An assignee must be a participant record belonging to the same event.
- Assignment is only a planning label. It does not link a guest to an account or grant event-owner permissions.
- Removing an assigned participant clears the task assignment through the foreign-key `ON DELETE SET NULL` rule.
- Deleting an event deletes its tasks.
- Due dates sent to the API must include a timezone.

The API checks current event membership for task reads and the authenticated event owner for every task mutation. Removing the linked participant revokes task reads. Client-side controls are not an authorization boundary.
