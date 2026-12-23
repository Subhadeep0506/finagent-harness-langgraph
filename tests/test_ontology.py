import asyncio
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from src.core.agents.orchestrator.schema import ActionType
from src.core.harness.graph import APPROVAL_REQUIRED_ACTIONS
from src.core.tools import build_tool_registry, ontology_tool, sql_tool
from src.core.tools.sql_tool import _plan_spec
from src.lib.ontology import (
    clear_ontology_cache,
    get_sector_sics,
    get_sql_rules,
    load_ontology,
    lookup_incidents,
    lookup_metric,
    match_query,
)
from src.lib.sql import SqlQueryResult, SqlRecipe, StructuredQuerySpec


class TestOntologyLibrary(unittest.TestCase):
    def setUp(self) -> None:
        clear_ontology_cache()

    def test_load_ontology_validates_all_yaml_files(self) -> None:
        reg = load_ontology()
        self.assertGreaterEqual(len(reg.metrics), 25)
        self.assertGreaterEqual(len(reg.sectors), 10)
        self.assertGreaterEqual(len(reg.incidents_8k), 7)
        self.assertEqual(reg.schema_rules.period_rules.annual_duration_qtrs, 4)
        self.assertEqual(reg.schema_rules.period_rules.quarterly_duration_qtrs, 1)
        self.assertEqual(reg.schema_rules.period_rules.instant_balance_sheet_qtrs, 0)

    def test_lookup_metric_revenue_and_gross_income(self) -> None:
        rev = lookup_metric("what was total revenue last year?")
        self.assertTrue(any(m.id == "total_revenue" for m in rev))
        self.assertIn("Revenues", rev[0].tags)
        self.assertIn("RevenueFromContractWithCustomerExcludingAssessedTax", rev[0].tags)

        gp = lookup_metric("gross income")
        self.assertEqual(gp[0].id, "gross_profit")
        self.assertIn("GrossProfit", gp[0].tags)

    def test_lookup_metric_instant_vs_derived(self) -> None:
        cash = lookup_metric("cash and equivalents")
        self.assertEqual(cash[0].id, "cash_and_equivalents")
        self.assertEqual(cash[0].period_type, "instant")
        self.assertEqual(cash[0].qtrs_annual, 0)
        self.assertEqual(cash[0].qtrs_quarterly, 0)

        net_debt = match_query("compute net debt")
        self.assertTrue(any(m.id == "net_debt" for m in net_debt.metrics))
        all_ids = {m.id for m in [*net_debt.metrics, *net_debt.component_metrics]}
        self.assertIn("total_debt", all_ids)
        self.assertIn("cash_and_equivalents", all_ids)
        self.assertIn("CashAndCashEquivalentsAtCarryingValue", net_debt.all_tags())

    def test_lookup_metric_no_false_positive_on_company_name(self) -> None:
        self.assertEqual(lookup_metric("APPLE INC"), [])

    def test_get_sector_sics(self) -> None:
        biotech = get_sector_sics("compare biotech companies")
        self.assertTrue(any(s.id == "biotech_pharma" for s in biotech))
        self.assertEqual(biotech[0].sic_ranges[0].low, 2830)
        self.assertEqual(biotech[0].sic_ranges[0].high, 2836)

        banks = get_sector_sics("regional banks net interest")
        self.assertTrue(any(s.id == "banks_regional" for s in banks))

    def test_lookup_incidents(self) -> None:
        incidents = lookup_incidents("any going concern or bankruptcy warning?")
        codes = {i.item_code for i in incidents}
        self.assertIn("1.03", codes)
        self.assertIn("8.01", codes)

    def test_get_sql_rules(self) -> None:
        rules = get_sql_rules()
        self.assertTrue(any(j.tables == ["sub", "num"] for j in rules.joins))
        self.assertTrue(any(d.column == "num.segments" for d in rules.dimension_filters))


class TestOntologyIntegration(unittest.TestCase):
    def test_tool_registry_and_approval_gate(self) -> None:
        registry = build_tool_registry()
        self.assertIn(ActionType.ONTOLOGY_LOOKUP.value, registry)
        self.assertIs(registry[ActionType.ONTOLOGY_LOOKUP.value], ontology_tool)
        self.assertIs(registry["ontology_tool"], ontology_tool)
        self.assertNotIn(ActionType.ONTOLOGY_LOOKUP.value, APPROVAL_REQUIRED_ACTIONS)

    def test_ontology_tool_contract(self) -> None:
        res = asyncio.run(
            ontology_tool(
                {"query": "gross income and total revenue for biotech companies with restructuring"},
                [],
                {},
            )
        )
        self.assertIn("output", res)
        self.assertIn("summary", res)
        self.assertIn("citations", res)
        self.assertIn("GrossProfit", res["output"]["all_tags"])
        self.assertTrue(any(c["source"] == "ontology" for c in res["citations"]))

        rules_res = asyncio.run(ontology_tool({"lookup_type": "rules"}, [], {}))
        self.assertIn("sql_rules", rules_res["output"])

    def test_sql_tool_injects_ontology_into_plan_spec(self) -> None:
        captured_messages: list[list] = []
        fake_spec = StructuredQuerySpec(recipe=SqlRecipe.FILING_FACTS, base_table="sub")

        fake_structured = AsyncMock()

        async def _capture_ainvoke(messages):
            captured_messages.append(messages)
            return fake_spec

        fake_structured.ainvoke.side_effect = _capture_ainvoke
        fake_llm = MagicMock()
        fake_llm.with_structured_output.return_value = fake_structured

        with patch("src.core.tools.sql_tool.ModelRouter") as mock_router:
            mock_router.return_value.call.return_value = fake_llm
            match = match_query("biotech cash and equivalents and revenue")
            spec = asyncio.run(_plan_spec({"query": "biotech cash and equivalents and revenue"}, [], {}, ontology_match=match))

        self.assertEqual(spec.recipe, SqlRecipe.FILING_FACTS)
        human_content = captured_messages[0][1].content
        self.assertIn("Ontology guidance:", human_content)
        self.assertIn("CashAndCashEquivalentsAtCarryingValue", human_content)
        self.assertIn("RevenueFromContractWithCustomerExcludingAssessedTax", human_content)
        self.assertIn("2830..2836", human_content)
        self.assertIn("qtrs_annual=0", human_content)

    def test_sql_tool_returns_ontology_matches_in_output(self) -> None:
        fake_spec = StructuredQuerySpec(recipe=SqlRecipe.FILING_FACTS, base_table="sub")
        fake_result = SqlQueryResult(
            columns=["name", "tag", "value"],
            rows=[{"name": "APPLE INC", "tag": "Revenues", "value": 383285000000}],
            row_count=1,
            recipe=SqlRecipe.FILING_FACTS.value,
        )
        with (
            patch("src.core.tools.sql_tool._plan_spec", new=AsyncMock(return_value=fake_spec)),
            patch("src.core.tools.sql_tool.execute_structured_query", new=AsyncMock(return_value=fake_result)),
        ):
            res = asyncio.run(sql_tool({"query": "Apple total revenue FY2023"}, [], {}))

        self.assertIn("ontology_matches", res["output"])
        self.assertIn("total_revenue", res["output"]["ontology_matches"]["metrics"])
        self.assertIn("Revenues", res["output"]["ontology_matches"]["tags"])


if __name__ == "__main__":
    unittest.main()
