"""SQLite access layer. Keeps the frontend snapshot shape identical to the source app."""
from __future__ import annotations

import datetime as dt
import json
import sqlite3
from typing import Any, Dict, Iterable

ITEM_COLUMNS = [
    "insurance", "self_valve", "ai_valve", "gas_alarm", "buried_pipe",
    "bluetooth_card", "eco_midea", "insulation_head", "geruite", "e_guard",
    "eco_opai",
]

HOLIDAY_WEEKDAY_DATES = {
    "2026-01-01", "2026-01-02", "2026-02-16", "2026-02-17", "2026-02-18",
    "2026-02-19", "2026-02-20", "2026-02-23", "2026-04-06", "2026-05-01",
    "2026-05-04", "2026-05-05", "2026-06-19", "2026-09-25", "2026-10-01",
    "2026-10-02", "2026-10-05", "2026-10-06", "2026-10-07",
}
MAKEUP_WORKDATES = {
    "2026-01-04", "2026-02-14", "2026-02-28", "2026-05-09",
    "2026-09-20", "2026-10-10",
}


def date_kind(date_str: str) -> str:
    """Same scope classification as the source app."""
    if date_str in HOLIDAY_WEEKDAY_DATES:
        return "holiday"
    if date_str in MAKEUP_WORKDATES:
        return "work"
    weekday = dt.date.fromisoformat(date_str).weekday()
    return "weekend" if weekday >= 5 else "work"


def _loads(value: str, default=None):
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return default if default is not None else value


def get_meta(conn: sqlite3.Connection) -> Dict[str, Any]:
    return {
        row["key"]: _loads(row["value"])
        for row in conn.execute("SELECT key, value FROM app_meta")
    }


def build_snapshot(conn: sqlite3.Connection) -> Dict[str, Any]:
    meta = get_meta(conn)
    people = []
    targets: Dict[str, Dict[str, float]] = {}
    for p in conn.execute(
        "SELECT id, name, side, excluded FROM people ORDER BY sort_order, id"
    ).fetchall():
        days = []
        for d in conn.execute(
            "SELECT * FROM daily_performance WHERE person_id=? ORDER BY work_date",
            (p["id"],),
        ).fetchall():
            days.append({
                "d": d["work_date"],
                "v": [round(float(d[c]), 2) for c in ITEM_COLUMNS],
            })
        person = {"name": p["name"], "side": p["side"], "days": days}
        if p["excluded"]:
            person["excluded"] = True
        people.append(person)

        targets[p["name"]] = {
            str(t["month"]): float(t["target"])
            for t in conn.execute(
                "SELECT month, target FROM monthly_targets WHERE person_id=? ORDER BY month",
                (p["id"],),
            ).fetchall()
        }

    return {
        "meta": {
            "start": meta.get("start"),
            "end": meta.get("end"),
            "requestedEnd": meta.get("requestedEnd", meta.get("end")),
            "workdays": meta.get("workdays"),
            "store": meta.get("store"),
            "items": meta.get("items", []),
            "big4": meta.get("big4", {}),
            "sides": meta.get("sides", ["营业员端", "导购端"]),
            "excluded_people": meta.get("excluded_people", []),
            "source_app_id": meta.get("source_app_id"),
            "seeded_at": meta.get("seeded_at"),
        },
        "people": people,
        "targets": targets,
    }


def get_fscore(conn: sqlite3.Connection) -> Dict[str, Any]:
    return {
        row["key"]: _loads(row["payload"])
        for row in conn.execute("SELECT key, payload FROM fscore_snapshot")
    }


def get_versions(conn: sqlite3.Connection) -> Iterable[Dict[str, Any]]:
    for row in conn.execute(
        "SELECT version, released_at, tag, changes, is_current FROM version_log ORDER BY sort_order"
    ).fetchall():
        yield {
            "v": row["version"],
            "date": row["released_at"],
            "tag": row["tag"],
            "items": _loads(row["changes"], []),
            "current": bool(row["is_current"]),
        }


def get_config(conn: sqlite3.Connection, key: str = "default_prefs"):
    row = conn.execute(
        "SELECT payload, updated_at FROM app_config WHERE key=?", (key,)
    ).fetchone()
    if not row:
        return None
    return {"payload": _loads(row["payload"], {}), "updated_at": row["updated_at"]}


def save_config(conn: sqlite3.Connection, payload: Dict[str, Any], key: str = "default_prefs") -> str:
    now = dt.datetime.now().isoformat(timespec="seconds")
    conn.execute(
        "INSERT OR REPLACE INTO app_config(key, payload, updated_at) VALUES (?, ?, ?)",
        (key, json.dumps(payload, ensure_ascii=False), now),
    )
    conn.commit()
    return now


def get_record(conn: sqlite3.Connection, person_name: str, work_date: str):
    row = conn.execute(
        """SELECT dp.*, p.name, p.side FROM daily_performance dp
           JOIN people p ON p.id=dp.person_id
           WHERE p.name=? AND dp.work_date=?""",
        (person_name, work_date),
    ).fetchone()
    if not row:
        return None
    return {
        "person": row["name"],
        "side": row["side"],
        "date": row["work_date"],
        "values": {c: float(row[c]) for c in ITEM_COLUMNS},
        "raw_total": float(row["raw_total"]),
        "date_kind": row["date_kind"],
    }


def update_record(
    conn: sqlite3.Connection,
    person_name: str,
    work_date: str,
    patch: Dict[str, float],
    operator: str,
):
    old = get_record(conn, person_name, work_date)
    if not old:
        raise ValueError("该人员当日记录不存在")
    changes = []
    for field, value in patch.items():
        if field not in ITEM_COLUMNS:
            raise ValueError(f"未知字段: {field}")
        new_value = float(value)
        old_value = old["values"][field]
        if abs(new_value - old_value) > 0.005:
            changes.append({"field": field, "old": old_value, "new": new_value})
    if not changes:
        return {"changed": False, "record": old}

    assignments = ", ".join(f"{c}=?" for c in ITEM_COLUMNS)
    values = [float(patch.get(c, old["values"][c])) for c in ITEM_COLUMNS]
    total = round(sum(values), 2)
    conn.execute(
        f"UPDATE daily_performance SET {assignments}, raw_total=? WHERE person_id=(SELECT id FROM people WHERE name=?) AND work_date=?",
        values + [total, person_name, work_date],
    )
    conn.execute(
        "INSERT INTO audit_log(operator, action, entity, payload, created_at) VALUES (?,?,?,?,?)",
        (
            operator,
            "update_daily_performance",
            f"{person_name}@{work_date}",
            json.dumps(changes, ensure_ascii=False),
            dt.datetime.now().isoformat(timespec="seconds"),
        ),
    )
    conn.commit()
    return {"changed": True, "record": get_record(conn, person_name, work_date), "changes": changes}
