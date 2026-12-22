import asyncio
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, Field
from sqlalchemy import text

from src.config.settings import settings
from src.db.session import SessionLocal

TABLE_COLUMNS: dict[str, frozenset[str]] = {
    "sub": frozenset({
        "adsh", "cik", "name", "sic", "countryba", "stprba", "cityba", "zipba",
        "countryinc", "stprinc", "ein", "former", "changed", "afs", "wksi", "fye",
        "form", "period", "fy", "fp", "filed", "accepted", "prevrpt", "detail",
        "instance", "nciks", "aciks",
    }),
    "tag": frozenset({
        "tag", "version", "custom", "abstract", "datatype", "iord", "crdr",
        "tlabel", "doc",
    }),
    "num": frozenset({
        "id", "adsh", "tag", "version", "ddate", "qtrs", "uom",
        "segments", "coreg", "value", "footnote",
    }),
    "pre": frozenset({
        "id", "adsh", "report", "line", "stmt", "inpth", "rfile",
        "tag", "version", "plabel", "negating",
    }),
}

ALLOWED_JOINS: dict[tuple[str, str], str] = {
    ("sub", "num"): "sub.adsh = num.adsh",
    ("num", "sub"): "num.adsh = sub.adsh",
    ("num", "tag"): "num.tag = tag.tag AND num.version = tag.version",
    ("tag", "num"): "tag.tag = num.tag AND tag.version = num.version",
    ("sub", "pre"): "sub.adsh = pre.adsh",
    ("pre", "sub"): "pre.adsh = sub.adsh",
    ("pre", "tag"): "pre.tag = tag.tag AND pre.version = tag.version",
    ("tag", "pre"): "tag.tag = pre.tag AND tag.version = pre.version",
    ("num", "pre"): "num.adsh = pre.adsh AND num.tag = pre.tag AND num.version = pre.version",
    ("pre", "num"): "pre.adsh = num.adsh AND pre.tag = num.tag AND pre.version = num.version",
}

ALLOWED_OPS: dict[str, str] = {
    "eq": "=",
    "ne": "!=",
    "gt": ">",
    "gte": ">=",
    "lt": "<",
    "lte": "<=",
    "ilike": "ILIKE",
}

TableName = Literal["sub", "num", "tag", "pre"]
FilterOp = Literal["eq", "ne", "gt", "gte", "lt", "lte", "in", "ilike", "is_null", "not_null"]


class SqlRecipe(str, Enum):
    COMPANY_LOOKUP = "company_lookup"
    FILING_FACTS = "filing_facts"
    STATEMENT_LINES = "statement_lines"
    METRIC_TIMESERIES = "metric_timeseries"
    CUSTOM = "custom"


class JoinSpec(BaseModel):
    table: TableName
    join_type: Literal["inner", "left"] = "inner"


class FilterSpec(BaseModel):
    column: str = Field(..., description="Allowlisted column, e.g. 'sub.cik' or 'num.tag'.")
    op: FilterOp = "eq"
    value: Any = None


class OrderSpec(BaseModel):
    column: str
    direction: Literal["asc", "desc"] = "asc"


class StructuredQuerySpec(BaseModel):
    recipe: SqlRecipe = SqlRecipe.CUSTOM
    base_table: TableName = "sub"
    select: list[str] = Field(default_factory=list)
    joins: list[JoinSpec] = Field(default_factory=list)
    filters: list[FilterSpec] = Field(default_factory=list)
    order_by: list[OrderSpec] = Field(default_factory=list)
    limit: int = Field(default=100, ge=1)
    include_segments: bool = False


class SqlQueryResult(BaseModel):
    columns: list[str] = Field(default_factory=list)
    rows: list[dict[str, Any]] = Field(default_factory=list)
    row_count: int = 0
    limit: int | None = None
    sql: str = ""
    params: dict[str, Any] = Field(default_factory=dict)
    recipe: str = SqlRecipe.CUSTOM.value
    truncated: bool = False
    error: str | None = None

    @property
    def ok(self) -> bool:
        return self.error is None


def _resolve_column(col: str, active_tables: list[str]) -> str:
    cleaned = col.strip()
    if "." in cleaned:
        parts = cleaned.split(".")
        if len(parts) != 2:
            raise ValueError(f"Invalid column reference: {col!r}")
        table, name = parts
        if table not in active_tables:
            raise ValueError(f"Table {table!r} is not in query tables {active_tables}.")
        if name not in TABLE_COLUMNS[table]:
            raise ValueError(f"Column {name!r} is not allowed on table {table!r}.")
        return f"{table}.{name}"

    matches = [t for t in active_tables if cleaned in TABLE_COLUMNS[t]]
    if len(matches) == 1:
        return f"{matches[0]}.{cleaned}"
    if len(matches) > 1:
        raise ValueError(f"Ambiguous column {col!r}; qualify with table name from {matches}.")
    raise ValueError(f"Unknown or disallowed column {col!r} for tables {active_tables}.")


def _apply_recipe_defaults(spec: StructuredQuerySpec) -> StructuredQuerySpec:
    if spec.recipe == SqlRecipe.CUSTOM:
        return spec

    if spec.recipe == SqlRecipe.COMPANY_LOOKUP:
        return spec.model_copy(update={
            "base_table": "sub",
            "select": spec.select or [
                "sub.adsh", "sub.cik", "sub.name", "sub.sic",
                "sub.form", "sub.fy", "sub.fp", "sub.filed", "sub.period",
            ],
            "joins": spec.joins or [],
            "order_by": spec.order_by or [OrderSpec(column="sub.filed", direction="desc")],
        })

    if spec.recipe == SqlRecipe.FILING_FACTS:
        filters = list(spec.filters)
        if not spec.include_segments:
            existing_cols = {f.column for f in filters}
            if "num.segments" not in existing_cols and "segments" not in existing_cols:
                filters.append(FilterSpec(column="num.segments", op="is_null"))
            if "num.coreg" not in existing_cols and "coreg" not in existing_cols:
                filters.append(FilterSpec(column="num.coreg", op="is_null"))
        return spec.model_copy(update={
            "base_table": "sub",
            "select": spec.select or [
                "sub.adsh", "sub.cik", "sub.name", "sub.form", "sub.fy", "sub.fp",
                "num.tag", "num.version", "num.ddate", "num.qtrs", "num.uom", "num.value",
                "tag.tlabel",
            ],
            "joins": spec.joins or [
                JoinSpec(table="num", join_type="inner"),
                JoinSpec(table="tag", join_type="left"),
            ],
            "filters": filters,
            "order_by": spec.order_by or [OrderSpec(column="num.ddate", direction="desc")],
        })

    if spec.recipe == SqlRecipe.STATEMENT_LINES:
        return spec.model_copy(update={
            "base_table": "sub",
            "select": spec.select or [
                "sub.adsh", "sub.name", "sub.fy", "sub.fp",
                "pre.stmt", "pre.report", "pre.line", "pre.plabel", "pre.tag",
                "num.ddate", "num.qtrs", "num.uom", "num.value",
            ],
            "joins": spec.joins or [
                JoinSpec(table="pre", join_type="inner"),
                JoinSpec(table="num", join_type="left"),
            ],
            "order_by": spec.order_by or [
                OrderSpec(column="pre.report", direction="asc"),
                OrderSpec(column="pre.line", direction="asc"),
            ],
        })

    if spec.recipe == SqlRecipe.METRIC_TIMESERIES:
        filters = list(spec.filters)
        if not spec.include_segments:
            existing_cols = {f.column for f in filters}
            if "num.segments" not in existing_cols and "segments" not in existing_cols:
                filters.append(FilterSpec(column="num.segments", op="is_null"))
            if "num.coreg" not in existing_cols and "coreg" not in existing_cols:
                filters.append(FilterSpec(column="num.coreg", op="is_null"))
        return spec.model_copy(update={
            "base_table": "sub",
            "select": spec.select or [
                "sub.cik", "sub.name", "sub.form", "sub.fy", "sub.fp", "sub.adsh",
                "num.tag", "num.ddate", "num.qtrs", "num.uom", "num.value",
            ],
            "joins": spec.joins or [
                JoinSpec(table="num", join_type="inner"),
                JoinSpec(table="tag", join_type="left"),
            ],
            "filters": filters,
            "order_by": spec.order_by or [
                OrderSpec(column="sub.fy", direction="asc"),
                OrderSpec(column="num.ddate", direction="asc"),
            ],
        })

    return spec


def compile_structured_query(raw_spec: StructuredQuerySpec) -> tuple[str, dict[str, Any], int]:
    spec = _apply_recipe_defaults(raw_spec)
    active_tables: list[str] = [spec.base_table]
    join_clauses: list[str] = []

    for join in spec.joins:
        if join.table in active_tables:
            continue
        matched_on: str | None = None
        for existing in active_tables:
            on_clause = ALLOWED_JOINS.get((existing, join.table))
            if on_clause is not None:
                matched_on = on_clause
                break
        if matched_on is None:
            raise ValueError(f"Join to {join.table!r} is not allowed from {active_tables}.")
        join_kw = "LEFT JOIN" if join.join_type == "left" else "INNER JOIN"
        join_clauses.append(f"{join_kw} {join.table} ON {matched_on}")
        active_tables.append(join.table)

    if not spec.select:
        raise ValueError("At least one select column is required.")
    select_cols = [_resolve_column(c, active_tables) for c in spec.select]

    params: dict[str, Any] = {}
    where_clauses: list[str] = []
    for idx, flt in enumerate(spec.filters):
        col_sql = _resolve_column(flt.column, active_tables)
        if flt.op == "is_null":
            where_clauses.append(f"{col_sql} IS NULL")
            continue
        if flt.op == "not_null":
            where_clauses.append(f"{col_sql} IS NOT NULL")
            continue
        if flt.op == "in":
            if not isinstance(flt.value, list) or not flt.value:
                raise ValueError(f"Filter 'in' on {flt.column!r} requires a non-empty list.")
            placeholders: list[str] = []
            for j, val in enumerate(flt.value):
                key = f"p_{idx}_{j}"
                params[key] = val
                placeholders.append(f":{key}")
            where_clauses.append(f"{col_sql} IN ({', '.join(placeholders)})")
            continue
        sql_op = ALLOWED_OPS.get(flt.op)
        if sql_op is None:
            raise ValueError(f"Unsupported filter operator: {flt.op!r}")
        key = f"p_{idx}"
        params[key] = flt.value
        where_clauses.append(f"{col_sql} {sql_op} :{key}")

    order_clauses: list[str] = []
    for order in spec.order_by:
        col_sql = _resolve_column(order.column, active_tables)
        direction = "DESC" if order.direction == "desc" else "ASC"
        order_clauses.append(f"{col_sql} {direction}")

    limit = max(1, min(spec.limit or settings.sql_default_limit, settings.sql_max_limit))
    params["__limit"] = limit

    parts = [f"SELECT {', '.join(select_cols)}", f"FROM {spec.base_table}"]
    if join_clauses:
        parts.extend(join_clauses)
    if where_clauses:
        parts.append(f"WHERE {' AND '.join(where_clauses)}")
    if order_clauses:
        parts.append(f"ORDER BY {', '.join(order_clauses)}")
    parts.append("LIMIT :__limit")

    return " ".join(parts), params, limit


def _run_sql_sync(sql: str, params: dict[str, Any], limit: int, recipe: str) -> SqlQueryResult:
    with SessionLocal() as db:
        db.execute(text("SET LOCAL statement_timeout = 10000"))
        result = db.execute(text(sql), params)
        columns = list(result.keys())
        rows = [dict(row._mapping) for row in result.fetchall()]
    return SqlQueryResult(
        columns=columns,
        rows=rows,
        row_count=len(rows),
        limit=limit,
        sql=sql,
        params={k: v for k, v in params.items() if k != "__limit"},
        recipe=recipe,
        truncated=len(rows) >= limit,
    )


async def execute_structured_query(spec: StructuredQuerySpec) -> SqlQueryResult:
    try:
        sql, params, limit = compile_structured_query(spec)
    except ValueError as exc:
        return SqlQueryResult(recipe=spec.recipe.value, error=f"Query validation error: {exc}")

    try:
        return await asyncio.to_thread(_run_sql_sync, sql, params, limit, spec.recipe.value)
    except Exception as exc:
        return SqlQueryResult(
            sql=sql,
            params={k: v for k, v in params.items() if k != "__limit"},
            recipe=spec.recipe.value,
            error=f"Database execution error: {exc}",
        )
