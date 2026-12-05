from datetime import datetime
from typing import Literal
from pydantic import BaseModel, EmailStr, Field


class SignupRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(default="", max_length=120)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class UserProfile(BaseModel):
    id: str
    email: EmailStr
    full_name: str = ""
    avatar_url: str = ""
    theme: Literal["dark", "light"] = "dark"
    allow_dataset_deletion: bool = True
    created_at: datetime


class ProfileUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, max_length=120)
    theme: Literal["dark", "light"] | None = None
    allow_dataset_deletion: bool | None = None


class AuthResponse(BaseModel):
    access_token: str = ""
    refresh_token: str | None = None
    token_type: str = "bearer"
    requires_email_confirmation: bool = False
    message: str | None = None
    user: UserProfile


class RefreshTokenRequest(BaseModel):
    refresh_token: str = Field(min_length=1)
