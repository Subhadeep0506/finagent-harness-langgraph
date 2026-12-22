"""FastAPI router for User CRUD endpoints."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session as DBSession

from src.api.schemas.user import UserCreate, UserOut, UserSettingsPatch, UserUpdate
from src import crud
from src.db.session import get_db
from src.lib.security import hash_password

router = APIRouter(prefix="/users", tags=["Users"])


def _get_user_or_404(db: DBSession, user_id: uuid.UUID):
    user = crud.get_user(db, user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return user


@router.post("/", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def create_user(body: UserCreate, db: DBSession = Depends(get_db)):
    existing = crud.get_user_by_email(db, body.email)
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email already registered",
        )
    user = crud.create_user(
        db,
        email=body.email,
        name=body.name,
        hashed_password=hash_password(body.password),
        settings=body.settings,
    )
    return user


@router.get("/", response_model=list[UserOut])
def list_users(skip: int = 0, limit: int = 50, db: DBSession = Depends(get_db)):
    return crud.list_users(db, skip=skip, limit=limit)


@router.get("/default", response_model=UserOut)
def get_default_user(db: DBSession = Depends(get_db)):
    default_email = "analyst@provenance.local"
    user = crud.get_user_by_email(db, default_email)
    if user is None:
        user = crud.create_user(
            db,
            email=default_email,
            name="Analyst",
            hashed_password=hash_password(uuid.uuid4().hex),
            settings={},
        )
    return user


@router.get("/{user_id}", response_model=UserOut)
def get_user(user_id: uuid.UUID, db: DBSession = Depends(get_db)):
    return _get_user_or_404(db, user_id)


@router.put("/{user_id}", response_model=UserOut)
def update_user(user_id: uuid.UUID, body: UserUpdate, db: DBSession = Depends(get_db)):
    user = _get_user_or_404(db, user_id)
    kwargs = body.model_dump(exclude_none=True)
    if "password" in kwargs:
        kwargs["hashed_password"] = hash_password(kwargs.pop("password"))
    return crud.update_user(db, user, **kwargs)


@router.patch("/{user_id}/settings", response_model=UserOut)
def patch_settings(user_id: uuid.UUID, body: UserSettingsPatch, db: DBSession = Depends(get_db)):
    user = _get_user_or_404(db, user_id)
    return crud.patch_user_settings(db, user, body.patch)


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(user_id: uuid.UUID, db: DBSession = Depends(get_db)):
    user = _get_user_or_404(db, user_id)
    crud.delete_user(db, user)
