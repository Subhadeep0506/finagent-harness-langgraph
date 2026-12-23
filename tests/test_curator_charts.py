import unittest

from src.core.agents.curator.schema import ChartPayload, ChartSeries, ChartType


class TestCuratorCharts(unittest.TestCase):
    def test_all_chart_types_validate(self) -> None:
        for ct in ChartType:
            payload = ChartPayload(
                title=f"Test {ct.value}",
                chart_type=ct,
                x_key="period",
                series=[ChartSeries(key="value", label="Value")],
                data=[{"period": "FY2023", "value": 100}, {"period": "FY2024", "value": 120}],
            )
            dumped = payload.model_dump(mode="json")
            self.assertEqual(dumped["chart_type"], ct.value)

    def test_legacy_minimal_payload_backwards_compatible(self) -> None:
        payload = ChartPayload.model_validate(
            {
                "title": "Apple Revenue",
                "chart_type": "bar",
                "x_key": "period",
                "unit": "$B",
                "series": [{"key": "revenue", "label": "Revenue"}],
                "data": [{"period": "FY2023", "revenue": 383.29}],
            }
        )
        self.assertEqual(payload.chart_type, ChartType.BAR)
        self.assertEqual(payload.series[0].axis, "left")
        self.assertIsNone(payload.series[0].render_as)

    def test_composed_dual_axis_payload(self) -> None:
        payload = ChartPayload(
            title="Revenue vs Gross Margin",
            chart_type=ChartType.COMPOSED,
            x_key="period",
            unit="$B",
            right_unit="%",
            series=[
                ChartSeries(key="revenue", label="Revenue", axis="left", render_as="bar", unit="$B"),
                ChartSeries(key="gross_margin", label="Gross Margin", axis="right", render_as="line", unit="%"),
            ],
            data=[
                {"period": "FY2023", "revenue": 383.29, "gross_margin": 44.1},
                {"period": "FY2024", "revenue": 391.04, "gross_margin": 46.2},
            ],
        )
        dumped = payload.model_dump(mode="json")
        self.assertEqual(dumped["right_unit"], "%")
        self.assertEqual(dumped["series"][1]["axis"], "right")
        self.assertEqual(dumped["series"][1]["render_as"], "line")


if __name__ == "__main__":
    unittest.main()
