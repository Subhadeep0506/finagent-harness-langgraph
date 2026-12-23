"""Public re-exports for src.crud — import from here in routers/controllers."""

from src.crud.approval import (
    create_approval,
    delete_approval,
    expire_stale_approvals,
    get_approval,
    get_pending_approval,
    list_approvals_for_session,
    resolve_approval,
)
from src.crud.event import (
    bulk_create_events,
    create_event,
    delete_events_for_session,
    get_event,
    list_events_for_message,
    list_events_for_session,
    next_seq_for_session,
)
from src.crud.message import (
    create_message,
    delete_message,
    delete_messages_for_session,
    get_message,
    list_messages_for_session,
    update_message,
)
from src.crud.session import (
    create_session,
    delete_session,
    get_session,
    list_sessions_for_user,
    pin_entity,
    unpin_entity,
    update_session,
)
from src.crud.tool_call import (
    complete_tool_call,
    create_tool_call,
    delete_tool_call,
    fail_tool_call,
    get_tool_call,
    list_tool_calls_by_fragment,
    list_tool_calls_for_message,
    mark_tool_call_running,
    timeout_tool_call,
)
from src.crud.trace_span import (
    bulk_create_trace_spans,
    link_orphaned_spans_to_message,
    list_session_trace_summaries,
    list_spans_for_message,
    list_spans_for_session,
)
from src.crud.user import (
    create_user,
    delete_user,
    get_user,
    get_user_by_email,
    list_users,
    patch_user_settings,
    update_user,
)

__all__ = [
    # User
    "get_user", "get_user_by_email", "list_users",
    "create_user", "update_user", "patch_user_settings", "delete_user",
    # Session
    "get_session", "list_sessions_for_user",
    "create_session", "update_session", "pin_entity", "unpin_entity", "delete_session",
    # Message
    "get_message", "list_messages_for_session",
    "create_message", "update_message", "delete_message", "delete_messages_for_session",
    # Approval
    "get_approval", "list_approvals_for_session", "get_pending_approval",
    "create_approval", "resolve_approval", "expire_stale_approvals", "delete_approval",
    # Event
    "get_event", "list_events_for_session", "list_events_for_message", "next_seq_for_session",
    "create_event", "bulk_create_events", "delete_events_for_session",
    # ToolCall
    "get_tool_call", "list_tool_calls_for_message", "list_tool_calls_by_fragment",
    "create_tool_call", "mark_tool_call_running", "complete_tool_call",
    "fail_tool_call", "timeout_tool_call", "delete_tool_call",
    # TraceSpan
    "bulk_create_trace_spans", "list_spans_for_message", "list_spans_for_session",
    "list_session_trace_summaries", "link_orphaned_spans_to_message",
]
