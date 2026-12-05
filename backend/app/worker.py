"""
Standalone Zero-Redis Durable Job Lease Reclaimer & Worker Utility.
Run via: `python -m app.worker` inside `backend/`.
Requires Supabase Service Role or local SQLite access; periodically reclaims
expired worker leases on `public.jobs` without Redis or ARQ.
"""

import asyncio
import logging
import signal
import uuid

from app.core.config import get_settings
from app.services.repository import build_repository

logger = logging.getLogger("vectalis.worker")


async def run_lease_reclaimer(poll_interval_seconds: float = 15.0) -> None:
    settings = get_settings()
    repo = build_repository(settings)
    worker_id = f"lease-monitor-{uuid.uuid4().hex[:8]}"
    stop_event = asyncio.Event()

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except NotImplementedError:
            pass

    logger.info("VECTALIS lease monitor started (%s, poll=%ss)", worker_id, poll_interval_seconds)
    try:
        while not stop_event.is_set():
            try:
                reclaimed = await asyncio.to_thread(repo.reclaim_expired_jobs, None)
                if reclaimed:
                    logger.info("Reclaimed %s expired job lease(s).", reclaimed)
            except Exception as exc:
                logger.warning("Lease monitor tick skipped (%s)", type(exc).__name__)
            try:
                await asyncio.wait_for(stop_event.wait(), timeout=poll_interval_seconds)
            except asyncio.TimeoutError:
                continue
    finally:
        logger.info("VECTALIS lease monitor stopped cleanly.")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s [%(name)s] %(message)s")
    asyncio.run(run_lease_reclaimer())
