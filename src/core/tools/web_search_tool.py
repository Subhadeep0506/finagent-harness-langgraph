from typing import Any

from src.lib.web_scrape import crawl4ai_scrape_client
from src.lib.web_search import ateve_search_client


_SCRAPE_KEYWORDS = (
    "full article",
    "scrape",
    "read page",
    "detailed report",
    "transcript",
    "latest",
    "recent",
    "news",
    "update",
    "summary",
    "overview",
    "announcement",
    "guidance",
    "current",
    "details",
)


def _should_scrape(task: dict[str, Any], results: list[dict[str, Any]] | None = None) -> bool:
    if task.get("scrape") is True:
        return True
    tools = [str(t).lower() for t in (task.get("tools") or [])]
    if any("scrape" in t or "crawl" in t for t in tools):
        return True
    text = f"{task.get('query', '')} {task.get('instructions', '')}".lower()
    if any(k in text for k in _SCRAPE_KEYWORDS):
        return True
    if results:
        snippets = [str(r.get("snippet") or "").strip() for r in results[:3]]
        avg_len = sum(len(s) for s in snippets) / max(1, len(snippets))
        if avg_len < 160:
            return True
    return False


async def web_search_tool(
    task: dict[str, Any],
    upstream_results: list[dict[str, Any]],
    active_context: dict[str, Any],
) -> dict[str, Any]:
    query = str(task.get("query") or "").strip()
    if not query:
        return {
            "output": {"results": [], "scraped_pages": [], "error": "Empty search query."},
            "summary": "Skipped web search: empty query.",
            "citations": [],
        }

    max_results = int(task.get("max_results") or 5)
    response = await ateve_search_client.search(
        query,
        max_results=max_results,
        include_highlights=True,
    )

    if not response.ok:
        return {
            "output": {"query": query, "results": [], "scraped_pages": [], "error": response.error},
            "summary": f"Web search error: {response.error}",
            "citations": [],
        }

    curated_results: list[dict[str, Any]] = []
    citations: list[dict[str, Any]] = []
    for item in response.results:
        best_snippet = " ".join(item.highlights[:2]).strip() or item.snippet
        curated_results.append({
            "title": item.title,
            "url": item.url,
            "snippet": best_snippet[:600],
            "published_at": item.published_at,
            "score": item.score,
        })
        citations.append({
            "source": "web",
            "url": item.url,
            "title": item.title,
            "snippet": best_snippet[:300],
        })

    scraped_pages: list[dict[str, Any]] = []
    if _should_scrape(task, curated_results) and curated_results:
        urls = [r["url"] for r in curated_results[:2] if r.get("url")]
        pages = await crawl4ai_scrape_client.scrape_many(urls, max_urls=2, max_chars=8_000)
        for page in pages:
            scraped_pages.append({
                "url": page.url,
                "title": page.title,
                "markdown": page.markdown,
                "success": page.success,
                "error": page.error,
            })

    summary = f"Found {len(curated_results)} web result(s)"
    if scraped_pages:
        ok_count = sum(1 for p in scraped_pages if p["success"])
        summary += f" and scraped {ok_count}/{len(scraped_pages)} page(s)."
    else:
        summary += "."

    return {
        "output": {
            "query": query,
            "results": curated_results,
            "scraped_pages": scraped_pages,
        },
        "summary": summary,
        "citations": citations,
    }
