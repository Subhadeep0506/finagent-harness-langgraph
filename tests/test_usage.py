import asyncio
import unittest

from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, LLMResult

from src.lib.usage import TurnUsageCallbackHandler, estimate_cost_usd, merge_usage


class TestUsageTracker(unittest.TestCase):
    def test_estimate_cost_usd_models(self) -> None:
        flash = estimate_cost_usd("gemini-2.5-flash", 1_000_000, 1_000_000)
        self.assertAlmostEqual(flash, 2.80, places=5)

        pro = estimate_cost_usd("gemini-2.5-pro", 1_000_000, 1_000_000)
        self.assertAlmostEqual(pro, 11.25, places=5)

        prefixed = estimate_cost_usd("models/gemini-2.5-flash-001", 100_000, 0)
        self.assertAlmostEqual(prefixed, 0.03, places=5)

    def test_callback_accumulates_and_merges_across_resume(self) -> None:
        cb1 = TurnUsageCallbackHandler()
        msg1 = AIMessage(
            content="part 1",
            usage_metadata={
                "input_tokens": 1000,
                "output_tokens": 200,
                "total_tokens": 1200,
                "output_token_details": {"reasoning": 50},
            },
            response_metadata={"model_name": "gemini-2.5-flash"},
        )
        res1 = LLMResult(generations=[[ChatGeneration(message=msg1)]])
        asyncio.run(cb1.on_llm_end(res1))

        cb2 = TurnUsageCallbackHandler()
        msg2 = AIMessage(
            content="part 2",
            usage_metadata={
                "input_tokens": 2000,
                "output_tokens": 500,
                "total_tokens": 2500,
            },
            response_metadata={"model_name": "gemini-2.5-pro"},
        )
        res2 = LLMResult(generations=[[ChatGeneration(message=msg2)]])
        asyncio.run(cb2.on_llm_end(res2))

        merged = merge_usage(cb1.summary(), cb2.summary())
        self.assertEqual(merged.input_tokens, 3000)
        self.assertEqual(merged.output_tokens, 700)
        self.assertEqual(merged.thinking_tokens, 50)
        self.assertEqual(merged.total_tokens, 3700)
        self.assertGreater(merged.estimated_cost_usd, 0)
        self.assertEqual(set(merged.by_model.keys()), {"gemini-2.5-flash", "gemini-2.5-pro"})


if __name__ == "__main__":
    unittest.main()
