import os
from dotenv import load_dotenv
from langchain_google_genai import ChatGoogleGenerativeAI

load_dotenv()

_THINKING_BUDGETS: dict[str, int] = {
    "low": 1024,
    "medium": 4096,
    "high": 8192,
}


class ModelRouter:
    def call(
        self,
        model_name: str,
        temperature: float = 0.0,
        max_tokens: int = 2048,
        thinking: bool = False,
        thinking_complexity: str | None = None,
    ) -> ChatGoogleGenerativeAI:
        api_key = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")
        kwargs: dict = {
            "model": model_name,
            "max_tokens": max_tokens,
            "api_key": api_key,
            "temperature": temperature,
            "top_p": 1.0,
        }
        if thinking:
            kwargs["thinking_budget"] = _THINKING_BUDGETS.get(thinking_complexity or "medium", 4096)
        else:
            kwargs["thinking_budget"] = 0
        return ChatGoogleGenerativeAI(**kwargs)
