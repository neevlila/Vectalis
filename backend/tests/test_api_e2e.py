import io
import zipfile
from pathlib import Path

import openpyxl
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import app


@pytest.fixture
def client(tmp_path: Path):
    test_settings = Settings(
        APP_ENV="test",
        LOCAL_DATA_DIR=str(tmp_path),
        LOCAL_JWT_SECRET="test-only-jwt-secret-key-at-least-32-chars",
        GEMINI_API_KEY="",
        NVIDIA_RERANK_ENABLED=False,
        SUPABASE_URL="",
    )
    app.dependency_overrides[get_settings] = lambda: test_settings
    # Reset cached singletons cleanly by overriding repository and storage deps
    from app.api import deps
    from app.services.repository import LocalSQLiteRepository
    from app.services.storage_service import LocalObjectStorage

    repo = LocalSQLiteRepository(test_settings)
    storage = LocalObjectStorage(test_settings.data_path)
    app.dependency_overrides[deps.get_repo] = lambda: repo
    app.dependency_overrides[deps.get_storage] = lambda: storage

    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def test_full_user_journey_and_isolation(client: TestClient):
    # 1. Health & capabilities
    assert client.get("/health").status_code == 200
    caps = client.get("/api/v1/system/capabilities").json()
    assert caps["storage_mode"] == "local_sqlite"

    # 2. Signup User A & User B
    r_a = client.post(
        "/api/v1/auth/signup",
        json={"email": "alice@example.com", "password": "Password123!", "full_name": "Alice"},
    )
    assert r_a.status_code == 201
    token_a = r_a.json()["access_token"]
    headers_a = {"Authorization": f"Bearer {token_a}"}

    r_b = client.post(
        "/api/v1/auth/signup",
        json={"email": "bob@example.com", "password": "Password123!", "full_name": "Bob"},
    )
    assert r_b.status_code == 201
    headers_b = {"Authorization": f"Bearer {r_b.json()['access_token']}"}

    # 3. Upload CSV dataset as Alice
    csv_bytes = (
        b"date,region,product,revenue,profit\n"
        b"2025-01-10,West,Alpha,1000,300\n"
        b"2025-01-10,West,Alpha,1000,300\n"
        b"2025-02-15,East,Beta,2500,900\n"
    )
    up = client.post(
        "/api/v1/datasets/upload",
        headers=headers_a,
        files={"file": ("sales_2025.csv", csv_bytes, "text/csv")},
    )
    assert up.status_code == 201
    ds = up.json()
    ds_id = ds["id"]
    assert ds["row_count"] == 3
    assert ds["quality"]["duplicate_rows"] == 1

    # 4. Cross-user isolation: Bob cannot read Alice's dataset
    assert client.get(f"/api/v1/datasets/{ds_id}", headers=headers_b).status_code == 404

    # 5. Clean duplicates then revert to raw
    cleaned = client.post(
        f"/api/v1/datasets/{ds_id}/clean",
        headers=headers_a,
        json={"action": "drop_duplicates"},
    )
    assert cleaned.status_code == 200
    assert cleaned.json()["row_count"] == 2

    reverted = client.post(
        f"/api/v1/datasets/{ds_id}/clean",
        headers=headers_a,
        json={"action": "revert_to_raw"},
    )
    assert reverted.status_code == 200
    assert reverted.json()["row_count"] == 3

    # Clean again for accurate totals (1000 + 2500 = 3500)
    client.post(f"/api/v1/datasets/{ds_id}/clean", headers=headers_a, json={"action": "drop_duplicates"})

    # 6. Generate dashboard via natural language
    gen = client.post(
        "/api/v1/dashboards/generate",
        headers=headers_a,
        json={"dataset_id": ds_id, "prompt": "Show total revenue, profit, monthly trend and regional performance"},
    )
    assert gen.status_code == 201
    dash_id = gen.json()["dashboard"]["id"]
    rev_kpi = next(k for k in gen.json()["data"]["kpis"] if "revenue" in k["column"].lower())
    assert rev_kpi["value"] == pytest.approx(3500.0)

    # 7. Filter query
    q_res = client.post(
        f"/api/v1/dashboards/{dash_id}/query",
        headers=headers_a,
        json={"filters": [{"column": "region", "operator": "in", "values": ["East"]}]},
    )
    assert q_res.status_code == 200
    east_kpi = next(k for k in q_res.json()["data"]["kpis"] if "revenue" in k["column"].lower())
    assert east_kpi["value"] == pytest.approx(2500.0)

    # 8. AI Q&A & conversational modification
    ai_qa = client.post(
        "/api/v1/ai/ask",
        headers=headers_a,
        json={"dashboard_id": dash_id, "question": "What is my total revenue?"},
    )
    assert ai_qa.status_code == 200
    assert "$3,500.00" in ai_qa.json()["answer"]

    ai_edit = client.post(
        "/api/v1/ai/ask",
        headers=headers_a,
        json={"dashboard_id": dash_id, "question": "Add a KPI for average profit"},
    )
    assert ai_edit.status_code == 200
    assert ai_edit.json()["dashboard_updated"] is True

    # 9. Cross-user dashboard isolation
    assert client.get(f"/api/v1/dashboards/{dash_id}", headers=headers_b).status_code == 404

    # 10. Export PDF, XLSX, CSV and verify contents against dashboard numbers
    for fmt in ("pdf", "xlsx", "csv"):
        exp = client.post(
            "/api/v1/reports/export",
            headers=headers_a,
            json={"dashboard_id": dash_id, "export_format": fmt},
        )
        assert exp.status_code == 201
        rep_id = exp.json()["id"]
        dl = client.get(f"/api/v1/reports/{rep_id}/download", headers=headers_a)
        assert dl.status_code == 200
        if fmt == "pdf":
            assert dl.content.startswith(b"%PDF")
        elif fmt == "csv":
            assert "$3,500.00" in dl.text
        elif fmt == "xlsx":
            wb = openpyxl.load_workbook(io.BytesIO(dl.content))
            ws = wb["Executive Summary"]
            values_flat = [str(cell.value) for row in ws.iter_rows() for cell in row if cell.value is not None]
            assert any("3,500" in v for v in values_flat)

    # 11. Switch a chart to scatter and histogram via PATCH; verify it persists and never self-deletes
    dash_curr = client.get(f"/api/v1/dashboards/{dash_id}", headers=headers_a).json()["dashboard"]
    spec_dict = dash_curr["spec"]
    orig_chart_count = len(spec_dict["charts"])
    assert orig_chart_count >= 1
    spec_dict["charts"][0]["chart_type"] = "scatter"
    patch_scatter = client.patch(
        f"/api/v1/dashboards/{dash_id}",
        headers=headers_a,
        json={"spec": spec_dict, "change_summary": "Switch to scatter"},
    )
    assert patch_scatter.status_code == 200
    assert len(patch_scatter.json()["data"]["charts"]) == orig_chart_count
    assert patch_scatter.json()["data"]["charts"][0]["chart_type"] == "scatter"

    spec_dict["charts"][0]["chart_type"] = "histogram"
    patch_hist = client.patch(
        f"/api/v1/dashboards/{dash_id}",
        headers=headers_a,
        json={"spec": spec_dict, "change_summary": "Switch to histogram"},
    )
    assert patch_hist.status_code == 200
    assert len(patch_hist.json()["data"]["charts"]) == orig_chart_count
    assert patch_hist.json()["data"]["charts"][0]["chart_type"] == "histogram"

    # 12. Dependent records inspection + dataset deletion permission enforcement
    deps_res = client.get(f"/api/v1/datasets/{ds_id}/dependents", headers=headers_a)
    assert deps_res.status_code == 200
    assert len(deps_res.json()["dependent_dashboards"]) == 1
    assert len(deps_res.json()["dependent_reports"]) == 3

    # Disable deletion permission -> backend blocks DELETE with 403
    perm_off = client.patch(
        "/api/v1/auth/me",
        headers=headers_a,
        json={"allow_dataset_deletion": False},
    )
    assert perm_off.status_code == 200
    assert perm_off.json()["allow_dataset_deletion"] is False

    blocked_del = client.delete(f"/api/v1/datasets/{ds_id}", headers=headers_a)
    assert blocked_del.status_code == 403
    assert client.get(f"/api/v1/datasets/{ds_id}", headers=headers_a).status_code == 200

    # Re-enable deletion permission -> DELETE succeeds and removes dataset
    perm_on = client.patch(
        "/api/v1/auth/me",
        headers=headers_a,
        json={"allow_dataset_deletion": True},
    )
    assert perm_on.status_code == 200
    assert perm_on.json()["allow_dataset_deletion"] is True

    allowed_del = client.delete(f"/api/v1/datasets/{ds_id}", headers=headers_a)
    assert allowed_del.status_code == 204
    assert client.get(f"/api/v1/datasets/{ds_id}", headers=headers_a).status_code == 404
