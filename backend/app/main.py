from contextlib import asynccontextmanager
import logging
from typing import Callable

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from starlette.middleware.cors import CORSMiddleware

from app.api import auth, cases, evidence, findings, uploads
from app.core.api_config import ApiSettings
from app.db.session import database_engine


class RequestLimit:
    """Bound multipart input before Starlette spools the upload."""
    def __init__(self, app: Callable, limit: int):
        self.app, self.limit = app, limit

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope["path"].endswith("/uploads") or scope["method"] != "POST":
            return await self.app(scope, receive, send)
        length = dict(scope["headers"]).get(b"content-length")
        # Requiring Content-Length preserves the bound before parsing or allocating a spool.
        if length is None or not length.isdigit():
            return await JSONResponse({"detail": "Content-Length required"}, 411)(scope, receive, send)
        if len(length) > 12 or int(length) > self.limit:
            return await JSONResponse({"detail": "Upload exceeds request size limit"}, 413)(scope, receive, send)
        received = 0

        async def bounded_receive():
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > self.limit:
                raise HTTPException(413, "Upload exceeds request size limit")
            return message

        return await self.app(scope, bounded_receive, send)


def create_app(settings=None, engine=None):
    config = settings or ApiSettings()
    database = engine or database_engine(config)

    @asynccontextmanager
    async def lifespan(_):
        yield
        if engine is None:
            database.dispose()

    application = FastAPI(title="AgentInsight API", version="1.0.0", lifespan=lifespan)
    application.state.settings = config
    application.state.engine = database
    application.add_middleware(RequestLimit, limit=config.max_upload_bytes + 1024**2)
    application.add_middleware(CORSMiddleware,
        allow_origins=[origin.strip() for origin in config.cors_origins.split(",") if origin.strip()],
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Content-SHA256"])

    @application.exception_handler(IntegrityError)
    async def integrity_error(_: Request, exc: IntegrityError):
        return JSONResponse({"detail": "Operation conflicts with existing records"}, status_code=409)

    @application.exception_handler(RequestValidationError)
    async def input_error(_: Request, exc: RequestValidationError):
        return JSONResponse({"detail": [{"location": error["loc"], "type": error["type"],
                                         "message": error["msg"]} for error in exc.errors()]}, status_code=422)

    @application.exception_handler(SQLAlchemyError)
    async def database_error(_: Request, exc: SQLAlchemyError):
        logging.getLogger("agentinsight").warning("Database operation failed (%s)", type(exc).__name__)
        return JSONResponse({"detail": "Database operation unavailable"}, status_code=503)

    @application.get("/api/v1/health", tags=["health"])
    def health():
        return {"status": "ok"}

    @application.get("/api/v1/ready", tags=["health"])
    def ready():
        try:
            with database.connect() as conn:
                version = conn.scalar(text("SELECT version_num FROM alembic_version"))
                vector = conn.scalar(text("SELECT extversion FROM pg_extension WHERE extname='vector'"))
                if version == "0002" and vector:
                    return {"status": "ready", "migration": version, "pgvector": vector}
        except SQLAlchemyError:
            pass
        return JSONResponse({"status": "unavailable"}, status_code=503)

    for router in (auth.router, cases.router, evidence.router, findings.router, uploads.router):
        application.include_router(router, prefix="/api/v1")
    return application
