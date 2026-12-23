from typing import Any

from src.lib.ontology import (
    get_sector_sics,
    get_sql_rules,
    lookup_incidents,
    lookup_metric,
    match_query,
)


async def ontology_tool(
    task: dict[str, Any],
    upstream_results: list[dict[str, Any]],
    active_context: dict[str, Any],
) -> dict[str, Any]:
    query = str(task.get("query") or task.get("instructions") or "").strip()
    lookup_type = str(task.get("lookup_type") or "all").strip().lower()

    if lookup_type == "rules":
        rules = get_sql_rules()
        return {
            "output": {"sql_rules": rules.model_dump(mode="json")},
            "summary": "Returned SEC EDGAR SQL join, period, and dimension rules.",
            "citations": [{"source": "ontology", "kind": "schema_rules"}],
        }

    if not query:
        return {
            "output": {"metrics": [], "sectors": [], "incidents": []},
            "summary": "Skipped ontology lookup: empty query.",
            "citations": [],
        }

    if lookup_type == "metric":
        metrics = lookup_metric(query, include_components=True)
        return {
            "output": {"metrics": [m.model_dump(mode="json") for m in metrics]},
            "summary": f"Matched {len(metrics)} metric concept(s) for '{query}'.",
            "citations": [
                {"source": "ontology", "kind": "metric", "id": m.id, "tags": m.tags}
                for m in metrics
            ],
        }

    if lookup_type == "sector":
        sectors = get_sector_sics(query)
        return {
            "output": {"sectors": [s.model_dump(mode="json") for s in sectors]},
            "summary": f"Matched {len(sectors)} sector SIC group(s) for '{query}'.",
            "citations": [
                {"source": "ontology", "kind": "sector", "id": s.id}
                for s in sectors
            ],
        }

    if lookup_type == "incident":
        incidents = lookup_incidents(query)
        return {
            "output": {"incidents": [i.model_dump(mode="json") for i in incidents]},
            "summary": f"Matched {len(incidents)} 8-K incident code(s) for '{query}'.",
            "citations": [
                {"source": "ontology", "kind": "incident", "id": i.id, "item_code": i.item_code}
                for i in incidents
            ],
        }

    match = match_query(query, include_rules=True)
    citations: list[dict[str, Any]] = [
        {"source": "ontology", "kind": "metric", "id": m.id, "tags": m.tags}
        for m in match.metrics
    ]
    citations.extend(
        {"source": "ontology", "kind": "sector", "id": s.id}
        for s in match.sectors
    )
    citations.extend(
        {"source": "ontology", "kind": "incident", "id": i.id, "item_code": i.item_code}
        for i in match.incidents
    )
    summary = (
        f"Matched {len(match.metrics)} metric(s), {len(match.sectors)} sector(s), "
        f"and {len(match.incidents)} incident(s) from ontology."
    )
    return {
        "output": {
            **match.model_dump(mode="json"),
            "all_tags": match.all_tags(),
        },
        "summary": summary,
        "citations": citations,
    }
