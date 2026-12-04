"""Shared SQLAlchemy-compatible enum types used across app models."""

import enum


class MessageRole(str, enum.Enum):
    user = "user"
    assistant = "assistant"
    system = "system"
    tool = "tool"


class ApprovalStatus(str, enum.Enum):
    pending = "pending"
    approved = "approved"
    rejected = "rejected"
    expired = "expired"


class EventType(str, enum.Enum):
    node_start = "node_start"
    node_complete = "node_complete"
    fragment_decomposed = "fragment_decomposed"
    intent_classified = "intent_classified"
    cache_hit = "cache_hit"
    cache_miss = "cache_miss"
    sql_generated = "sql_generated"
    sql_executed = "sql_executed"
    sql_error = "sql_error"
    rag_query = "rag_query"
    rag_result = "rag_result"
    python_executed = "python_executed"
    web_search = "web_search"
    wave_start = "wave_start"
    wave_complete = "wave_complete"
    citation_verified = "citation_verified"
    answer_generated = "answer_generated"
    approval_requested = "approval_requested"
    approval_received = "approval_received"
    heartbeat = "heartbeat"
    error = "error"


class ToolCallStatus(str, enum.Enum):
    pending = "pending"
    running = "running"
    success = "success"
    error = "error"
    timeout = "timeout"
