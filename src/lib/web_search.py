import logging
import os
from typing import Any

from ateve import AsyncAteve, AteveError, ContentOptions, TextOptions
from pydantic import BaseModel, Field

from src.config.settings import settings

logger = logging.getLogger(__name__)


class WebSearchItem(BaseModel):
    title: str = ""
    url: str = ""
    snippet: str = ""
    highlights: list[str] = Field(default_factory=list)
    text: str | None = None
    published_at: str | None = None
    score: float | None = None


class WebSearchResponse(BaseModel):
    query: str
    results: list[WebSearchItem] = Field(default_factory=list)
    error: str | None = None

    @property
    def ok(self) -> bool:
        return self.error is None


class AteveSearchClient:
    def __init__(self, api_key: str | None = None, *, timeout: float = 30.0) -> None:
        self._explicit_api_key = api_key
        self._timeout = timeout

    def _get_api_key(self) -> str:
        return (
            self._explicit_api_key
            or settings.ateve_api_key
            or os.environ.get("ATEVE_API_KEY")
            or ""
        )

    async def search(
        self,
        query: str,
        *,
        max_results: int = 5,
        date_range: str | None = None,
        include_domains: list[str] | None = None,
        exclude_domains: list[str] | None = None,
        include_highlights: bool = True,
        include_text: bool = False,
    ) -> WebSearchResponse:
        api_key = self._get_api_key()
        if not api_key:
            return WebSearchResponse(query=query, error="ATEVE_API_KEY is not configured.")

        content_opts = ContentOptions(
            highlights=include_highlights,
            text=TextOptions() if include_text else None,
        )
        try:
            async with AsyncAteve(api_key=api_key, timeout=self._timeout) as client:
                response = await client.search(
                    query,
                    max_results=max_results,
                    date_range=date_range,
                    include_domains=include_domains,
                    exclude_domains=exclude_domains,
                    content=content_opts,
                )
        except AteveError as exc:
            logger.warning("Ateve search error for %r: %s", query, exc)
            return WebSearchResponse(query=query, error=f"Ateve error: {exc}")
        except Exception as exc:
            logger.warning("Unexpected search error for %r: %s", query, exc)
            return WebSearchResponse(query=query, error=f"Search failed: {exc}")

        items: list[WebSearchItem] = []
        for raw in getattr(response, "results", None) or []:
            highlights_raw: Any = getattr(raw, "highlights", None)
            highlights = [str(h) for h in highlights_raw] if isinstance(highlights_raw, list) else []
            text_val = getattr(raw, "text", None)
            items.append(
                WebSearchItem(
                    title=str(getattr(raw, "title", "") or ""),
                    url=str(getattr(raw, "url", "") or ""),
                    snippet=str(getattr(raw, "snippet", "") or ""),
                    highlights=highlights,
                    text=str(text_val) if text_val is not None else None,
                    published_at=str(getattr(raw, "published_at", "") or "") or None,
                    score=float(raw.score) if getattr(raw, "score", None) is not None else None,
                )
            )
        return WebSearchResponse(query=query, results=items)


ateve_search_client = AteveSearchClient()
