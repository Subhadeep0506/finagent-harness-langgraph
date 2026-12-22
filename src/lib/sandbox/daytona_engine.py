from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import os
import time
from pathlib import Path
from typing import Any

from daytona import AsyncDaytona, DaytonaConfig
from daytona.v2 import AsyncSandbox, InterpreterResult, ProcessResult
from daytona.v2.errors import ClientTimeoutError, ProcessExecutionTimeoutError
from dotenv import load_dotenv

from src.config.settings import settings
from src.lib.sandbox.base import BaseSandboxEngine, SandboxConfig, SandboxResult

load_dotenv()


class DaytonaEngineConfig(SandboxConfig):
    api_key: str | None = None
    target: str | None = None
    region: str | None = None
    image: str | None = None
    wait_seconds: int = 60


class DaytonaEngine(BaseSandboxEngine):
    def __init__(self, config: DaytonaEngineConfig | dict[str, Any] | None = None) -> None:
        if isinstance(config, dict):
            resolved = DaytonaEngineConfig(**config)
        elif config is None:
            resolved = DaytonaEngineConfig(timeout=settings.daytona_timeout)
        else:
            resolved = config
        super().__init__(resolved)
        self.config: DaytonaEngineConfig = resolved
        self._client: AsyncDaytona | None = None
        self._in_context = False

    async def __aenter__(self) -> "DaytonaEngine":
        self._in_context = True
        self._ensure_client()
        return self

    def _ensure_client(self) -> AsyncDaytona:
        if self._client is not None:
            return self._client
        api_key = (
            self.config.api_key
            or settings.daytona_api_key
            or os.environ.get("DAYTONA_API_KEY")
        )
        target = self.config.target or settings.daytona_target or None
        self._client = AsyncDaytona(DaytonaConfig(api_key=api_key, target=target))
        return self._client

    async def _create_sandbox(self) -> AsyncSandbox:
        client = self._ensure_client()
        region = self.config.region or settings.daytona_region or None
        return await client.v2.create(
            self.config.image,
            env=self.config.env or None,
            labels=self.config.labels or None,
            region=region,
            wait_seconds=self.config.wait_seconds,
        )

    async def _ensure_sandbox(self) -> AsyncSandbox:
        if self._sandbox is None:
            self._sandbox = await self._create_sandbox()
        return self._sandbox

    async def _upload_to_sandbox(
        self,
        sandbox: AsyncSandbox,
        source: str | bytes,
        remote_path: str,
    ) -> None:
        if isinstance(source, bytes):
            await sandbox.fs.write_bytes(remote_path, source)
            return
        if len(source) <= 255 and "\n" not in source:
            candidate = Path(source)
            if candidate.exists() and candidate.is_file():
                await sandbox.fs.upload_file(candidate, remote_path)
                return
        await sandbox.fs.write_bytes(remote_path, source.encode("utf-8"))

    async def _download_from_sandbox(
        self,
        sandbox: AsyncSandbox,
        remote_path: str,
        local_path: str | None = None,
    ) -> bytes:
        if local_path is not None:
            dest = Path(local_path)
            dest.parent.mkdir(parents=True, exist_ok=True)
            await sandbox.fs.download_file(remote_path, dest)
            return dest.read_bytes()
        return await sandbox.fs.read_bytes(remote_path)

    def _map_interpreter_result(
        self,
        sandbox_id: str,
        res: InterpreterResult,
        artifacts: dict[str, bytes],
        latency_ms: int,
    ) -> SandboxResult:
        outputs: list[dict[str, Any]] = []
        main_result: Any = None

        for out in res.results:
            entry: dict[str, Any] = {
                "is_main_result": out.is_main_result,
                "text": out.text,
                "json": out.json,
                "html": out.html,
                "png": out.png,
                "svg": out.svg,
            }
            outputs.append({k: v for k, v in entry.items() if v is not None})
            if out.is_main_result:
                main_result = out.json if out.json is not None else out.text

        if main_result is None and res.logs.stdout:
            main_result = res.logs.stdout.strip()

        timed_out = res.process.reason == "timed_out"
        exit_code = res.process.exit_code if res.process.exit_code is not None else 0
        error_msg: str | None = None
        tb_str: str | None = None

        if res.error is not None:
            error_msg = f"{res.error.name}: {res.error.value}"
            tb_str = "\n".join(res.error.traceback) if res.error.traceback else None
            if exit_code == 0:
                exit_code = 1

        if timed_out and error_msg is None:
            error_msg = "Execution timed out"
            if exit_code == 0:
                exit_code = 124

        return SandboxResult(
            sandbox_id=sandbox_id,
            stdout=res.logs.stdout,
            stderr=res.logs.stderr,
            result=main_result,
            outputs=outputs,
            artifacts=artifacts,
            exit_code=exit_code,
            error=error_msg,
            traceback=tb_str,
            timed_out=timed_out,
            latency_ms=latency_ms,
        )

    def _map_process_result(
        self,
        sandbox_id: str,
        res: ProcessResult,
        latency_ms: int,
    ) -> SandboxResult:
        timed_out = res.reason == "timed_out"
        exit_code = res.exit_code if res.exit_code is not None else (124 if timed_out else 0)
        error_msg = "Command timed out" if timed_out else (
            res.stderr.strip() or f"Exited with code {exit_code}" if exit_code != 0 else None
        )
        return SandboxResult(
            sandbox_id=sandbox_id,
            stdout=res.stdout,
            stderr=res.stderr,
            result=res.stdout.strip() or res.output.strip() or None,
            exit_code=exit_code,
            error=error_msg,
            timed_out=timed_out,
            latency_ms=latency_ms,
        )

    @asynccontextmanager
    async def _acquire_sandbox(self) -> AsyncIterator[AsyncSandbox]:
        ephemeral = self._sandbox is None
        sandbox: AsyncSandbox | None = None
        try:
            sandbox = await self._create_sandbox() if ephemeral else self._sandbox
            assert sandbox is not None
            yield sandbox
        finally:
            if ephemeral:
                try:
                    if sandbox is not None:
                        await sandbox.delete()
                finally:
                    if not self._in_context and self._client is not None:
                        await self._client.close()
                        self._client = None

    async def execute(
        self,
        code: str,
        *,
        files: dict[str, str | bytes] | None = None,
        output_files: list[str] | None = None,
        timeout: float | None = None,
        env: dict[str, str] | None = None,
    ) -> SandboxResult:
        started = time.perf_counter()
        effective_timeout = timeout if timeout is not None else self.config.timeout
        artifacts: dict[str, bytes] = {}
        sandbox_id = ""

        async with self._acquire_sandbox() as sandbox:
            sandbox_id = sandbox.id
            try:
                if files:
                    for remote_path, source in files.items():
                        await self._upload_to_sandbox(sandbox, source, remote_path)

                res = await sandbox.run_code(
                    code,
                    language=self.config.language,
                    timeout=effective_timeout,
                    env=env,
                )

                if output_files:
                    for remote_path in output_files:
                        artifacts[remote_path] = await self._download_from_sandbox(sandbox, remote_path)

                latency_ms = int((time.perf_counter() - started) * 1000)
                return self._map_interpreter_result(sandbox_id, res, artifacts, latency_ms)
            except (ClientTimeoutError, ProcessExecutionTimeoutError, TimeoutError) as exc:
                latency_ms = int((time.perf_counter() - started) * 1000)
                return SandboxResult(
                    sandbox_id=sandbox_id,
                    error=str(exc) or "Execution timed out",
                    exit_code=124,
                    timed_out=True,
                    latency_ms=latency_ms,
                )

    async def exec_command(
        self,
        command: str,
        *,
        timeout: float | None = None,
        cwd: str | None = None,
        env: dict[str, str] | None = None,
    ) -> SandboxResult:
        started = time.perf_counter()
        effective_timeout = timeout if timeout is not None else self.config.timeout
        sandbox_id = ""

        async with self._acquire_sandbox() as sandbox:
            sandbox_id = sandbox.id
            try:
                res = await sandbox.exec(
                    command,
                    cwd=cwd,
                    env=env,
                    execution_timeout=effective_timeout,
                )
                latency_ms = int((time.perf_counter() - started) * 1000)
                return self._map_process_result(sandbox_id, res, latency_ms)
            except (ClientTimeoutError, ProcessExecutionTimeoutError, TimeoutError) as exc:
                latency_ms = int((time.perf_counter() - started) * 1000)
                return SandboxResult(
                    sandbox_id=sandbox_id,
                    error=str(exc) or "Command timed out",
                    exit_code=124,
                    timed_out=True,
                    latency_ms=latency_ms,
                )

    async def upload_file(self, source: str | bytes, remote_path: str) -> None:
        sandbox = await self._ensure_sandbox()
        await self._upload_to_sandbox(sandbox, source, remote_path)

    async def download_file(
        self,
        remote_path: str,
        local_path: str | None = None,
    ) -> bytes:
        sandbox = await self._ensure_sandbox()
        return await self._download_from_sandbox(sandbox, remote_path, local_path)

    async def close(self) -> None:
        self._in_context = False
        try:
            if self._sandbox is not None:
                await self._sandbox.delete()
                self._sandbox = None
        finally:
            if self._client is not None:
                await self._client.close()
                self._client = None
