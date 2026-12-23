import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, Field

ONTOLOGY_DIR = Path(__file__).resolve().parent.parent / "ontology"


class MetricDef(BaseModel):
    id: str
    label: str
    aliases: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    period_type: Literal["duration", "instant", "derived"]
    qtrs_annual: int | None = None
    qtrs_quarterly: int | None = None
    statement: Literal["IS", "BS", "CF", "EQ"] | None = None
    formula: str | None = None
    components: list[str] = Field(default_factory=list)
    notes: str = ""


class MetricsCatalog(BaseModel):
    metrics: list[MetricDef] = Field(default_factory=list)


class JoinRule(BaseModel):
    tables: list[str]
    condition: str
    note: str = ""


class DimensionFilterRule(BaseModel):
    column: str
    rule: str
    reason: str = ""


class PeriodRules(BaseModel):
    annual_duration_qtrs: int = 4
    quarterly_duration_qtrs: int = 1
    instant_balance_sheet_qtrs: int = 0
    guidelines: list[str] = Field(default_factory=list)


class EntityMatchingRules(BaseModel):
    prefer_column: str = "sub.cik"
    name_column: str = "sub.name"
    guidelines: list[str] = Field(default_factory=list)


class ValueRules(BaseModel):
    default_uom: str = "USD"
    eps_uom: str = "USD/shares"
    shares_uom: str = "shares"
    guidelines: list[str] = Field(default_factory=list)


class SchemaRules(BaseModel):
    joins: list[JoinRule] = Field(default_factory=list)
    dimension_filters: list[DimensionFilterRule] = Field(default_factory=list)
    period_rules: PeriodRules = Field(default_factory=PeriodRules)
    entity_matching: EntityMatchingRules = Field(default_factory=EntityMatchingRules)
    value_rules: ValueRules = Field(default_factory=ValueRules)


class SicRange(BaseModel):
    low: int
    high: int


class SectorDef(BaseModel):
    id: str
    label: str
    aliases: list[str] = Field(default_factory=list)
    sic_ranges: list[SicRange] = Field(default_factory=list)


class IncidentDef(BaseModel):
    id: str
    label: str
    item_code: str
    aliases: list[str] = Field(default_factory=list)
    footnote_sections: list[str] = Field(default_factory=list)


class TaxonomyCatalog(BaseModel):
    sectors: list[SectorDef] = Field(default_factory=list)
    incidents_8k: list[IncidentDef] = Field(default_factory=list)


class OntologyRegistry(BaseModel):
    metrics: list[MetricDef] = Field(default_factory=list)
    metrics_by_id: dict[str, MetricDef] = Field(default_factory=dict)
    schema_rules: SchemaRules = Field(default_factory=SchemaRules)
    sectors: list[SectorDef] = Field(default_factory=list)
    incidents_8k: list[IncidentDef] = Field(default_factory=list)


class OntologyMatch(BaseModel):
    metrics: list[MetricDef] = Field(default_factory=list)
    component_metrics: list[MetricDef] = Field(default_factory=list)
    sectors: list[SectorDef] = Field(default_factory=list)
    incidents: list[IncidentDef] = Field(default_factory=list)
    sql_rules: SchemaRules | None = None
    prompt_context: str = ""

    def all_tags(self) -> list[str]:
        seen: set[str] = set()
        ordered: list[str] = []
        for metric in [*self.metrics, *self.component_metrics]:
            for tag in metric.tags:
                if tag not in seen:
                    seen.add(tag)
                    ordered.append(tag)
        return ordered

    def summary_dict(self) -> dict[str, Any]:
        return {
            "metrics": [m.id for m in self.metrics],
            "components": [m.id for m in self.component_metrics],
            "tags": self.all_tags(),
            "sectors": [s.id for s in self.sectors],
            "incidents": [i.id for i in self.incidents],
        }


def _read_yaml(path: Path) -> dict[str, Any]:
    with path.open("r", encoding="utf-8") as handle:
        data = yaml.safe_load(handle)
    return data if isinstance(data, dict) else {}


def _normalize(text: str) -> str:
    lowered = text.lower().strip()
    lowered = re.sub(r"[^a-z0-9&/\-\s]", " ", lowered)
    return re.sub(r"\s+", " ", lowered).strip()


def _phrase_matches(phrase: str, normalized_query: str) -> bool:
    norm_phrase = _normalize(phrase)
    if not norm_phrase:
        return False
    pattern = r"(?<![a-z0-9])" + re.escape(norm_phrase) + r"(?![a-z0-9])"
    return re.search(pattern, normalized_query) is not None


def _build_registry(base_dir: Path) -> OntologyRegistry:
    metrics_cat = MetricsCatalog.model_validate(_read_yaml(base_dir / "metrics.yaml"))
    schema_rules = SchemaRules.model_validate(_read_yaml(base_dir / "schema_rules.yaml"))
    taxonomy = TaxonomyCatalog.model_validate(_read_yaml(base_dir / "taxonomy.yaml"))
    return OntologyRegistry(
        metrics=metrics_cat.metrics,
        metrics_by_id={m.id: m for m in metrics_cat.metrics},
        schema_rules=schema_rules,
        sectors=taxonomy.sectors,
        incidents_8k=taxonomy.incidents_8k,
    )


@lru_cache(maxsize=1)
def _load_default_ontology() -> OntologyRegistry:
    return _build_registry(ONTOLOGY_DIR)


def load_ontology(base_dir: Path | None = None) -> OntologyRegistry:
    if base_dir is None:
        return _load_default_ontology()
    return _build_registry(base_dir)


def clear_ontology_cache() -> None:
    _load_default_ontology.cache_clear()


def _score_metric(metric: MetricDef, normalized_query: str) -> tuple[int, int]:
    if not normalized_query:
        return (0, 0)
    id_text = metric.id.replace("_", " ")
    candidates = [id_text, metric.label, *metric.aliases]
    best_tier = 0
    best_len = 0
    for cand in candidates:
        norm_cand = _normalize(cand)
        if not norm_cand:
            continue
        if normalized_query == norm_cand:
            best_tier = 3
            best_len = max(best_len, len(norm_cand))
        elif _phrase_matches(norm_cand, normalized_query):
            if best_tier < 2 or len(norm_cand) > best_len:
                best_tier = max(best_tier, 2)
                best_len = len(norm_cand)
    return (best_tier, best_len)


def lookup_metric(
    query: str,
    *,
    include_components: bool = False,
    limit: int = 8,
    registry: OntologyRegistry | None = None,
) -> list[MetricDef]:
    reg = registry or load_ontology()
    norm_q = _normalize(query)
    if not norm_q:
        return []

    scored: list[tuple[tuple[int, int], int, MetricDef]] = []
    for idx, metric in enumerate(reg.metrics):
        score = _score_metric(metric, norm_q)
        if score[0] > 0:
            scored.append((score, -idx, metric))

    scored.sort(key=lambda item: (item[0][0], item[0][1], item[1]), reverse=True)
    matched = [item[2] for item in scored[:limit]]

    if not include_components:
        return matched

    expanded: list[MetricDef] = []
    seen: set[str] = set()
    queue = list(matched)
    while queue:
        current = queue.pop(0)
        if current.id in seen:
            continue
        seen.add(current.id)
        expanded.append(current)
        for comp_id in current.components:
            comp = reg.metrics_by_id.get(comp_id)
            if comp and comp.id not in seen:
                queue.append(comp)
    return expanded


def _expand_components(
    metrics: list[MetricDef],
    registry: OntologyRegistry,
) -> list[MetricDef]:
    primary_ids = {m.id for m in metrics}
    seen = set(primary_ids)
    components: list[MetricDef] = []
    queue = [cid for m in metrics for cid in m.components]
    while queue:
        cid = queue.pop(0)
        if cid in seen:
            continue
        seen.add(cid)
        comp = registry.metrics_by_id.get(cid)
        if comp is None:
            continue
        components.append(comp)
        queue.extend(comp.components)
    return components


def get_sector_sics(
    query: str,
    *,
    registry: OntologyRegistry | None = None,
) -> list[SectorDef]:
    reg = registry or load_ontology()
    norm_q = _normalize(query)
    if not norm_q:
        return []
    matches: list[SectorDef] = []
    for sector in reg.sectors:
        candidates = [sector.id.replace("_", " "), sector.label, *sector.aliases]
        if any(_phrase_matches(c, norm_q) for c in candidates):
            matches.append(sector)
    return matches


def lookup_incidents(
    query: str,
    *,
    registry: OntologyRegistry | None = None,
) -> list[IncidentDef]:
    reg = registry or load_ontology()
    norm_q = _normalize(query)
    if not norm_q:
        return []
    matches: list[IncidentDef] = []
    for incident in reg.incidents_8k:
        candidates = [
            incident.id.replace("_", " "),
            incident.label,
            f"item {incident.item_code}",
            *incident.aliases,
        ]
        if any(_phrase_matches(c, norm_q) for c in candidates):
            matches.append(incident)
    return matches


def get_sql_rules(registry: OntologyRegistry | None = None) -> SchemaRules:
    reg = registry or load_ontology()
    return reg.schema_rules


def format_ontology_context(match: OntologyMatch) -> str:
    lines: list[str] = []

    if match.metrics:
        lines.append("Matched financial metrics (prefer tags in priority order):")
        for m in match.metrics:
            tag_str = ", ".join(m.tags) if m.tags else "(derived)"
            period_str = (
                f"derived: {m.formula}"
                if m.period_type == "derived"
                else f"period={m.period_type}, qtrs_annual={m.qtrs_annual}, qtrs_quarterly={m.qtrs_quarterly}"
            )
            stmt = f", stmt={m.statement}" if m.statement else ""
            note = f" | {m.notes}" if m.notes else ""
            lines.append(f"- {m.id} ({m.label}): tags=[{tag_str}]; {period_str}{stmt}{note}")

    if match.component_metrics:
        lines.append("Underlying component metrics for derived formulas:")
        for m in match.component_metrics:
            tag_str = ", ".join(m.tags) if m.tags else "(none)"
            period_str = f"period={m.period_type}, qtrs_annual={m.qtrs_annual}, qtrs_quarterly={m.qtrs_quarterly}"
            lines.append(f"- {m.id}: tags=[{tag_str}]; {period_str}")

    if match.sectors:
        lines.append("Matched industry sectors (filter sub.sic using gte/lte ranges):")
        for s in match.sectors:
            ranges = ", ".join(f"[{r.low}..{r.high}]" for r in s.sic_ranges)
            lines.append(f"- {s.id} ({s.label}): sic ranges {ranges}")

    if match.incidents:
        lines.append("Matched SEC 8-K / footnote incident taxonomy:")
        for inc in match.incidents:
            sections = ", ".join(inc.footnote_sections)
            lines.append(f"- Item {inc.item_code} ({inc.label}): footnotes=[{sections}]")

    if match.sql_rules is not None:
        pr = match.sql_rules.period_rules
        lines.append(
            "Schema & period rules: "
            f"annual_duration_qtrs={pr.annual_duration_qtrs}, "
            f"quarterly_duration_qtrs={pr.quarterly_duration_qtrs}, "
            f"instant_balance_sheet_qtrs={pr.instant_balance_sheet_qtrs}; "
            "default num.segments IS NULL and num.coreg IS NULL."
        )

    return "\n".join(lines)


def match_query(
    query: str,
    *,
    include_rules: bool = True,
    registry: OntologyRegistry | None = None,
) -> OntologyMatch:
    reg = registry or load_ontology()
    metrics = lookup_metric(query, include_components=False, registry=reg)
    components = _expand_components(metrics, reg)
    sectors = get_sector_sics(query, registry=reg)
    incidents = lookup_incidents(query, registry=reg)
    sql_rules = reg.schema_rules if include_rules else None
    match = OntologyMatch(
        metrics=metrics,
        component_metrics=components,
        sectors=sectors,
        incidents=incidents,
        sql_rules=sql_rules,
    )
    match.prompt_context = format_ontology_context(match)
    return match
