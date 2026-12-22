import asyncio
import logging
import os

import httpx
from pydantic import BaseModel

from src.config.settings import settings

logger = logging.getLogger(__name__)


class ScrapedPage(BaseModel):
    url: str
    title: str = ""
    markdown: str = ""
    status_code: int | None = None
    error: str | None = None

    @property
    def success(self) -> bool:
        return self.error is None and bool(self.markdown)


class Crawl4AIScrapeClient:
    def __init__(
        self,
        api_key: str | None = None,
        *,
        base_url: str | None = None,
        timeout: float = 30.0,
    ) -> None:
        self._explicit_api_key = api_key
        self._base_url = (base_url or settings.crawl4ai_api_base).rstrip("/")
        self._timeout = timeout

    def _get_api_key(self) -> str:
        return (
            self._explicit_api_key
            or settings.crawl4ai_api_key
            or os.environ.get("CRAWL4AI_API_KEY")
            or os.environ.get("CRAWL2AI_API_KEY")
            or ""
        )

    async def scrape(self, url: str, *, max_chars: int = 12_000) -> ScrapedPage:
        api_key = self._get_api_key()
        if not api_key:
            return ScrapedPage(url=url, error="CRAWL4AI_API_KEY is not configured.")

        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        try:
            async with httpx.AsyncClient(timeout=self._timeout) as client:
                resp = await client.post(
                    f"{self._base_url}/scrape",
                    headers=headers,
                    json={"url": url},
                )
        except httpx.TimeoutException:
            return ScrapedPage(url=url, error="Crawl4AI scrape timed out.")
        except httpx.HTTPError as exc:
            logger.warning("Crawl4AI HTTP error for %s: %s", url, exc)
            return ScrapedPage(url=url, error=f"HTTP error: {exc}")

        if resp.status_code >= 400:
            return ScrapedPage(
                url=url,
                status_code=resp.status_code,
                error=f"Crawl4AI API returned {resp.status_code}: {resp.text[:300]}",
            )

        try:
            data = resp.json()
        except ValueError as exc:
            return ScrapedPage(url=url, status_code=resp.status_code, error=f"Invalid JSON: {exc}")

        nested = data.get("result") if isinstance(data.get("result"), dict) else {}
        markdown = str(data.get("markdown") or nested.get("markdown") or "").strip()
        if max_chars > 0 and len(markdown) > max_chars:
            markdown = markdown[:max_chars] + "\n\n...[truncated]"
        title = str(data.get("title") or nested.get("title") or "").strip()

        return ScrapedPage(
            url=url,
            title=title,
            markdown=markdown,
            status_code=resp.status_code,
            error=None if markdown else "Empty markdown returned.",
        )

    async def scrape_many(
        self,
        urls: list[str],
        *,
        max_urls: int = 3,
        max_chars: int = 8_000,
    ) -> list[ScrapedPage]:
        targets = [u for u in urls if u][:max_urls]
        if not targets:
            return []
        return list(await asyncio.gather(*(self.scrape(u, max_chars=max_chars) for u in targets)))


crawl4ai_scrape_client = Crawl4AIScrapeClient()
