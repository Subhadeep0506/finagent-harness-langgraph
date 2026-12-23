import asyncio
from collections.abc import Mapping
from datetime import date
import time
from typing import Any

from sqlalchemy import text

from src.db.session import SessionLocal

_DB_LATEST_CACHE: dict[str, Any] = {"value": None, "fetched_at": 0.0}
_DB_LATEST_TTL_SEC = 600.0


def _fetch_latest_filing_date_sync() -> str | None:
    try:
        with SessionLocal() as db:
            val = db.execute(text("SELECT MAX(filed) FROM sub")).scalar()
        if not val:
            return None
        s = str(val).strip()
        if len(s) == 8 and s.isdigit():
            return f"{s[:4]}-{s[4:6]}-{s[6:8]}"
        return s
    except Exception:
        return None


async def get_latest_db_filing_date() -> str | None:
    now = time.monotonic()
    if _DB_LATEST_CACHE["fetched_at"] and (now - _DB_LATEST_CACHE["fetched_at"]) < _DB_LATEST_TTL_SEC:
        return _DB_LATEST_CACHE["value"]
    val = await asyncio.to_thread(_fetch_latest_filing_date_sync)
    _DB_LATEST_CACHE["value"] = val
    _DB_LATEST_CACHE["fetched_at"] = now
    return val


def build_temporal_context(
    state: Mapping[str, Any] | None = None,
    *,
    latest_db_filing_date: str | None = None,
) -> dict[str, Any]:
    today = date.today()
    current_date = str((state or {}).get("current_date") or today.isoformat())
    raw_year = (state or {}).get("current_year")
    current_year = int(raw_year) if raw_year is not None else int(current_date[:4])
    latest = (
        latest_db_filing_date
        if latest_db_filing_date is not None
        else (state or {}).get("latest_db_filing_date")
    )
    return {
        "current_date": current_date,
        "current_year": current_year,
        "latest_db_filing_date": latest,
    }


def format_temporal_header(
    state: Mapping[str, Any] | None = None,
    *,
    latest_db_filing_date: str | None = None,
) -> str:
    ctx = build_temporal_context(state, latest_db_filing_date=latest_db_filing_date)
    lines = [
        f"Current date: {ctx['current_date']} (year: {ctx['current_year']})",
    ]
    if ctx["latest_db_filing_date"]:
        lines.append(f"Latest SEC filing date in DB: {ctx['latest_db_filing_date']}")
    return "\n".join(lines)
