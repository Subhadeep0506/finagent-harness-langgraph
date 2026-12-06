from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str = ""
    gemini_api_key: str = ""
    google_api_key: str = ""
    langsmith_api_key: str = ""
    langsmith_tracing: bool = False
    default_model: str = "gemini-2.5-flash"
    reasoning_model: str = "gemini-2.5-pro"

    storage_dir: str = ".storage"
    checkpoint_db_path: str = ".storage/langgraph/checkpoints.sqlite"
    memory_db_path: str = ".storage/langgraph/memory.sqlite"
    qdrant_path: str = ".storage/qdrant"
    mem0_dir: str = ".storage/mem0"
    cache_collection_name: str = "finqa_semantic_cache"
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    embedding_dims: int = 384
    cache_similarity_threshold: float = 0.85

    daytona_api_key: str = ""
    daytona_target: str = ""
    daytona_region: str = ""
    daytona_timeout: float = 30.0

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
