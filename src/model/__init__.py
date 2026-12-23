"""App-level SQLAlchemy models.

Import order matters: models with FKs must be imported after the tables they reference,
but SQLAlchemy resolves string-based `relationship()` targets lazily so the order
below is primarily for readability.
"""

from src.model.approval import Approval
from src.model.enums import ApprovalStatus, EventType, MessageRole, ToolCallStatus
from src.model.events import Event
from src.model.message import Message
from src.model.sec_edgar import Num, Pre, Sub, Tag
from src.model.session import Session
from src.model.tool_call import ToolCall
from src.model.trace_span import TraceSpan
from src.model.user import User

__all__ = [
    # App tables
    "User",
    "Session",
    "Message",
    "Approval",
    "Event",
    "ToolCall",
    "TraceSpan",
    # SEC EDGAR tables (read-only)
    "Sub",
    "Tag",
    "Num",
    "Pre",
    # Enums
    "MessageRole",
    "ApprovalStatus",
    "EventType",
    "ToolCallStatus",
]
