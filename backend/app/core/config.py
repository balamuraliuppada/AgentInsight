from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL

BACKEND = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND / ".env", extra="ignore")

    host: str = Field("127.0.0.1", validation_alias="PGHOST")
    port: int = Field(55432, validation_alias="PGPORT")
    database: str = Field("agentinsight", validation_alias="PGDATABASE")
    user: str = Field("agentinsight", validation_alias="PGUSER")
    password: SecretStr = Field(validation_alias="PGPASSWORD", min_length=1)
    storage_dir: Path = Field(Path(".local-storage"), validation_alias="AGENTINSIGHT_STORAGE_DIR")

    @property
    def database_url(self) -> URL:
        return URL.create(
            "postgresql+psycopg", self.user, self.password.get_secret_value(),
            self.host, self.port, self.database,
        )

    @property
    def storage_path(self) -> Path:
        return BACKEND / self.storage_dir
