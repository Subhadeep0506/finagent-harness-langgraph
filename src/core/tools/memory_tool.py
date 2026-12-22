from typing import Any

from langgraph.store.base import BaseStore

from src.lib.storage.memory import (
    MemoryNamespace,
    aput_memory,
    asearch_memories,
)


async def memory_write_tool(
    store: BaseStore | None,
    user_id: str,
    key: str,
    value: dict[str, Any],
    category: MemoryNamespace = MemoryNamespace.PREFERENCES,
) -> dict[str, Any]:
    if store is None:
        return {
            "output": value,
            "summary": "No memory store attached; write skipped.",
            "citations": [],
        }
    await aput_memory(store, user_id, key, value, category)
    return {
        "output": value,
        "summary": f"Saved memory '{key}' in '{category.value}'.",
        "citations": [{"source": "memory", "key": key}],
    }


async def memory_read_tool(
    store: BaseStore | None,
    user_id: str,
    *,
    query: str | None = None,
    category: MemoryNamespace = MemoryNamespace.PREFERENCES,
    limit: int = 10,
) -> dict[str, Any]:
    if store is None:
        return {"output": [], "summary": "No memory store attached.", "citations": []}
    items = await asearch_memories(store, user_id, category, query=query, limit=limit)
    serialized = [{"key": item.key, "value": item.value} for item in items]
    return {
        "output": serialized,
        "summary": f"Retrieved {len(serialized)} memory item(s).",
        "citations": [{"source": "memory", "key": item.key} for item in items],
    }


def make_memory_tool(store: BaseStore | None = None):
    async def memory_tool(
        task: dict[str, Any],
        upstream_results: list[dict[str, Any]],
        active_context: dict[str, Any],
    ) -> dict[str, Any]:
        user_id = str(active_context.get("user_id") or "default")
        frag_id = str(task.get("fragment_id") or "note")
        mode = str(task.get("mode") or "write").lower()
        if mode == "read":
            return await memory_read_tool(store, user_id, query=str(task.get("query") or ""))
        value = {"query": task.get("query", ""), "fragment_id": frag_id}
        return await memory_write_tool(store, user_id, frag_id, value)

    return memory_tool
