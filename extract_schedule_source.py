# -*- coding: utf-8 -*-
"""从源工作簿提取真实排班信息：日期 / 人员 / 班次 / 当班厅（第 65 列）。

来源：kdocs_latest_export.xlsx（每日同步导出的当日权威工作簿）
输出：_archive/schedule_source.json
"""
import warnings, openpyxl, datetime, json, os, sys

warnings.simplefilter("ignore")

SRC = sys.argv[1] if len(sys.argv) > 1 else r"C:/Users/gzxa/WorkBuddy/2026-11-09-16-31-22/kdocs_latest_export.xlsx"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "_archive", "schedule_source.json")

SALES = ["高韵甜", "陈嘉文", "郑珊", "张静霞", "张婉珊", "谢婉芳", "刘凤枚", "姚凯琳", "陈丽花", "卢小慧"]
GUIDE = ["温静欣", "卢好意"]
ALL = SALES + GUIDE

wb = openpyxl.load_workbook(SRC, read_only=True, data_only=True)
print("SHEETS:", json.dumps(wb.sheetnames, ensure_ascii=False))

# 1) 逐个个人表：日期 -> 当班厅（第 65 列 = BY）
per_person = {}
for nm in ALL:
    if nm not in wb.sheetnames:
        print("  skip sheet missing:", nm)
        continue
    ws = wb[nm]
    rows = {}
    max_row = min(ws.max_row, 400)
    # A=日期(1), BF=58 当日创值, BY=65 当班营业厅
    for row in ws.iter_rows(min_row=5, max_row=max_row, max_col=65, values_only=True):
        d = row[0]
        if not isinstance(d, (datetime.datetime, datetime.date)):
            continue
        d = d.date() if isinstance(d, datetime.datetime) else d
        hall = row[64]
        hall = hall.strip() if isinstance(hall, str) else ("" if hall is None else str(hall))
        raw = row[57] if len(row) > 57 else 0
        raw = raw if isinstance(raw, (int, float)) else 0
        rows[d.isoformat()] = {"hall": hall, "raw": raw}
    per_person[nm] = rows
    halls = sorted({v["hall"] for v in rows.values() if v["hall"]})
    print("  %s rows=%d halls=%s" % (nm, len(rows), halls))

# 2) 找“排班表”sheet（若存在，取其中的日期/人员/班次）
sched_sheets = [s for s in wb.sheetnames if "排班" in s]
print("SCHED SHEETS:", sched_sheets)

# 3) 汇总：所有人出现过的日期集合
dates = sorted({d for rows in per_person.values() for d in rows})
print("DATE RANGE:", dates[0] if dates else None, "->", dates[-1] if dates else None, "days=", len(dates))

out = {
    "source": SRC,
    "generated_at": datetime.datetime.now().isoformat(timespec="seconds"),
    "sheets": wb.sheetnames,
    "schedule_sheets": sched_sheets,
    "people": {
        nm: {
            "side": "导购端" if nm in GUIDE else "营业员端",
            "days": per_person[nm],
        }
        for nm in per_person
    },
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=1)
print("WROTE", OUT, os.path.getsize(OUT))
