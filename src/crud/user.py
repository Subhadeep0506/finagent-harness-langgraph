"""CRUD operations for the User model."""

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session as DBSession
from src.model.user import User


def get_user(db: DBSession, user_id: uuid.UUID) -> User | None:
    return db.get(User, user_id)


def get_user_by_email(db: DBSession, email: str) -> User | None:
    stmt = select(User).where(User.email == email)
    return db.scalars(stmt).first()


def list_users(db: DBSession, skip: int = 0, limit: int = 50) -> list[User]:
    stmt = select(User).offset(skip).limit(limit)
    return list(db.scalars(stmt).all())


def create_user(
    db: DBSession,
    *,
    email: str,
    name: str,
    hashed_password: str,
    settings: dict | None = None,
) -> User:
    user = User(
        email=email,
        name=name,
        hashed_password=hashed_password,
        settings=settings or {},
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def update_user(
    db: DBSession,
    user: User,
    *,
    name: str | None = None,
    hashed_password: str | None = None,
    settings: dict | None = None,
) -> User:
    if name is not None:
        user.name = name
    if hashed_password is not None:
        user.hashed_password = hashed_password
    if settings is not None:
        # Merge rather than replace so callers can patch individual keys
        current: dict = user.settings or {}
        current.update(settings)
        user.settings = current
    db.commit()
    db.refresh(user)
    return user


def patch_user_settings(db: DBSession, user: User, patch: dict[str, Any]) -> User:
    """Merge `patch` into `user.settings` without touching other fields."""
    current: dict = dict(user.settings or {})
    current.update(patch)
    user.settings = current
    db.commit()
    db.refresh(user)
    return user


def delete_user(db: DBSession, user: User) -> None:
    db.delete(user)
    db.commit()
