from langgraph.store.base import BaseStore

from src.core.agents.executor.agent import ToolHandler
from src.core.agents.orchestrator.schema import ActionType
from src.core.tools.cache_tool import cache_tool
from src.core.tools.code_execute_tool import code_execute_tool
from src.core.tools.memory_tool import make_memory_tool
from src.core.tools.ontology_tool import ontology_tool
from src.core.tools.sql_tool import sql_tool
from src.core.tools.web_search_tool import web_search_tool


def build_tool_registry(*, store: BaseStore | None = None) -> dict[str, ToolHandler]:
    mem_handler = make_memory_tool(store)
    registry: dict[str, ToolHandler] = {
        ActionType.SQL_QUERY.value: sql_tool,
        ActionType.RAG_SEARCH.value: sql_tool,
        ActionType.PYTHON_MATH.value: code_execute_tool,
        ActionType.WEB_SEARCH.value: web_search_tool,
        ActionType.USE_CACHE.value: cache_tool,
        ActionType.ONTOLOGY_LOOKUP.value: ontology_tool,
        ActionType.MEMORY_WRITE.value: mem_handler,
        "sql_tool": sql_tool,
        "rag_tool": sql_tool,
        "ontology_tool": ontology_tool,
        "code_execute_tool": code_execute_tool,
        "web_search_tool": web_search_tool,
        "web_scrape_tool": web_search_tool,
        "cache_tool": cache_tool,
        "memory_tool": mem_handler,
    }
    required = {a.value for a in ActionType if a != ActionType.ASK_CLARIFICATION}
    missing = required - registry.keys()
    if missing:
        raise RuntimeError(f"Tool registry missing handlers for ActionType(s): {sorted(missing)}")
    return registry


__all__ = [
    "build_tool_registry",
    "cache_tool",
    "code_execute_tool",
    "make_memory_tool",
    "ontology_tool",
    "sql_tool",
    "web_search_tool",
]
