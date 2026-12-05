from fastapi import APIRouter, Depends

from app.api.deps import get_current_user, get_infra, get_repo
from app.schemas.auth import UserProfile
from app.schemas.job import JobRecord
from app.services.infra_service import InfraService
from app.services.repository import DataRepository

router = APIRouter(prefix="/api/v1/jobs", tags=["jobs"])


@router.get("", response_model=list[JobRecord])
async def list_jobs(
    limit: int = 20,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    infra: InfraService = Depends(get_infra),
) -> list[JobRecord]:
    await infra.enforce_rate_limit("job", f"user:{user.id}", local_only=True)
    return repo.list_jobs(user.id, limit=limit)


@router.get("/{job_id}", response_model=JobRecord)
async def get_job(
    job_id: str,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    infra: InfraService = Depends(get_infra),
) -> JobRecord:
    await infra.enforce_rate_limit("job", f"user:{user.id}", local_only=True)
    return repo.get_job(user.id, job_id)


@router.post("/{job_id}/cancel", response_model=JobRecord)
async def cancel_job(
    job_id: str,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    infra: InfraService = Depends(get_infra),
) -> JobRecord:
    await infra.enforce_rate_limit("job", f"user:{user.id}", local_only=True)
    return repo.cancel_job(user.id, job_id)
