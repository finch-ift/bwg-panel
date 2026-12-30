import json

from app.db import Database
from app import models


def make_db(tmp_path):
    return Database(str(tmp_path / "t.db"))


def test_server_crud(tmp_path):
    db = make_db(tmp_path)
    s = models.create_server(db, name="VPS-A", veid="9000001", api_key="k1")
    assert s["id"] == 1 and s["name"] == "VPS-A"

    assert models.get_server(db, 1)["veid"] == "9000001"
    assert models.get_server(db, 999) is None
    assert models.get_server_by_veid(db, "9000001")["id"] == 1

    updated = models.update_server(db, 1, name="VPS-A2")
    assert updated["name"] == "VPS-A2"

    assert models.delete_server(db, 1) is True
    assert models.delete_server(db, 1) is False
    db.close()


def test_update_profile_fields(tmp_path):
    db = make_db(tmp_path)
    models.create_server(db, name="A", veid="1", api_key="k")
    profile = {
        "node_location": "DC9",
        "os": "Debian 12",
        "vm_type": "kvm",
        "ip_addresses": json.dumps(["1.2.3.4"]),
        "plan_disk": "20 G",
        "plan_ram": "1.0 G",
        "plan_swap": "256 MB",
        "plan_monthly_data": 1024**4,
        "monthly_data_multiplier": 1.0,
        "data_next_reset": "2026-10-01T00:00:00+00:00",
    }
    s = models.update_server(db, 1, profile=profile)
    assert s["node_location"] == "DC9"
    assert s["plan_monthly_data"] == 1024**4
    db.close()


def test_settings_roundtrip(tmp_path):
    db = make_db(tmp_path)
    assert models.get_setting(db, "missing", "dft") == "dft"
    models.set_setting(db, "smtp", {"host": "smtp.x.com", "port": 465})
    models.set_setting(db, "threshold_warn", 0.8)
    models.set_setting(db, "threshold_warn", 0.9)  # 覆盖同键（UPSERT update 分支）
    assert models.get_setting(db, "smtp") == {"host": "smtp.x.com", "port": 465}
    assert models.get_setting(db, "threshold_warn") == 0.9
    db.close()


def test_log_op_writes_row_with_json_detail(tmp_path):
    db = make_db(tmp_path)
    server = models.create_server(db, name="S1", veid="9000001", api_key="k")
    op_id = models.log_op(
        db, server_id=server["id"], action="power.kill",
        result="ok", detail={"code": 0, "response": {}},
    )
    row = db.query_one("SELECT * FROM ops_log WHERE id=?", (op_id,))
    assert row["action"] == "power.kill"
    assert row["result"] == "ok"
    assert json.loads(row["detail"]) == {"code": 0, "response": {}}
    assert row["created_at"]
    db.close()


def _positions(db):
    return [(r["id"], r["name"], r["position"]) for r in models.list_servers(db)]


def test_create_appends_and_list_orders_by_position(tmp_path):
    db = make_db(tmp_path)
    a = models.create_server(db, name="A", veid="1", api_key="k")
    b = models.create_server(db, name="B", veid="2", api_key="k")
    c = models.create_server(db, name="C", veid="3", api_key="k")
    assert (a["position"], b["position"], c["position"]) == (1, 2, 3)
    assert [s["name"] for s in models.list_servers(db)] == ["A", "B", "C"]
    db.close()


def test_move_server_to_first_last_middle_and_same(tmp_path):
    db = make_db(tmp_path)
    models.create_server(db, name="A", veid="1", api_key="k")
    models.create_server(db, name="B", veid="2", api_key="k")
    models.create_server(db, name="C", veid="3", api_key="k")

    moved = models.move_server(db, 3, 1)  # C → 首
    assert moved["name"] == "C" and moved["position"] == 1
    assert [s["name"] for s in models.list_servers(db)] == ["C", "A", "B"]
    assert [s["position"] for s in models.list_servers(db)] == [1, 2, 3]

    moved = models.move_server(db, 1, 3)  # A → 尾（当前 [C,A,B]）
    assert moved["name"] == "A" and moved["position"] == 3
    assert [s["name"] for s in models.list_servers(db)] == ["C", "B", "A"]

    moved = models.move_server(db, 2, 2)  # B 原位
    assert moved["name"] == "B" and moved["position"] == 2
    assert [s["name"] for s in models.list_servers(db)] == ["C", "B", "A"]

    moved = models.move_server(db, 1, 2)  # A 插到中间（当前 [C,B,A]）
    assert moved["name"] == "A" and moved["position"] == 2
    assert [s["name"] for s in models.list_servers(db)] == ["C", "A", "B"]
    assert [s["position"] for s in models.list_servers(db)] == [1, 2, 3]
    db.close()


def test_update_server_position_and_name_together(tmp_path):
    db = make_db(tmp_path)
    models.create_server(db, name="A", veid="1", api_key="k")
    models.create_server(db, name="B", veid="2", api_key="k")
    updated = models.update_server(db, 2, name="B2", position=1)
    assert updated["name"] == "B2" and updated["position"] == 1
    assert _positions(db) == [(2, "B2", 1), (1, "A", 2)]
    only_name = models.update_server(db, 2, name="B3")
    assert only_name["name"] == "B3" and only_name["position"] == 1
    db.close()


def test_delete_server_resequences_positions(tmp_path):
    db = make_db(tmp_path)
    models.create_server(db, name="A", veid="1", api_key="k")
    models.create_server(db, name="B", veid="2", api_key="k")
    models.create_server(db, name="C", veid="3", api_key="k")
    assert models.delete_server(db, 2) is True
    rows = models.list_servers(db)
    assert [s["name"] for s in rows] == ["A", "C"]
    assert [s["position"] for s in rows] == [1, 2]
    assert models.delete_server(db, 2) is False
    db.close()


def test_move_missing_server_returns_none(tmp_path):
    db = make_db(tmp_path)
    models.create_server(db, name="A", veid="1", api_key="k")
    assert models.move_server(db, 99, 1) is None
    db.close()


def test_log_op_detail_optional(tmp_path):
    db = make_db(tmp_path)
    op_id = models.log_op(db, server_id=None, action="snapshot.create", result="error")
    row = db.query_one("SELECT * FROM ops_log WHERE id=?", (op_id,))
    assert row["detail"] is None
    assert row["server_id"] is None
    db.close()
