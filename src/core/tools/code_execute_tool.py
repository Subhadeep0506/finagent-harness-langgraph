import json
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel, Field

from src.config.settings import settings
from src.lib.llm import ModelRouter
from src.lib.sandbox import DaytonaEngine

_CODE_PROMPT = """You write concise, self-contained Python 3 code for financial calculations.
Rules:
- Read upstream data from /tmp/upstream.json (already uploaded) using json.load.
- Do not make network calls or install packages. Standard library (json, math, statistics, decimal, datetime) and pandas/numpy if available are fine.
- Print final numeric results clearly as JSON on stdout."""


class GeneratedPythonCode(BaseModel):
    code: str = Field(..., min_length=1)
    explanation: str = ""


async def _generate_code(
    task: dict[str, Any],
    upstream_results: list[dict[str, Any]],
    active_context: dict[str, Any],
    previous_error: str | None = None,
) -> GeneratedPythonCode:
    parts = [f"Task:\n{json.dumps(task, default=str)}"]
    if upstream_results:
        parts.append(f"Upstream results (also saved at /tmp/upstream.json):\n{json.dumps(upstream_results, default=str)[:5000]}")
    if active_context:
        parts.append(f"Active context:\n{json.dumps(active_context, default=str)}")
    if previous_error:
        parts.append(f"Previous execution failed:\n{previous_error}\nFix the Python code.")

    llm = ModelRouter().call(
        model_name=settings.default_model,
        temperature=0.0,
        max_tokens=2048,
        thinking=False,
    )
    structured_llm = llm.with_structured_output(GeneratedPythonCode)
    return await structured_llm.ainvoke([
        SystemMessage(content=_CODE_PROMPT),
        HumanMessage(content="\n\n".join(parts)),
    ])


def _curate_sandbox_result(
    code: str,
    explanation: str,
    stdout: str,
    stderr: str,
    error: str | None,
    exit_code: int,
    timed_out: bool,
    latency_ms: int,
    sandbox_id: str = "",
) -> dict[str, Any]:
    parsed: Any = None
    stripped = stdout.strip()
    if stripped:
        try:
            parsed = json.loads(stripped)
        except ValueError:
            parsed = stripped

    ok = error is None and not timed_out and exit_code == 0
    summary = (
        explanation or "Executed Python calculation in Daytona sandbox."
        if ok
        else f"Sandbox execution failed (exit={exit_code}, timed_out={timed_out}): {error or stderr[:300]}"
    )
    return {
        "output": {
            "ok": ok,
            "result": parsed,
            "stdout": stripped[:4000],
            "stderr": stderr[:2000],
            "exit_code": exit_code,
            "timed_out": timed_out,
            "error": error,
            "code": code,
            "latency_ms": latency_ms,
            "sandbox_id": sandbox_id,
        },
        "summary": summary,
        "citations": [{"source": "daytona_sandbox", "snippet": summary}],
    }


async def code_execute_tool(
    task: dict[str, Any],
    upstream_results: list[dict[str, Any]],
    active_context: dict[str, Any],
) -> dict[str, Any]:
    provided_code = task.get("code")
    files = {"/tmp/upstream.json": json.dumps(upstream_results, default=str).encode("utf-8")}
    engine = DaytonaEngine()

    if isinstance(provided_code, str) and provided_code.strip():
        res = await engine.execute(provided_code, files=files)
        return _curate_sandbox_result(
            code=provided_code,
            explanation=str(task.get("instructions") or "Executed provided Python code."),
            stdout=res.stdout,
            stderr=res.stderr,
            error=res.error,
            exit_code=res.exit_code,
            timed_out=res.timed_out,
            latency_ms=res.latency_ms,
            sandbox_id=res.sandbox_id,
        )

    last_error: str | None = None
    generated: GeneratedPythonCode | None = None
    res = None
    for _ in range(2):
        generated = await _generate_code(task, upstream_results, active_context, previous_error=last_error)
        res = await engine.execute(generated.code, files=files)
        if res.success:
            break
        last_error = "\n".join(filter(None, [res.error, res.traceback, res.stderr]))[:2000]

    assert generated is not None and res is not None
    return _curate_sandbox_result(
        code=generated.code,
        explanation=generated.explanation,
        stdout=res.stdout,
        stderr=res.stderr,
        error=res.error,
        exit_code=res.exit_code,
        timed_out=res.timed_out,
        latency_ms=res.latency_ms,
        sandbox_id=res.sandbox_id,
    )
