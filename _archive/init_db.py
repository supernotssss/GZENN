#!/usr/bin/env python3
"""Initialize hall-efficiency-project SQLite database from verified seed snapshots."""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from server.repository import ITEM_COLUMNS, date_kind, build_snapshot  # noqa: E402


def load_json(path: Path):
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--force", action="store_true", help="recreate the database")
    args = parser.parse_args()

    cfg = load_json(ROOT / "config.json")
    db_path = ROOT / cfg["db_path"]
    seed_dir = ROOT / cfg["seed_dir"]
    db_path.parent.mkdir(parents=True, exist_ok=True)

    if db_path.exists():
        if not args.force:
            print(f"Database already exists: {db_path} (use --force to recreate)")
            return 0
        db_path.unlink()

    raw = load_json(seed_dir / "snapshot.json")
    fscore = load_json(seed_dir / "fscore.json")
    versions = load_json(seed_dir / "versions.json")

    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    conn.executescript((ROOT / "db" / "schema.sql").read_text(encoding="utf-8"))
    now = dt.datetime.now().isoformat(timespec="seconds")

    # app_meta
    meta = dict(raw["meta"])
    meta["source_app_id"] = cfg["source_app_id"]
    meta["seeded_at"] = now
    for key, value in meta.items():
        conn.execute(
            "INSERT OR REPLACE INTO app_meta(key, value) VALUES (?, ?)",
            (key, json.dumps(value, ensure_ascii=False)),
        )

    # business items / big4 mapping
    for i, item in enumerate(raw["meta"]["items"]):
        conn.execute(
            "INSERT OR REPLACE INTO business_items(code, display_name, sort_order) VALUES (?, ?, ?)",
            (item, item, i),
        )
    for category, items in raw["meta"]["big4"].items():
        for i, item in enumerate(items):
            conn.execute(
                "INSERT OR REPLACE INTO big4_items(category, item_code, sort_order) VALUES (?, ?, ?)",
                (category, item, i),
            )

    # people + daily performance
    for i, person in enumerate(raw["people"]):
        cur = conn.execute(
            "INSERT INTO people(name, side, excluded, sort_order) VALUES (?, ?, ?, ?)",
            (person["name"], person["side"], 1 if person.get("excluded") else 0, i),
        )
        person_id = cur.lastrowid
        for day in person["days"]:
            values = list(day["v"]) + [0.0] * (11 - len(day["v"]))
            row = [person_id, day["d"]] + [float(v) for v in values[:11]]
            row += [sum(values[:11]), date_kind(day["d"])]
            conn.execute(
                """INSERT OR REPLACE INTO daily_performance
                   (person_id, work_date, insurance, self_valve, ai_valve, gas_alarm,
                    buried_pipe, bluetooth_card, eco_midea, insulation_head, geruite,
                    e_guard, eco_opai, raw_total, date_kind)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                row,
            )

        targets = raw.get("targets", {}).get(person["name"], {})
        for month, value in targets.items():
            conn.execute(
                "INSERT OR REPLACE INTO monthly_targets(person_id, year, month, target) VALUES (?, ?, ?, ?)",
                (person_id, 2026, int(month), float(value)),
            )

    # fscore snapshot
    for key, value in fscore.items():
        conn.execute(
            "INSERT OR REPLACE INTO fscore_snapshot(key, payload) VALUES (?, ?)",
            (key, json.dumps(value, ensure_ascii=False)),
        )

    # version log
    for i, item in enumerate(versions):
        conn.execute(
            """INSERT OR REPLACE INTO version_log
               (version, released_at, tag, changes, sort_order, is_current)
               VALUES (?,?,?,?,?,?)""",
            (
                item["v"],
                item["date"],
                item.get("tag", ""),
                json.dumps(item.get("items", []), ensure_ascii=False),
                i,
                1 if i == 0 else 0,
            ),
        )

    conn.execute(
        "INSERT OR REPLACE INTO app_config(key, payload, updated_at) VALUES (?, ?, ?)",
        ("default_prefs", json.dumps({
            "side": "营业员端", "gran": "all", "period": "ALL",
            "biz": "总业绩", "mode": "four", "unit": "month",
            "w4": {}, "w11": {},
        }, ensure_ascii=False), now),
    )
    conn.commit()

    snapshot = build_snapshot(conn)
    counts = {
        "people": conn.execute("SELECT COUNT(*) FROM people").fetchone()[0],
        "daily_rows": conn.execute("SELECT COUNT(*) FROM daily_performance").fetchone()[0],
        "target_rows": conn.execute("SELECT COUNT(*) FROM monthly_targets").fetchone()[0],
        "versions": conn.execute("SELECT COUNT(*) FROM version_log").fetchone()[0],
        "snapshot_days": sum(len(p["days"]) for p in snapshot["people"]),
    }
    conn.close()
    print(f"Initialized: {db_path}")
    print(json.dumps(counts, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
