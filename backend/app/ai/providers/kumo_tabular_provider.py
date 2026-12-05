from dataclasses import dataclass, field
from typing import Any, Literal

import httpx

from app.ai.types import TaskType
from app.core.config import Settings

DISALLOWED_AGGREGATION_TASKS = {"sum", "avg", "count", "min", "max", "median", "kpi", "aggregation"}


@dataclass
class PredictiveExperimentResult:
    supported: bool
    task_kind: str
    target_column: str
    predictions: list[dict[str, Any]] = field(default_factory=list)
    metrics: dict[str, float] = field(default_factory=dict)
    reason: str | None = None


class KumoTabularProvider:
    """
    Optional Kumo Tabular provider for predictive ML experiments (classification, regression, forecasting).
    Never used for ordinary BI aggregations or deterministic metrics.
    Note: Kumo Relational is deferred until multi-table dataset relationships are implemented.
    """

    provider_id = "kumo_tabular"
    model_name = "kumo-tabular"
    supported_tasks: list[TaskType] = ["predictive_ml"]

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def is_available(self) -> bool:
        return self.settings.kumo_tabular_configured

    async def run_predictive_experiment(
        self,
        task_kind: Literal["classification", "regression", "forecasting"],
        target_column: str,
        sample_rows: list[dict[str, Any]],
    ) -> PredictiveExperimentResult:
        if task_kind.lower() in DISALLOWED_AGGREGATION_TASKS:
            return PredictiveExperimentResult(
                supported=False,
                task_kind=task_kind,
                target_column=target_column,
                reason="kumo_refused_deterministic_aggregation",
            )
        if not self.is_available():
            return PredictiveExperimentResult(
                supported=False,
                task_kind=task_kind,
                target_column=target_column,
                reason="disabled",
            )

        headers = {
            "Authorization": f"Bearer {self.settings.KUMO_API_KEY.strip()}",
            "Content-Type": "application/json",
        }
        payload = {
            "task": task_kind,
            "target_column": target_column,
            "rows": sample_rows[:500],
        }
        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.post(self.settings.KUMO_API_URL, headers=headers, json=payload)
            if resp.status_code >= 400:
                return PredictiveExperimentResult(
                    supported=False,
                    task_kind=task_kind,
                    target_column=target_column,
                    reason=f"http_{resp.status_code}",
                )
            data = resp.json()
            return PredictiveExperimentResult(
                supported=True,
                task_kind=task_kind,
                target_column=target_column,
                predictions=data.get("predictions", []),
                metrics=data.get("metrics", {}),
            )
        except (httpx.TimeoutException, httpx.HTTPError, ValueError) as exc:
            return PredictiveExperimentResult(
                supported=False,
                task_kind=task_kind,
                target_column=target_column,
                reason=type(exc).__name__,
            )
