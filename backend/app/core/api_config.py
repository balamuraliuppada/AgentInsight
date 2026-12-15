from pydantic import Field, SecretStr

from app.core.config import Settings


class ApiSettings(Settings):
    jwt_secret: SecretStr = Field(validation_alias="JWT_SECRET", min_length=32)
    cors_origins: str = Field("http://localhost:5173,http://127.0.0.1:5173", validation_alias="CORS_ORIGINS")
    access_minutes: int = Field(15, ge=1, le=60, validation_alias="ACCESS_TOKEN_MINUTES")
    refresh_days: int = Field(7, ge=1, le=30, validation_alias="REFRESH_TOKEN_DAYS")
    max_upload_bytes: int = Field(64 * 1024**2, ge=1024, le=256 * 1024**2, validation_alias="MAX_UPLOAD_BYTES")
