from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

Role = Literal["Administrator", "Investigator", "Reviewer"]
CaseStatus = Literal["Open", "Under Investigation", "Pending Review", "Closed", "Archived"]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Login(Input):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=False)
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=1024)


class Refresh(Input):
    refresh_token: str = Field(min_length=1, max_length=8192)


class UserCreate(Login):
    name: str = Field(min_length=1, max_length=150)
    role: Role
    password: str = Field(min_length=12, max_length=1024)


class UserUpdate(Input):
    name: str | None = Field(None, min_length=1, max_length=150)
    role: Role | None = None
    active: bool | None = None


class CaseCreate(Input):
    title: str = Field(min_length=1, max_length=256)
    description: str = Field("", max_length=10000)
    category: str = Field("", max_length=150)
    city: str = Field("", max_length=150)
    priority: str = Field("Medium", max_length=40)


class CaseUpdate(Input):
    title: str | None = Field(None, min_length=1, max_length=256)
    description: str | None = Field(None, max_length=10000)
    status: CaseStatus | None = None
    category: str | None = Field(None, max_length=150)
    priority: str | None = Field(None, max_length=40)


class Assignment(Input):
    role: Literal["Investigator", "Reviewer"]


class FindingCreate(Input):
    title: str = Field(min_length=1, max_length=256)
    description: str = Field(min_length=1, max_length=10000)
    notes: str = Field("", max_length=10000)
    evidence_ids: list[UUID] = Field(default_factory=list, max_length=200)


class FindingUpdate(Input):
    notes: str = Field(max_length=10000)
    evidence_ids: list[UUID] | None = Field(None, max_length=200)


class Review(Input):
    decision: Literal["approve", "reject"]
    notes: str = Field("", max_length=10000)


class ReportCreate(Input):
    title: str = Field(min_length=1, max_length=256)


class EvidenceFilters(Input):
    limit: int = Field(50, ge=1, le=200)
    offset: int = Field(0, ge=0)
    category: str | None = Field(None, max_length=100)
    device_id: UUID | None = None
    participant_id: UUID | None = None
    application: str | None = Field(None, max_length=150)
    start: datetime | None = None
    end: datetime | None = None
    q: str | None = Field(None, max_length=300)
    order: Literal["asc", "desc"] = "desc"
