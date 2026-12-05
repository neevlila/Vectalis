import statistics
import threading
import time
from collections import defaultdict, deque
from typing import Any

import psutil


class ObservabilityTracker:
    """In-process telemetry for API latency (avg/P95), error rates, 429s, jobs, and resource usage."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._latencies: deque[float] = deque(maxlen=1000)
        self._route_latencies: dict[str, deque[float]] = defaultdict(lambda: deque(maxlen=200))
        self.total_requests = 0
        self.errors_4xx = 0
        self.errors_5xx = 0
        self.rate_limited_429 = 0
        self.jobs_queued = 0
        self.jobs_completed = 0
        self.jobs_failed = 0
        self._started_at = time.time()
        self._process = psutil.Process()

    def record_request(self, path: str, status_code: int, duration_ms: float) -> None:
        clean_path = path.split("?", 1)[0]
        with self._lock:
            self.total_requests += 1
            self._latencies.append(duration_ms)
            self._route_latencies[clean_path].append(duration_ms)
            if status_code == 429:
                self.rate_limited_429 += 1
            if 400 <= status_code < 500:
                self.errors_4xx += 1
            elif status_code >= 500:
                self.errors_5xx += 1

    def record_job_event(self, event: str) -> None:
        with self._lock:
            if event == "queued":
                self.jobs_queued += 1
            elif event == "completed":
                self.jobs_completed += 1
            elif event == "failed":
                self.jobs_failed += 1

    @staticmethod
    def _summary(samples: list[float]) -> dict[str, float]:
        if not samples:
            return {"count": 0, "avg_ms": 0.0, "p95_ms": 0.0}
        ordered = sorted(samples)
        idx = min(len(ordered) - 1, max(0, int(0.95 * len(ordered)) - 1))
        return {
            "count": len(ordered),
            "avg_ms": round(statistics.mean(ordered), 2),
            "p95_ms": round(ordered[idx], 2),
        }

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            overall = self._summary(list(self._latencies))
            top_routes = {
                path: self._summary(list(vals))
                for path, vals in list(self._route_latencies.items())[:15]
            }
            req_total = self.total_requests
            err_5xx = self.errors_5xx
            rl_429 = self.rate_limited_429
            jobs_q = self.jobs_queued
            jobs_ok = self.jobs_completed
            jobs_err = self.jobs_failed

        mem_mb = round(self._process.memory_info().rss / (1024 * 1024), 2)
        cpu_pct = self._process.cpu_percent(interval=None)
        return {
            "uptime_seconds": round(time.time() - self._started_at, 1),
            "total_requests": req_total,
            "errors_5xx": err_5xx,
            "error_rate_pct": round((err_5xx / req_total) * 100, 2) if req_total else 0.0,
            "rate_limited_429": rl_429,
            "latency": overall,
            "routes": top_routes,
            "jobs": {
                "queued": jobs_q,
                "completed": jobs_ok,
                "failed": jobs_err,
            },
            "resources": {
                "memory_rss_mb": mem_mb,
                "cpu_percent": cpu_pct,
            },
        }


observability = ObservabilityTracker()
