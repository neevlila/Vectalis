from fastapi import APIRouter, Depends, File, Form, UploadFile

from app.ai.orchestrator import AIOrchestrator
from app.ai.types import TelemetrySummary
from app.api.deps import (
    get_current_user,
    get_infra,
    get_orchestrator,
    get_repo,
    get_storage,
    parquet_bytes_to_df,
)
from app.api.routes_datasets import _working_path
from app.engines.analytics_engine import compute_dashboard_payload, compute_dataset_insights
from app.schemas.ai import (
    AIMessageRecord,
    AskAIRequest,
    AskAIResponse,
    BenchmarkRequest,
    BenchmarkResponse,
    DocumentParseResponse,
    VisualAnalysisResponse,
)
from app.schemas.auth import UserProfile
from app.services.infra_service import InfraService
from app.services.repository import DataRepository
from app.services.storage_service import ObjectStorage

router = APIRouter(prefix="/api/v1/ai", tags=["ai"])


@router.get("/telemetry", response_model=TelemetrySummary)
def get_ai_telemetry(
    user: UserProfile = Depends(get_current_user),
    orchestrator: AIOrchestrator = Depends(get_orchestrator),
) -> TelemetrySummary:
    return orchestrator.get_telemetry()


@router.get("/conversations/{dashboard_id}", response_model=list[AIMessageRecord])
def get_conversation(
    dashboard_id: str,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
) -> list[AIMessageRecord]:
    repo.get_dashboard(user.id, dashboard_id)
    return repo.list_ai_messages(user.id, dashboard_id)


@router.post("/ask", response_model=AskAIResponse)
async def ask_ai(
    payload: AskAIRequest,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
    orchestrator: AIOrchestrator = Depends(get_orchestrator),
    infra: InfraService = Depends(get_infra),
) -> AskAIResponse:
    await infra.enforce_rate_limit("ai", f"user:{user.id}", repo=repo)
    dash = repo.get_dashboard(user.id, payload.dashboard_id)
    ds_meta, raw_path = repo.get_dataset(user.id, dash.dataset_id)
    w_path = _working_path(raw_path)
    pq_bytes = infra.get_cached_parquet(user.id, w_path)
    if pq_bytes is None:
        pq_bytes = storage.get_bytes(w_path)
        infra.set_cached_parquet(user.id, w_path, pq_bytes)
    df = parquet_bytes_to_df(pq_bytes)

    current_data = compute_dashboard_payload(df, ds_meta.columns, dash.spec)
    insights = compute_dataset_insights(ds_meta.id, df, ds_meta.columns)
    history = [
        {"role": m.role, "content": m.content}
        for m in repo.list_ai_messages(user.id, dash.id)
    ]

    result = await orchestrator.answer_or_edit(
        question=payload.question,
        columns=ds_meta.columns,
        current_spec=dash.spec,
        payload=current_data,
        insights=insights,
        history=history,
    )

    updated_spec = result.get("updated_spec")
    updated_data = None
    dashboard_updated = False

    if result["intent"] == "modify_dashboard" and updated_spec is not None:
        repo.update_dashboard(
            user_id=user.id,
            dashboard_id=dash.id,
            title=updated_spec.title,
            description=updated_spec.description,
            spec=updated_spec,
            change_summary=f"AI edit: {payload.question[:120]}",
        )
        await infra.invalidate_dashboard(user.id, dash.id)
        updated_data = compute_dashboard_payload(df, ds_meta.columns, updated_spec)
        dashboard_updated = True

    messages = repo.append_ai_messages(
        user_id=user.id,
        dashboard_id=dash.id,
        dataset_id=ds_meta.id,
        user_msg=payload.question,
        assistant_msg=result["answer"],
        metadata={
            "intent": result["intent"],
            "dashboard_updated": dashboard_updated,
            "ai_provider": result["ai_provider"],
            "embedded_by_nvidia": result.get("embedded_by_nvidia", False),
            "reranked_by_nvidia": result.get("reranked_by_nvidia", False),
        },
    )

    return AskAIResponse(
        answer=result["answer"],
        intent=result["intent"],
        dashboard_updated=dashboard_updated,
        updated_spec=updated_spec if dashboard_updated else None,
        updated_data=updated_data,
        supporting_facts=result.get("supporting_facts", []),
        ai_provider=result["ai_provider"],
        embedded_by_nvidia=result.get("embedded_by_nvidia", False),
        reranked_by_nvidia=result.get("reranked_by_nvidia", False),
        messages=messages,
    )


@router.post("/benchmark", response_model=BenchmarkResponse)
async def benchmark_reasoning_models(
    payload: BenchmarkRequest,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    orchestrator: AIOrchestrator = Depends(get_orchestrator),
    infra: InfraService = Depends(get_infra),
) -> BenchmarkResponse:
    await infra.enforce_rate_limit("ai", f"user:{user.id}", limit_override=10, repo=repo)
    ds_meta, _ = repo.get_dataset(user.id, payload.dataset_id)
    results = await orchestrator.benchmark_reasoning(payload.prompt, ds_meta.columns, ds_meta.quality)
    return BenchmarkResponse(dataset_id=ds_meta.id, results=results)


@router.post("/analyze-image", response_model=VisualAnalysisResponse)
async def analyze_visual_report(
    file: UploadFile = File(...),
    question: str = Form(default="Summarize the key trends, peaks, and anomalies visible in this chart."),
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    orchestrator: AIOrchestrator = Depends(get_orchestrator),
    infra: InfraService = Depends(get_infra),
) -> VisualAnalysisResponse:
    await infra.enforce_rate_limit("ai", f"user:{user.id}", limit_override=15, repo=repo)
    content = await file.read()
    res = await orchestrator.analyze_visual_image(
        image_bytes=content,
        mime_type=file.content_type or "image/png",
        question=question,
    )
    return VisualAnalysisResponse(**res)


@router.post("/parse-document", response_model=DocumentParseResponse)
async def parse_uploaded_document(
    file: UploadFile = File(...),
    instruction: str = Form(default="Extract structured tables and metrics as JSON."),
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    orchestrator: AIOrchestrator = Depends(get_orchestrator),
    infra: InfraService = Depends(get_infra),
) -> DocumentParseResponse:
    await infra.enforce_rate_limit("ai", f"user:{user.id}", limit_override=15, repo=repo)
    content = await file.read()
    res = await orchestrator.parse_document(
        document_bytes=content,
        mime_type=file.content_type or "application/pdf",
        instruction=instruction,
    )
    return DocumentParseResponse(
        content=res.content,
        provider=res.provider,
        model=res.model,
        parsed_by_nvidia=res.parsed_by_nvidia,
        reason=res.reason,
    )
