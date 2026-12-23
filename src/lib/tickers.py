from functools import lru_cache
import json
from pathlib import Path
from typing import Any

DEFAULT_TICKERS_PATH = Path(__file__).resolve().parent.parent / "ontology" / "company_tickers.json"
STORAGE_TICKERS_PATH = Path(".storage") / "company_tickers.json"


def _resolve_tickers_path(path: Path | None = None) -> Path:
    if path is not None:
        return path
    if STORAGE_TICKERS_PATH.exists():
        return STORAGE_TICKERS_PATH
    return DEFAULT_TICKERS_PATH


@lru_cache(maxsize=1)
def _load_ticker_maps() -> tuple[dict[str, dict[str, str]], dict[str, str]]:
    path = _resolve_tickers_path()
    if not path.exists():
        return {}, {}
    raw: Any = json.loads(path.read_text(encoding="utf-8"))
    by_ticker: dict[str, dict[str, str]] = {}
    cik_to_ticker: dict[str, str] = {}

    if isinstance(raw, dict):
        items = raw.items()
        for key, val in items:
            if not isinstance(val, dict):
                continue
            ticker = str(val.get("ticker") or key).strip().upper()
            raw_cik = val.get("cik") if "cik" in val else val.get("cik_str")
            if not ticker or raw_cik is None:
                continue
            cik = str(raw_cik).strip().zfill(10)
            title = str(val.get("title") or "").strip()
            by_ticker[ticker] = {"ticker": ticker, "cik": cik, "title": title}
            cik_to_ticker.setdefault(cik, ticker)

    return by_ticker, cik_to_ticker


def clear_ticker_cache() -> None:
    _load_ticker_maps.cache_clear()


def search_tickers(query: str, limit: int = 25) -> list[dict[str, str]]:
    term = query.strip().lstrip("$@").upper()
    if not term:
        return []
    by_ticker, _ = _load_ticker_maps()
    exact: list[dict[str, str]] = []
    prefix: list[dict[str, str]] = []
    for ticker, entry in by_ticker.items():
        if ticker == term:
            exact.append(entry)
        elif ticker.startswith(term):
            prefix.append(entry)
    return (exact + sorted(prefix, key=lambda e: e["ticker"]))[:limit]


def ciks_for_ticker_query(query: str, limit: int = 25) -> list[int]:
    matches = search_tickers(query, limit=limit)
    out: list[int] = []
    seen: set[int] = set()
    for entry in matches:
        try:
            cik_int = int(entry["cik"])
        except ValueError:
            continue
        if cik_int not in seen:
            seen.add(cik_int)
            out.append(cik_int)
    return out


def ticker_for_cik(cik: str | int | None) -> str | None:
    if cik is None:
        return None
    normalized = str(cik).strip().zfill(10)
    _, cik_to_ticker = _load_ticker_maps()
    return cik_to_ticker.get(normalized)
