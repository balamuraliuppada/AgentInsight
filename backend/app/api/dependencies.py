from typing import Annotated

from fastapi import Depends, HTTPException, Query, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.engine import Connection

from app.services.authentication import authenticate

bearer = HTTPBearer(auto_error=False)


def connection(request: Request):
    with request.app.state.engine.begin() as conn:
        yield conn


Conn = Annotated[Connection, Depends(connection, scope="function")]


def current_user(request: Request, conn: Conn, credential: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]):
    if credential is None:
        raise HTTPException(401, "Authentication required", headers={"WWW-Authenticate": "Bearer"})
    return authenticate(conn, credential.credentials, request.app.state.settings)


User = Annotated[dict, Depends(current_user)]


def admin(user: User):
    if user["role"] != "Administrator":
        raise HTTPException(403, "Administrator required")
    return user


Admin = Annotated[dict, Depends(admin)]


def pagination(limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)):
    return limit, offset


Page = Annotated[tuple, Depends(pagination)]
