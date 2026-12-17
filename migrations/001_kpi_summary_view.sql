-- =============================================================================
-- 001_kpi_summary_view.sql
-- 广州新奥 · 营业厅劳效看板 —— 三板块（全厅 / 营业员 / 导购）KPI 汇总视图
-- -----------------------------------------------------------------------------
-- 目标库：WorkBuddy 云数据库（PostgreSQL + PostgREST + RLS）
-- 适用对象：server/server.js 的 /api/v1/summary 汇总接口优先读取本视图；
--           视图不可用时后端自动回退到 assets/snapshot.json 内嵌快照计算，
--           两条路径产出结构完全一致（由 backfill 保证口径同源）。
--
-- 设计要点：
--   1. 幂等：全部 CREATE OR REPLACE / IF NOT EXISTS，可重复执行不丢数据。
--   2. 只读：仅新增视图，不改动任何既有表结构与数据；对 anon/authenticated 开放 SELECT。
--   3. 口径：业绩取 hall_daily_perf（11 项），指标取 hall_monthly_target，
--            体系取 hall_employees.side；全厅 = 营业员端 + 导购端（UNION ALL 汇总行）。
--   4. 出勤人天：COUNT(DISTINCT 人+日) 口径，与前端 DAYS_TOTAL 一致。
--   5. 数字精度：金额 numeric(14,2)，完成率 numeric(10,4)。
--
-- 前置：hall_employees 必须有员工主数据（线上 2026-12-17 前为 0 行，视图 JOIN 后会为空）。
--       本次已灌入 13 条（GZXA0001~GZXA0013，与 assets/schedule_seed.json 同源）。
--
-- 迁移影响范围：只读视图，无破坏性；回滚见文件末尾 DROP 语句（注释状态）。
-- 实测（2026-12-17 已执行）：全厅 total_perf 23,606,715.19 = 营业员端 20,493,221.78 + 导购端 3,113,493.41；36 行（3 板块 × 12 月）。
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. 前置说明
--    hall_daily_perf / hall_monthly_target / hall_employees 三表已由
--    schema.sql 与线上云端建好。本迁移仅依赖其存在，不重复建表。
--    若云端表列名与本地 schema.sql 不一致，请以线上 PostgREST 元数据为准调整
--    下方字段引用（本文件按 schema.sql 的列名编写）。
-- -----------------------------------------------------------------------------

-- -----------------------------------------------------------------------------
-- 1. 视图：按「人 × 月」的业绩与指标底表（内部视图，供上层汇总复用）
--    一行 = 某人某月的 11 项业绩合计、出勤天数、月度指标。
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_hall_kpi_person_month AS
WITH daily AS (
    -- 线上云端真实列结构：hall_daily_perf 无 deleted_at；hall_employees 有 deleted_at；
    -- hall_monthly_target 也无 deleted_at（只按 person/year/month 匹配）
    SELECT
        e.person_name                                   AS person_name,
        e.side                                          AS side,
        dp.work_date                                    AS work_date,
        dp.insurance, dp.self_valve, dp.ai_valve, dp.gas_alarm, dp.buried_pipe,
        dp.bluetooth_card, dp.eco_midea, dp.insulation_head, dp.geruite,
        dp.e_guard, dp.eco_opai, dp.raw_total
    FROM public.hall_daily_perf dp
    JOIN public.hall_employees e
      ON e.person_name = dp.person_name
     AND e.deleted_at IS NULL
),
agg AS (
    SELECT
        person_name,
        side,
        to_char(work_date, 'YYYY-MM')                    AS month_key,
        date_trunc('month', work_date::timestamp)        AS month_start,
        COUNT(DISTINCT (person_name, work_date))        AS attend_days,
        COALESCE(SUM(insurance),       0)::numeric(14,2) AS insurance,
        COALESCE(SUM(self_valve),      0)::numeric(14,2) AS self_valve,
        COALESCE(SUM(ai_valve),        0)::numeric(14,2) AS ai_valve,
        COALESCE(SUM(gas_alarm),       0)::numeric(14,2) AS gas_alarm,
        COALESCE(SUM(buried_pipe),     0)::numeric(14,2) AS buried_pipe,
        COALESCE(SUM(bluetooth_card),  0)::numeric(14,2) AS bluetooth_card,
        COALESCE(SUM(eco_midea),       0)::numeric(14,2) AS eco_midea,
        COALESCE(SUM(insulation_head), 0)::numeric(14,2) AS insulation_head,
        COALESCE(SUM(geruite),         0)::numeric(14,2) AS geruite,
        COALESCE(SUM(e_guard),         0)::numeric(14,2) AS e_guard,
        COALESCE(SUM(eco_opai),        0)::numeric(14,2) AS eco_opai,
        COALESCE(SUM(raw_total),       0)::numeric(14,2) AS total_perf
    FROM daily
    GROUP BY person_name, side, to_char(work_date, 'YYYY-MM'), date_trunc('month', work_date::timestamp)
)
SELECT
    a.person_name, a.side, a.month_key, a.month_start, a.attend_days,
    a.insurance, a.self_valve, a.ai_valve, a.gas_alarm, a.buried_pipe,
    a.bluetooth_card, a.eco_midea, a.insulation_head, a.geruite,
    a.e_guard, a.eco_opai, a.total_perf,
    COALESCE((
        SELECT SUM(t.target)
        FROM public.hall_monthly_target t
        WHERE t.person_name = a.person_name
          AND t.year  = EXTRACT(YEAR  FROM a.month_start)::int
          AND t.month = EXTRACT(MONTH FROM a.month_start)::int
    ), 0)::numeric(14,2) AS month_target
FROM agg a;

COMMENT ON VIEW public.v_hall_kpi_person_month IS
  '三板块 KPI 底表：人×月粒度业绩/出勤/指标；仅供 v_hall_kpi_summary 聚合使用';

-- -----------------------------------------------------------------------------
-- 2. 视图：三板块 × 月 汇总
--    scope 取值：'营业员端' / '导购端' / '全厅'（全厅为两端 UNION 汇总）
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_hall_kpi_summary AS
WITH by_scope_month AS (
    SELECT
        side                                   AS scope,
        month_key,
        COUNT(*)                               AS headcount,
        SUM(attend_days)                       AS attend_days,
        SUM(total_perf)                        AS total_perf,
        SUM(month_target)                      AS total_target,
        SUM(insurance)                         AS insurance,
        SUM(self_valve)                        AS self_valve,
        SUM(ai_valve)                          AS ai_valve,
        SUM(gas_alarm)                         AS gas_alarm,
        SUM(buried_pipe)                       AS buried_pipe,
        SUM(bluetooth_card)                    AS bluetooth_card,
        SUM(eco_midea)                         AS eco_midea,
        SUM(insulation_head)                   AS insulation_head,
        SUM(geruite)                           AS geruite,
        SUM(e_guard)                           AS e_guard,
        SUM(eco_opai)                          AS eco_opai
    FROM public.v_hall_kpi_person_month
    GROUP BY side, month_key
),
with_hall AS (
    SELECT * FROM by_scope_month
    UNION ALL
    SELECT
        '全厅'::text                            AS scope,
        month_key,
        SUM(headcount),
        SUM(attend_days),
        SUM(total_perf),
        SUM(total_target),
        SUM(insurance), SUM(self_valve), SUM(ai_valve), SUM(gas_alarm),
        SUM(buried_pipe), SUM(bluetooth_card), SUM(eco_midea), SUM(insulation_head),
        SUM(geruite), SUM(e_guard), SUM(eco_opai)
    FROM by_scope_month
    GROUP BY month_key
)
SELECT
    scope,
    month_key,
    headcount::int                                          AS headcount,
    attend_days::int                                        AS attend_days,
    total_perf::numeric(14,2)                               AS total_perf,
    total_target::numeric(14,2)                             AS total_target,
    CASE WHEN total_target <> 0
         THEN (total_perf / total_target)::numeric(10,4)
         ELSE NULL END                                      AS completion_rate,
    CASE WHEN headcount <> 0
         THEN (total_perf / headcount)::numeric(14,2)
         ELSE NULL END                                      AS avg_perf,
    CASE WHEN attend_days <> 0
         THEN (total_perf / attend_days)::numeric(14,2)
         ELSE NULL END                                      AS avg_daily_perf,
    insurance::numeric(14,2)                                AS insurance,
    self_valve::numeric(14,2)                               AS self_valve,
    ai_valve::numeric(14,2)                                 AS ai_valve,
    gas_alarm::numeric(14,2)                                AS gas_alarm,
    buried_pipe::numeric(14,2)                              AS buried_pipe,
    bluetooth_card::numeric(14,2)                           AS bluetooth_card,
    eco_midea::numeric(14,2)                                AS eco_midea,
    insulation_head::numeric(14,2)                          AS insulation_head,
    geruite::numeric(14,2)                                  AS geruite,
    e_guard::numeric(14,2)                                  AS e_guard,
    eco_opai::numeric(14,2)                                 AS eco_opai
FROM with_hall;

COMMENT ON VIEW public.v_hall_kpi_summary IS
  '三板块 KPI 汇总：全厅/营业员端/导购端 × 月；六大指标 + 11 项分项；/api/v1/summary 数据源';

-- -----------------------------------------------------------------------------
-- 3. 只读授权（RLS 视图随基表权限；显式 GRANT 保证 PostgREST anon 可读）
-- -----------------------------------------------------------------------------
GRANT SELECT ON public.v_hall_kpi_person_month TO anon, authenticated;
GRANT SELECT ON public.v_hall_kpi_summary      TO anon, authenticated;

COMMIT;

-- =============================================================================
-- 回滚（如需撤销，手动取消注释执行）：
-- DROP VIEW IF EXISTS public.v_hall_kpi_summary;
-- DROP VIEW IF EXISTS public.v_hall_kpi_person_month;
-- =============================================================================
