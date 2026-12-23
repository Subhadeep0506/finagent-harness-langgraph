import json
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.config import get_stream_writer

from src.config.settings import settings
from src.lib.llm import ModelRouter
from src.lib.ontology import OntologyMatch, match_query
from src.lib.sql import StructuredQuerySpec, TABLE_COLUMNS, execute_structured_query

_SQL_PLANNER_PROMPT = """You build structured, read-only queries against SEC EDGAR PostgreSQL tables:
- sub: adsh, cik, name, sic, countryba, stprba, cityba, zipba, countryinc, stprinc, ein, former, changed, afs, wksi, fye, form, period, fy, fp, filed, accepted, prevrpt, detail, instance, nciks, aciks
- tag: tag, version, custom, abstract, datatype, iord, crdr, tlabel, doc
- num: id, adsh, tag, version, ddate, qtrs, uom, segments, coreg, value, footnote
- pre: id, adsh, report, line, stmt, inpth, rfile, tag, version, plabel, negating

Prefer built-in recipes whenever applicable:
- company_lookup: find company CIK/ADSH/filings in sub (filter by sub.name ILIKE '%CORE_NAME%', sub.cik, sub.form, sub.fy).
- filing_facts: join sub + num + tag (automatically filters segments IS NULL and coreg IS NULL unless include_segments=true).
- statement_lines: join sub + pre + num for BS/IS/CF/EQ statements ordered by report, line.
- metric_timeseries: join sub + num + tag across fiscal years ordered by fy, ddate.
- custom: specify base_table, select, joins, filters, order_by explicitly.

When filtering `sub.name` with `ILIKE`, NEVER include punctuation or legal suffixes like `.`, `Inc.`, `Corp.`, `LLC` (SEC stores names like `APPLE INC`, `MICROSOFT CORP`) — use e.g. `'%APPLE%'`. Prefer `sub.cik` when available in `active_context`.
Use fully qualified column names (e.g. 'sub.cik', 'num.tag'). Never write raw SQL."""


def _curate_sql_result(
    result: dict[str, Any],
    max_preview: int = 50,
    ontology_match: OntologyMatch | None = None,
) -> dict[str, Any]:
    rows = result.get("rows") or []
    preview = rows[:max_preview]
    citations: list[dict[str, Any]] = []
    seen: set[tuple[str | None, str | None]] = set()
    for row in preview:
        adsh = row.get("adsh")
        tag = row.get("tag")
        key = (adsh, tag)
        if (adsh or tag) and key not in seen:
            seen.add(key)
            citations.append({
                "source": "sec_edgar",
                "adsh": adsh,
                "tag": tag,
                "snippet": f"{row.get('name', '')} {row.get('form', '')} FY{row.get('fy', '')} {row.get('fp', '')} {tag or ''}: {row.get('value', '')}".strip(),
            })
            if len(citations) >= 20:
                break

    return {
        "output": {
            "recipe": result.get("recipe"),
            "columns": result.get("columns") or [],
            "row_count": result.get("row_count", 0),
            "limit": result.get("limit"),
            "truncated": bool(result.get("truncated")),
            "sql": result.get("sql", ""),
            "params": result.get("params") or {},
            "rows": preview,
            "error": result.get("error"),
            "ontology_matches": ontology_match.summary_dict() if ontology_match is not None else None,
        },
        "summary": (
            f"SQL error: {result['error']}"
            if result.get("error")
            else f"Returned {result.get('row_count', 0)} row(s) using recipe '{result.get('recipe')}'."
        ),
        "citations": citations,
    }


def _build_ontology_query_text(task: dict[str, Any], active_context: dict[str, Any]) -> str:
    parts = [
        str(task.get("query") or "").strip(),
        str(task.get("instructions") or "").strip(),
    ]
    if active_context.get("sector"):
        parts.append(str(active_context["sector"]))
    return " ".join(p for p in parts if p)


async def _plan_spec(
    task: dict[str, Any],
    upstream_results: list[dict[str, Any]],
    active_context: dict[str, Any],
    ontology_match: OntologyMatch | None = None,
    previous_error: str | None = None,
) -> StructuredQuerySpec:
    parts = [f"Task:\n{json.dumps(task, default=str)}"]
    if ontology_match is not None and ontology_match.prompt_context:
        parts.append(f"Ontology guidance:\n{ontology_match.prompt_context}")
    if upstream_results:
        parts.append(f"Upstream results:\n{json.dumps(upstream_results, default=str)[:4000]}")
    if active_context:
        parts.append(f"Active context:\n{json.dumps(active_context, default=str)}")
    if previous_error:
        parts.append(f"Previous query failed with error:\n{previous_error}\nFix the StructuredQuerySpec.")
    parts.append(f"Allowed columns by table:\n{json.dumps({k: sorted(v) for k, v in TABLE_COLUMNS.items()})}")

    llm = ModelRouter().call(
        model_name=settings.default_model,
        temperature=0.0,
        max_tokens=1024,
        thinking=False,
    )
    structured_llm = llm.with_structured_output(StructuredQuerySpec)
    return await structured_llm.ainvoke([
        SystemMessage(content=_SQL_PLANNER_PROMPT),
        HumanMessage(content="\n\n".join(parts)),
    ])


async def sql_tool(
    task: dict[str, Any],
    upstream_results: list[dict[str, Any]],
    active_context: dict[str, Any],
) -> dict[str, Any]:
    raw_spec = task.get("query_spec")
    if isinstance(raw_spec, dict):
        spec = StructuredQuerySpec.model_validate(raw_spec)
        result = await execute_structured_query(spec)
        return _curate_sql_result(result.model_dump(mode="json"))

    ontology_match = match_query(_build_ontology_query_text(task, active_context))
    summary_dict = ontology_match.summary_dict()
    try:
        writer = get_stream_writer()
        writer({
            "node": "ontology",
            "status": "completed",
            "fragment_id": task.get("fragment_id", ""),
            "metrics": summary_dict["metrics"],
            "components": summary_dict["components"],
            "tags": summary_dict["tags"],
            "sectors": summary_dict["sectors"],
            "incidents": summary_dict["incidents"],
        })
    except RuntimeError:
        pass
    fallback_tags = ontology_match.all_tags()
    last_error: str | None = None
    for attempt in range(2):
        spec = await _plan_spec(
            task,
            upstream_results,
            active_context,
            ontology_match=ontology_match,
            previous_error=last_error,
        )
        result = await execute_structured_query(spec)
        if result.ok and (result.row_count > 0 or attempt == 1):
            return _curate_sql_result(result.model_dump(mode="json"), ontology_match=ontology_match)
        if result.ok and result.row_count == 0:
            tag_hint = (
                f" Try alternative ontology XBRL tags via 'in': {fallback_tags}."
                if fallback_tags
                else ""
            )
            last_error = (
                f"Previous query executed cleanly but returned 0 rows: {result.sql} "
                f"with params {result.params}. Broaden sub.name ILIKE (drop suffixes/punctuation like 'Inc.', 'Corp.'), "
                f"relax overly strict tag/fy/form filters, or filter by sub.cik.{tag_hint}"
            )
        else:
            last_error = result.error

    return _curate_sql_result(result.model_dump(mode="json"), ontology_match=ontology_match)
