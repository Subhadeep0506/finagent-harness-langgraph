from abc import ABC, abstractmethod
from typing import Any

from pydantic import BaseModel, Field


class SandboxConfig(BaseModel):
    timeout: float = 30.0
    language: str = "python"
    env: dict[str, str] = Field(default_factory=dict)
    labels: dict[str, str] = Field(default_factory=dict)


class SandboxResult(BaseModel):
    sandbox_id: str = ""
    stdout: str = ""
    stderr: str = ""
    result: Any = None
    outputs: list[dict[str, Any]] = Field(default_factory=list)
    artifacts: dict[str, bytes] = Field(default_factory=dict)
    exit_code: int = 0
    error: str | None = None
    traceback: str | None = None
    timed_out: bool = False
    latency_ms: int = 0

    @property
    def success(self) -> bool:
        return self.error is None and not self.timed_out and self.exit_code == 0


class BaseSandboxEngine(ABC):
    def __init__(self, config: SandboxConfig | dict[str, Any] | None = None) -> None:
        if isinstance(config, dict):
            self.config: SandboxConfig = SandboxConfig(**config)
        elif config is None:
            self.config = SandboxConfig()
        else:
            self.config = config
        self._sandbox: Any = None

    @property
    def id(self) -> str | None:
        return getattr(self._sandbox, "id", None) if self._sandbox is not None else None

    async def __aenter__(self) -> "BaseSandboxEngine":
        return self

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        await self.close()

    @abstractmethod
    async def execute(
        self,
        code: str,
        *,
        files: dict[str, str | bytes] | None = None,
        output_files: list[str] | None = None,
        timeout: float | None = None,
        env: dict[str, str] | None = None,
    ) -> SandboxResult:
        raise NotImplementedError

    @abstractmethod
    async def exec_command(
        self,
        command: str,
        *,
        timeout: float | None = None,
        cwd: str | None = None,
        env: dict[str, str] | None = None,
    ) -> SandboxResult:
        raise NotImplementedError

    @abstractmethod
    async def upload_file(self, source: str | bytes, remote_path: str) -> None:
        raise NotImplementedError

    @abstractmethod
    async def download_file(
        self,
        remote_path: str,
        local_path: str | None = None,
    ) -> bytes:
        raise NotImplementedError

    @abstractmethod
    async def close(self) -> None:
        raise NotImplementedError
