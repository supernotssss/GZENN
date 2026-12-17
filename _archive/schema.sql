PRAGMA foreign_keys = ON;

-- 应用级元数据（统计期、门店、业务项等）
CREATE TABLE IF NOT EXISTS app_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- 十一项业务：code 与内嵌快照 v[] 的顺序一一对应
CREATE TABLE IF NOT EXISTS business_items (
    code         TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    sort_order   INTEGER NOT NULL
);

-- 四大类 -> 十一项映射
CREATE TABLE IF NOT EXISTS big4_items (
    category   TEXT NOT NULL,
    item_code  TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    PRIMARY KEY (category, item_code),
    FOREIGN KEY (item_code) REFERENCES business_items(code)
);

-- 人员：营业员端 / 导购端，excluded 表示计入总额但不参与排名与 F 分
CREATE TABLE IF NOT EXISTS people (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL UNIQUE,
    side       TEXT NOT NULL,
    excluded   INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL
);

-- 人员日业绩：11 个业务项分列存储；date_kind 用于全部/工作日/周六日/节假日拆分
CREATE TABLE IF NOT EXISTS daily_performance (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    person_id      INTEGER NOT NULL,
    work_date      TEXT NOT NULL,
    insurance      REAL NOT NULL DEFAULT 0,
    self_valve     REAL NOT NULL DEFAULT 0,
    ai_valve       REAL NOT NULL DEFAULT 0,
    gas_alarm      REAL NOT NULL DEFAULT 0,
    buried_pipe    REAL NOT NULL DEFAULT 0,
    bluetooth_card REAL NOT NULL DEFAULT 0,
    eco_midea      REAL NOT NULL DEFAULT 0,
    insulation_head REAL NOT NULL DEFAULT 0,
    geruite        REAL NOT NULL DEFAULT 0,
    e_guard        REAL NOT NULL DEFAULT 0,
    eco_opai       REAL NOT NULL DEFAULT 0,
    raw_total      REAL NOT NULL DEFAULT 0,
    date_kind      TEXT NOT NULL,
    UNIQUE (person_id, work_date),
    FOREIGN KEY (person_id) REFERENCES people(id)
);

CREATE INDEX IF NOT EXISTS idx_daily_perf_date ON daily_performance(work_date);
CREATE INDEX IF NOT EXISTS idx_daily_perf_person_date ON daily_performance(person_id, work_date);
CREATE INDEX IF NOT EXISTS idx_daily_perf_kind ON daily_performance(date_kind);

-- 月度指标（完成度 C 的分母）
CREATE TABLE IF NOT EXISTS monthly_targets (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    person_id  INTEGER NOT NULL,
    year       INTEGER NOT NULL,
    month      INTEGER NOT NULL,
    target     REAL NOT NULL DEFAULT 0,
    UNIQUE (person_id, year, month),
    FOREIGN KEY (person_id) REFERENCES people(id)
);

-- F 分预计算结果（独立快照，避免前端重算产生口径漂移）
CREATE TABLE IF NOT EXISTS fscore_snapshot (
    key     TEXT PRIMARY KEY,
    payload TEXT NOT NULL
);

-- 前端配置同步：业务体系、粒度、期间、权重、口径等
CREATE TABLE IF NOT EXISTS app_config (
    key         TEXT PRIMARY KEY,
    payload     TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

-- 版本更新记录
CREATE TABLE IF NOT EXISTS version_log (
    version     TEXT PRIMARY KEY,
    released_at TEXT NOT NULL,
    tag         TEXT NOT NULL DEFAULT '',
    changes     TEXT NOT NULL,
    sort_order  INTEGER NOT NULL,
    is_current  INTEGER NOT NULL DEFAULT 0
);

-- 业绩编辑留痕
CREATE TABLE IF NOT EXISTS audit_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    operator   TEXT NOT NULL,
    action     TEXT NOT NULL,
    entity     TEXT NOT NULL,
    payload    TEXT NOT NULL,
    created_at TEXT NOT NULL
);
