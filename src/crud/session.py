"""CRUD operations for the Session (conversation thread) model."""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session as DBSession

from src.model.session import Session as ConversationSession


def get_session(db: DBSession, session_id: uuid.UUID) -> ConversationSession | None:
    return db.get(ConversationSession, session_id)


def list_sessions_for_user(
    db: DBSession,
    user_id: uuid.UUID,
    skip: int = 0,
    limit: int = 50,
) -> list[ConversationSession]:
    stmt = (
        select(ConversationSession)
        .where(ConversationSession.user_id == user_id)
        .order_by(ConversationSession.updated_at.desc())
        .offset(skip)
        .limit(limit)
    )
    return list(db.scalars(stmt).all())


def create_session(
    db: DBSession,
    *,
    user_id: uuid.UUID,
    title: str | None = None,
    pinned_entities: list | None = None,
    session_meta: dict | None = None,
) -> ConversationSession:
    session = ConversationSession(
        user_id=user_id,
        title=title,
        pinned_entities=pinned_entities or [],
        session_meta=session_meta or {},
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return session


def update_session(
    db: DBSession,
    session: ConversationSession,
    *,
    title: str | None = None,
    pinned_entities: list | None = None,
    session_meta: dict | None = None,
) -> ConversationSession:
    if title is not None:
        session.title = title
    if pinned_entities is not None:
        session.pinned_entities = pinned_entities
    if session_meta is not None:
        current = dict(session.session_meta or {})
        current.update(session_meta)
        session.session_meta = current
    db.commit()
    db.refresh(session)
    return session


def pin_entity(
    db: DBSession,
    session: ConversationSession,
    entity: dict,
) -> ConversationSession:
    """Append a resolved entity to `pinned_entities` (deduplicated by cik)."""
    entities: list[dict] = list(session.pinned_entities or [])
    cik = entity.get("cik")
    # Replace existing entry with same cik, or append
    entities = [e for e in entities if e.get("cik") != cik]
    entities.append(entity)
    session.pinned_entities = entities
    db.commit()
    db.refresh(session)
    return session


def unpin_entity(
    db: DBSession,
    session: ConversationSession,
    cik: int,
) -> ConversationSession:
    entities: list[dict] = [e for e in (session.pinned_entities or []) if e.get("cik") != cik]
    session.pinned_entities = entities
    db.commit()
    db.refresh(session)
    return session


def delete_session(db: DBSession, session: ConversationSession) -> None:
    db.delete(session)
    db.commit()
