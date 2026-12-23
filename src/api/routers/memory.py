from datetime import datetime, timezone
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Query, Request, status
from langgraph.store.base import BaseStore

from src.api.schemas.memory import (
    ContextFileCreate,
    ContextFileResponse,
    ContextFileUpdate,
    MemoryNoteCreate,
    MemoryNoteResponse,
    MemoryNotesSyncRequest,
    MemoryNoteUpdate,
)
from src.lib.storage.memory import (
    MemoryNamespace,
    adelete_memory,
    aget_memory,
    aput_memory,
    asearch_memories,
)

router = APIRouter(prefix="/memory", tags=["Memory"])


def _get_store(request: Request) -> BaseStore:
    mgr = getattr(request.app.state, "memory_store_manager", None)
    if mgr is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Memory store is not initialized.",
        )
    return mgr.store


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@router.get("/notes", response_model=list[MemoryNoteResponse])
async def list_notes(
    request: Request,
    user_id: str = Query(default="default"),
):
    store = _get_store(request)
    items = await asearch_memories(store, user_id, MemoryNamespace.MEMORIES, limit=200)
    notes: list[MemoryNoteResponse] = []
    for item in items:
        val = item.value if isinstance(item.value, dict) else {}
        text = str(val.get("text") or val.get("query") or "").strip()
        if not text:
            continue
        notes.append(
            MemoryNoteResponse(
                id=item.key,
                text=text,
                updated_at=str(val.get("updated_at") or ""),
            )
        )
    return notes


@router.post("/notes", response_model=MemoryNoteResponse, status_code=status.HTTP_201_CREATED)
async def create_note(payload: MemoryNoteCreate, request: Request):
    store = _get_store(request)
    note_id = payload.id or f"note-{uuid4().hex[:10]}"
    now = _now_iso()
    value = {"text": payload.text.strip(), "updated_at": now}
    await aput_memory(store, payload.user_id, note_id, value, MemoryNamespace.MEMORIES)
    return MemoryNoteResponse(id=note_id, text=value["text"], updated_at=now)


@router.put("/notes/sync", response_model=list[MemoryNoteResponse])
async def sync_notes(payload: MemoryNotesSyncRequest, request: Request):
    store = _get_store(request)
    existing = await asearch_memories(store, payload.user_id, MemoryNamespace.MEMORIES, limit=200)
    existing_ids = {item.key for item in existing}
    incoming_ids = {n.id for n in payload.notes}

    for stale_id in existing_ids - incoming_ids:
        await adelete_memory(store, payload.user_id, stale_id, MemoryNamespace.MEMORIES)

    now = _now_iso()
    saved: list[MemoryNoteResponse] = []
    for note in payload.notes:
        text = note.text.strip()
        if not text:
            continue
        updated_at = note.updated_at or now
        await aput_memory(
            store,
            payload.user_id,
            note.id,
            {"text": text, "updated_at": updated_at},
            MemoryNamespace.MEMORIES,
        )
        saved.append(MemoryNoteResponse(id=note.id, text=text, updated_at=updated_at))
    return saved


@router.patch("/notes/{note_id}", response_model=MemoryNoteResponse)
async def update_note(note_id: str, payload: MemoryNoteUpdate, request: Request):
    store = _get_store(request)
    existing = await aget_memory(store, payload.user_id, note_id, MemoryNamespace.MEMORIES)
    if existing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found.")
    now = _now_iso()
    value = {"text": payload.text.strip(), "updated_at": now}
    await aput_memory(store, payload.user_id, note_id, value, MemoryNamespace.MEMORIES)
    return MemoryNoteResponse(id=note_id, text=value["text"], updated_at=now)


@router.delete("/notes/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_note(
    note_id: str,
    request: Request,
    user_id: str = Query(default="default"),
):
    store = _get_store(request)
    await adelete_memory(store, user_id, note_id, MemoryNamespace.MEMORIES)


@router.get("/context-files", response_model=list[ContextFileResponse])
async def list_context_files(
    request: Request,
    user_id: str = Query(default="default"),
):
    store = _get_store(request)
    items = await asearch_memories(store, user_id, MemoryNamespace.CONTEXT, limit=200)
    files: list[ContextFileResponse] = []
    for item in items:
        val = item.value if isinstance(item.value, dict) else {}
        name = str(val.get("name") or "").strip()
        if not name:
            continue
        files.append(
            ContextFileResponse(
                id=item.key,
                name=name,
                size=int(val.get("size") or 0),
                type=str(val.get("type") or "application/octet-stream"),
                updated_at=str(val.get("updated_at") or ""),
            )
        )
    return files


@router.post("/context-files", response_model=ContextFileResponse, status_code=status.HTTP_201_CREATED)
async def create_context_file(payload: ContextFileCreate, request: Request):
    store = _get_store(request)
    file_id = payload.id or f"cf-{uuid4().hex[:10]}"
    now = _now_iso()
    value = {
        "name": payload.name.strip(),
        "size": payload.size,
        "type": payload.type,
        "updated_at": now,
    }
    await aput_memory(store, payload.user_id, file_id, value, MemoryNamespace.CONTEXT)
    return ContextFileResponse(id=file_id, **value)


@router.put("/context-files/{file_id}", response_model=ContextFileResponse)
async def upsert_context_file(file_id: str, payload: ContextFileUpdate, request: Request):
    store = _get_store(request)
    now = _now_iso()
    value = {
        "name": payload.name.strip(),
        "size": payload.size,
        "type": payload.type,
        "updated_at": now,
    }
    await aput_memory(store, payload.user_id, file_id, value, MemoryNamespace.CONTEXT)
    return ContextFileResponse(id=file_id, **value)


@router.delete("/context-files/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_context_file(
    file_id: str,
    request: Request,
    user_id: str = Query(default="default"),
):
    store = _get_store(request)
    await adelete_memory(store, user_id, file_id, MemoryNamespace.CONTEXT)
