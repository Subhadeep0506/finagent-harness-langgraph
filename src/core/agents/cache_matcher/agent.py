import json
from typing import Any

from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langgraph.types import Send

from src.config.settings import settings
from src.core.agents.cache_matcher.schema import (
    CacheMatcherInput,
    CacheMatcherOutputState,
    CacheMatcherState,
    CacheWorkerState,
)
from src.lib.storage.cache import get_semantic_cache


def fan_out_fragments(state: CacheMatcherState) -> list[Send] | str:
    fragments = state.get("fragments") or []
    if not fragments:
        return "aggregate_matches"
    return [
        Send(
            "match_fragment",
            {
                "fragment": frag,
                "index": idx,
                "query": state.get("query", ""),
                "history": state.get("history") or [],
                "active_context": state.get("active_context") or {},
            },
        )
        for idx, frag in enumerate(fragments)
    ]


async def match_fragment_node(state: CacheWorkerState) -> dict[str, list[dict[str, Any]]]:
    writer = get_stream_writer()
    frag = state["fragment"]
    frag_id = frag.get("fragment_id", f"f{state['index'] + 1}")

    if frag.get("label") not in ("fresh", "follow_up") or (state.get("active_context") or {}).get("force_refresh"):
        writer({
            "node": "cache_matcher",
            "status": "skipped",
            "fragment_id": frag_id,
            "label": frag.get("label"),
            "force_refresh": bool((state.get("active_context") or {}).get("force_refresh")),
        })
        passthrough = {
            **frag,
            "cache_hits": [],
            "has_cache_response": False,
            "_index": state["index"],
        }
        return {"matched_fragments": [passthrough]}

    writer({"node": "cache_matcher", "status": "matching", "fragment_id": frag_id})

    cache = get_semantic_cache()
    hits = await cache.search(
        frag["query"],
        scope_id="finqa_cache",
        threshold=settings.cache_similarity_threshold,
        top_k=3,
    )

    hit_dicts = [hit.model_dump(mode="json") for hit in hits]
    has_response = len(hit_dicts) > 0

    writer({
        "node": "cache_matcher",
        "status": "matched",
        "fragment_id": frag_id,
        "hit_count": len(hit_dicts),
    })

    matched = {
        **frag,
        "cache_hits": hit_dicts,
        "has_cache_response": has_response,
        "_index": state["index"],
    }
    return {"matched_fragments": [matched]}


def aggregate_matches_node(state: CacheMatcherState) -> CacheMatcherOutputState:
    writer = get_stream_writer()
    items = sorted(state.get("matched_fragments") or [], key=lambda x: x.get("_index", 0))
    cleaned: list[dict[str, Any]] = []
    for item in items:
        entry = {k: v for k, v in item.items() if k != "_index"}
        cleaned.append(entry)

    writer({"node": "cache_matcher", "status": "completed", "fragments": cleaned})
    return {"fragments": cleaned}


def build_cache_matcher_graph() -> CompiledStateGraph:
    graph = StateGraph(
        CacheMatcherState,
        input_schema=CacheMatcherInput,
        output_schema=CacheMatcherOutputState,
    )
    graph.add_node("match_fragment", match_fragment_node)
    graph.add_node("aggregate_matches", aggregate_matches_node)
    graph.add_conditional_edges(
        START,
        fan_out_fragments,
        ["match_fragment", "aggregate_matches"],
    )
    graph.add_edge("match_fragment", "aggregate_matches")
    graph.add_edge("aggregate_matches", END)
    return graph.compile()


cache_matcher_graph = build_cache_matcher_graph()


async def cache_matcher_node(state: CacheMatcherInput) -> CacheMatcherOutputState:
    return await cache_matcher_graph.ainvoke(state)