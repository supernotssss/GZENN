-- =============================================================================
-- 广州新奥营业厅看板 · 用户端/管理员端扩展 DDL
-- 约定：InnoDB / utf8mb4 / utf8mb4_unicode_ci；全部表含 id + created_at + updated_at + deleted_at
-- 注意：MySQL 唯一索引中 NULL 互不冲突，含 deleted_at 的唯一约束需由应用层兜底校验。
-- 现有四张表使用 CREATE TABLE IF NOT EXISTS 做结构对齐，已存在时不会重建或丢失数据。
-- =============================================================================

-- 1. 员工主数据：双端共用的主体字典，person_name 与现有业绩表保持一致
CREATE TABLE IF NOT EXISTS hall_employees (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY COMMENT '主键',
  employee_no VARCHAR(32) NOT NULL COMMENT '工号',
  person_name VARCHAR(64) NOT NULL COMMENT '姓名，与 hall_daily_perf.person_name 一致',
  side VARCHAR(16) NOT NULL COMMENT '业务体系：营业员端/导购端',
  default_hall_code VARCHAR(16) DEFAULT NULL COMMENT '默认营业厅编码，源 hall_halls.hall_code',
  phone CHAR(11) DEFAULT NULL COMMENT '手机号',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '0-离职/禁用, 1-在职/启用',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  deleted_at TIMESTAMP NULL DEFAULT NULL COMMENT '软删除时间',
  UNIQUE KEY uk_hall_employees_employee_no (employee_no, deleted_at),
  UNIQUE KEY uk_hall_employees_person_name (person_name, deleted_at),
  KEY idx_hall_employees_side_status (side, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='员工主数据；1:N 关联排班/业绩提交/指标提交';

-- 2. 用户档案：登录主体 -> 员工 -> 角色；授权时与现有 hall_admin 双写以兼容旧逻辑
CREATE TABLE IF NOT EXISTS hall_user_profiles (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY COMMENT '主键',
  user_id VARCHAR(64) NOT NULL COMMENT 'WorkBuddy 登录主体 ID',
  employee_id BIGINT UNSIGNED DEFAULT NULL COMMENT '绑定员工 ID，应用层维护关联',
  role TINYINT NOT NULL DEFAULT 1 COMMENT '1-普通用户(用户端), 2-管理员(管理员端)',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '0-禁用, 1-启用',
  last_login_at TIMESTAMP NULL DEFAULT NULL COMMENT '最近登录时间',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  deleted_at TIMESTAMP NULL DEFAULT NULL COMMENT '软删除时间',
  UNIQUE KEY uk_hall_user_profiles_user_id (user_id, deleted_at),
  KEY idx_hall_user_profiles_employee (employee_id),
  KEY idx_hall_user_profiles_role_status (role, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='用户档案与角色边界；与 hall_admin(user_id) 双写兼容现有白名单判定';

-- 3. 营业厅字典：排班当班厅与 F 分厅难度来源
CREATE TABLE IF NOT EXISTS hall_halls (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY COMMENT '主键',
  hall_code VARCHAR(16) NOT NULL COMMENT '厅编码：SGL/SL/FHN',
  hall_name VARCHAR(64) NOT NULL COMMENT '厅名称：曙光路/狮岭/凤凰南',
  column65_value VARCHAR(64) DEFAULT NULL COMMENT '13 张个人每日表第 65 列「当班营业厅」原值；SGL=曙光路/SL=狮岭/FHN=凤凰南',
  target_amount DECIMAL(12,2) DEFAULT NULL COMMENT '厅层级目标金额，冗余自 F 分配置 hall_targets',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '0-停用, 1-启用',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  deleted_at TIMESTAMP NULL DEFAULT NULL COMMENT '软删除时间',
  UNIQUE KEY uk_hall_halls_code (hall_code, deleted_at),
  UNIQUE KEY uk_hall_halls_name (hall_name, deleted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='营业厅字典；hall_name 与 F 分 hall_targets 键一致，供排班与 K 计算使用';

-- 4a. 每日排班批次：出一天排班存储一天（今天排明天），仅保留最近 62 天
CREATE TABLE IF NOT EXISTS hall_schedule_days (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY COMMENT '主键',
  work_date DATE NOT NULL COMMENT '排班生效日=plan_date+1 天',
  plan_date DATE NOT NULL COMMENT '生成排班的当天（今天）',
  headcount INT NOT NULL DEFAULT 0 COMMENT '当日排班人数',
  generated_by VARCHAR(64) DEFAULT NULL COMMENT '生成人登录 ID',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '0-作废, 1-有效',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  deleted_at TIMESTAMP NULL DEFAULT NULL COMMENT '软删除时间',
  UNIQUE KEY uk_hall_schedule_days_date (work_date, deleted_at),
  KEY idx_hall_schedule_days_plan (plan_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='每日排班批次；超 62 天由应用层清除最早一天';

-- 4b. 全员排班表：管理员维护，用户只读自己的排班
CREATE TABLE IF NOT EXISTS hall_schedules (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY COMMENT '主键',
  work_date DATE NOT NULL COMMENT '排班日期（今天排明天）',
  plan_date DATE DEFAULT NULL COMMENT '生成该排班的日期',
  employee_id BIGINT UNSIGNED NOT NULL COMMENT '员工 ID，应用层校验 hall_employees 存在',
  person_name VARCHAR(64) NOT NULL COMMENT '姓名冗余字段，源 hall_employees.person_name',
  side VARCHAR(16) NOT NULL COMMENT '业务端冗余字段，源 hall_employees.side',
  hall_code VARCHAR(16) NOT NULL COMMENT '当班厅编码，源 hall_halls.hall_code',
  hall_name VARCHAR(64) NOT NULL COMMENT '当班厅名称冗余，源 hall_halls.hall_name；F 分人日归属依据',
  column65_value VARCHAR(64) DEFAULT NULL COMMENT '第 65 列「当班营业厅」原值，与 hall_halls 映射一致',
  shift_code VARCHAR(16) NOT NULL COMMENT '班次：早班/晚班/全天/休息',
  attendance_status TINYINT NOT NULL DEFAULT 1 COMMENT '0-休息, 1-出勤',
  submit_status TINYINT NOT NULL DEFAULT 0 COMMENT '0-草稿, 1-待审核, 2-已通过, 3-已驳回',
  submitter_user_id VARCHAR(64) DEFAULT NULL COMMENT '提交人登录 ID',
  reviewer_user_id VARCHAR(64) DEFAULT NULL COMMENT '审核人登录 ID',
  reviewed_at TIMESTAMP NULL DEFAULT NULL COMMENT '审核时间',
  source TINYINT NOT NULL DEFAULT 1 COMMENT '1-管理员录入, 2-批量导入, 3-用户填报',
  updated_by VARCHAR(64) DEFAULT NULL COMMENT '最近修改人登录 ID（管理员修改排班留痕）',
  remark VARCHAR(255) DEFAULT NULL COMMENT '备注/驳回意见',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  deleted_at TIMESTAMP NULL DEFAULT NULL COMMENT '软删除时间',
  UNIQUE KEY uk_hall_schedules_date_employee (work_date, employee_id, deleted_at),
  KEY idx_hall_schedules_date_hall (work_date, hall_code),
  KEY idx_hall_schedules_person_date (person_name, work_date),
  KEY idx_hall_schedules_submit_date (submit_status, work_date),
  KEY idx_hall_schedules_employee (employee_id, work_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='全员排班表；与 13 张个人每日表第65列当班厅交叉校验，需保证人日归属一致';

-- 5. 用户端业绩提交：11 项固定列与现有 hall_daily_perf 完全同名；审核通过后同步写入宽表
CREATE TABLE IF NOT EXISTS hall_perf_submissions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY COMMENT '主键',
  work_date DATE NOT NULL COMMENT '业绩日期',
  employee_id BIGINT UNSIGNED NOT NULL COMMENT '员工 ID',
  person_name VARCHAR(64) NOT NULL COMMENT '姓名冗余，源 hall_employees.person_name',
  side VARCHAR(16) NOT NULL COMMENT '业务端冗余，源 hall_employees.side',
  insurance DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '保险',
  self_valve DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '自闭阀',
  ai_valve DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT 'AI安全阀',
  gas_alarm DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '燃气报警器',
  buried_pipe DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '管道暗埋',
  bluetooth_card DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '蓝牙卡',
  eco_midea DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '生态美的',
  insulation_head DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '绝缘头',
  geruite DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '格瑞泰',
  e_guard DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT 'E安卫士',
  eco_opai DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '生态欧派',
  raw_total DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '11 项合计；写入时由应用层计算并校验',
  schedule_id BIGINT UNSIGNED DEFAULT NULL COMMENT '关联的 hall_schedules.id；管理员审核时可修改',
  hall_code VARCHAR(16) DEFAULT NULL COMMENT '关联排班当班厅编码，源 hall_schedules',
  hall_name VARCHAR(64) DEFAULT NULL COMMENT '关联排班当班厅名称，源 hall_schedules',
  schedule_link_status TINYINT NOT NULL DEFAULT 0 COMMENT '0-未关联, 1-自动关联, 2-管理员修正关联',
  submit_status TINYINT NOT NULL DEFAULT 0 COMMENT '0-草稿, 1-待审核, 2-已通过, 3-已驳回',
  submitter_user_id VARCHAR(64) DEFAULT NULL COMMENT '提交人登录 ID',
  submitted_at TIMESTAMP NULL DEFAULT NULL COMMENT '提交时间',
  reviewer_user_id VARCHAR(64) DEFAULT NULL COMMENT '审核人登录 ID',
  reviewed_at TIMESTAMP NULL DEFAULT NULL COMMENT '审核时间',
  review_remark VARCHAR(255) DEFAULT NULL COMMENT '审核意见；驳回时必填',
  source TINYINT NOT NULL DEFAULT 1 COMMENT '1-用户提交, 2-管理员代录, 3-批量导入',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  deleted_at TIMESTAMP NULL DEFAULT NULL COMMENT '软删除时间',
  UNIQUE KEY uk_hall_perf_submissions_date_employee (work_date, employee_id, deleted_at),
  KEY idx_hall_perf_submissions_date (work_date),
  KEY idx_hall_perf_submissions_person_date (person_name, work_date),
  KEY idx_hall_perf_submissions_submit_date (submit_status, work_date),
  KEY idx_hall_perf_submissions_employee (employee_id, work_date),
  KEY idx_hall_perf_submissions_link (schedule_link_status, schedule_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='用户端业绩提交与审核；通过后事务同步 hall_daily_perf 并写 hall_change_log';

-- 6. 指标变更提交：审核通过后同步 hall_monthly_target
CREATE TABLE IF NOT EXISTS hall_target_submissions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY COMMENT '主键',
  year SMALLINT UNSIGNED NOT NULL COMMENT '年度',
  month TINYINT UNSIGNED NOT NULL COMMENT '月份 1-12',
  employee_id BIGINT UNSIGNED NOT NULL COMMENT '员工 ID',
  person_name VARCHAR(64) NOT NULL COMMENT '姓名冗余',
  side VARCHAR(16) NOT NULL COMMENT '业务端冗余',
  target DECIMAL(12,2) NOT NULL COMMENT '提交的月度指标金额',
  submit_status TINYINT NOT NULL DEFAULT 0 COMMENT '0-草稿, 1-待审核, 2-已通过, 3-已驳回',
  submitter_user_id VARCHAR(64) DEFAULT NULL COMMENT '提交人登录 ID',
  submitted_at TIMESTAMP NULL DEFAULT NULL COMMENT '提交时间',
  reviewer_user_id VARCHAR(64) DEFAULT NULL COMMENT '审核人登录 ID',
  reviewed_at TIMESTAMP NULL DEFAULT NULL COMMENT '审核时间',
  review_remark VARCHAR(255) DEFAULT NULL COMMENT '审核意见',
  source TINYINT NOT NULL DEFAULT 1 COMMENT '1-用户提交, 2-管理员代录, 3-批量导入',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  deleted_at TIMESTAMP NULL DEFAULT NULL COMMENT '软删除时间',
  UNIQUE KEY uk_hall_target_submissions_ym_employee (year, month, employee_id, deleted_at),
  KEY idx_hall_target_submissions_ym (year, month),
  KEY idx_hall_target_submissions_person_ym (person_name, year, month),
  KEY idx_hall_target_submissions_submit (submit_status, year, month)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='月度指标提交/审核；审批通过后事务写入 hall_monthly_target';

-- 7. 关键操作审计日志
CREATE TABLE IF NOT EXISTS hall_operation_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY COMMENT '主键',
  operator_user_id VARCHAR(64) NOT NULL COMMENT '操作人登录 ID',
  operator_name VARCHAR(64) DEFAULT NULL COMMENT '操作人姓名',
  action_code VARCHAR(64) NOT NULL COMMENT '动作码：schedule.create/update/delete/review, perf.review, target.review, role.grant 等',
  target_type VARCHAR(32) DEFAULT NULL COMMENT '目标类型：schedule/perf_submission/target_submission/user_profile',
  target_id BIGINT UNSIGNED DEFAULT NULL COMMENT '目标记录 ID',
  detail JSON DEFAULT NULL COMMENT '变更前后值，JSON 对象',
  client_ip VARCHAR(64) DEFAULT NULL COMMENT '来源 IP',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  deleted_at TIMESTAMP NULL DEFAULT NULL COMMENT '软删除时间',
  KEY idx_hall_operation_logs_operator_time (operator_user_id, created_at),
  KEY idx_hall_operation_logs_action_time (action_code, created_at),
  KEY idx_hall_operation_logs_target (target_type, target_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='管理员关键操作审计；只读追加，不提供删除接口';

-- ===== 以下为现有云端表结构对齐定义（已存在则跳过，保证兼容现有流程） =====

CREATE TABLE IF NOT EXISTS hall_admin (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY COMMENT '主键',
  user_id VARCHAR(64) NOT NULL COMMENT '管理员登录 ID（现有判定字段）',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  deleted_at TIMESTAMP NULL DEFAULT NULL COMMENT '软删除时间',
  UNIQUE KEY uk_hall_admin_user_id (user_id, deleted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='现有管理员白名单；新授权流程需与 hall_user_profiles.role 双写';

CREATE TABLE IF NOT EXISTS hall_daily_perf (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY COMMENT '主键',
  work_date DATE NOT NULL COMMENT '业绩日期',
  person_name VARCHAR(64) NOT NULL COMMENT '姓名',
  side VARCHAR(16) NOT NULL COMMENT '业务体系',
  insurance DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '保险',
  self_valve DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '自闭阀',
  ai_valve DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT 'AI安全阀',
  gas_alarm DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '燃气报警器',
  buried_pipe DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '管道暗埋',
  bluetooth_card DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '蓝牙卡',
  eco_midea DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '生态美的',
  insulation_head DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '绝缘头',
  geruite DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '格瑞泰',
  e_guard DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT 'E安卫士',
  eco_opai DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '生态欧派',
  raw_total DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '合计',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  deleted_at TIMESTAMP NULL DEFAULT NULL COMMENT '软删除时间',
  UNIQUE KEY uk_hall_daily_perf_date_person (work_date, person_name, deleted_at),
  KEY idx_hall_daily_perf_date (work_date),
  KEY idx_hall_daily_perf_person_date (person_name, work_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='现有业绩宽表；看板直接读取，用户提交审核通过后同步写入';

CREATE TABLE IF NOT EXISTS hall_monthly_target (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY COMMENT '主键',
  person_name VARCHAR(64) NOT NULL COMMENT '姓名',
  year SMALLINT UNSIGNED NOT NULL COMMENT '年度',
  month TINYINT UNSIGNED NOT NULL COMMENT '月份',
  target DECIMAL(12,2) NOT NULL COMMENT '月度指标',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  deleted_at TIMESTAMP NULL DEFAULT NULL COMMENT '软删除时间',
  UNIQUE KEY uk_hall_monthly_target_person_ym (person_name, year, month, deleted_at),
  KEY idx_hall_monthly_target_ym (year, month)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='现有月度指标表；看板直接读取，指标审批通过后同步写入';

CREATE TABLE IF NOT EXISTS hall_change_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY COMMENT '主键',
  work_date DATE NOT NULL COMMENT '业绩日期',
  person_name VARCHAR(64) NOT NULL COMMENT '姓名',
  field_name VARCHAR(64) NOT NULL COMMENT '变更字段',
  old_value VARCHAR(255) DEFAULT NULL COMMENT '旧值',
  new_value VARCHAR(255) DEFAULT NULL COMMENT '新值',
  editor_name VARCHAR(64) DEFAULT NULL COMMENT '编辑人姓名',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  deleted_at TIMESTAMP NULL DEFAULT NULL COMMENT '软删除时间',
  KEY idx_hall_change_log_date_person (work_date, person_name),
  KEY idx_hall_change_log_editor (editor_name, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='现有业绩修改留痕表；新流程沿用，字段级变更必须写入';

-- 排班留存：每天生成明日排班后，删除 work_date < (CURDATE() - INTERVAL 61 DAY)
-- 的 hall_schedules 与 hall_schedule_days 记录（应用层按天清理，写 hall_operation_logs）。
-- 数据校准脚本说明（必须随 DDL 落地）：
-- 1) 审核通过同步：START TRANSACTION; 更新 submission.submit_status=2 -> UPSERT hall_daily_perf -> INSERT hall_change_log -> COMMIT;
-- 2) 每晚定时任务重算 hall_perf_submissions.raw_total，修正与 11 项之和偏差 > 0.01 的记录；
-- 3) 排班人日一致性巡检：对比 hall_schedules.attendance_status=1 的人日与 13 张个人表当班厅，差异告警；
-- 4) hall_user_profiles.role=2 与 hall_admin 双向对账，差异记录告警并补齐。

-- =============================================================================
-- 三板块 KPI 汇总视图（全厅 / 营业员端 / 导购端）
-- 与 migrations/001_kpi_summary_view.sql（Postgres 云端版）口径一致；
-- 本段为 MySQL 原型版，供本地校验；线上云端请以 001 迁移脚本为准。
-- 依赖：hall_daily_perf / hall_monthly_target / hall_employees
-- 幂等：先 DROP 再 CREATE，可重复执行；仅视图，无数据改动。
-- =============================================================================
DROP VIEW IF EXISTS v_hall_kpi_summary;
DROP VIEW IF EXISTS v_hall_kpi_person_month;
CREATE VIEW v_hall_kpi_person_month AS
SELECT
  e.person_name AS person_name,
  e.side AS side,
  DATE_FORMAT(dp.work_date, '%Y-%m') AS month_key,
  COUNT(DISTINCT CONCAT(dp.person_name, '@', dp.work_date)) AS attend_days,
  COALESCE(SUM(dp.insurance),0) AS insurance,
  COALESCE(SUM(dp.self_valve),0) AS self_valve,
  COALESCE(SUM(dp.ai_valve),0) AS ai_valve,
  COALESCE(SUM(dp.gas_alarm),0) AS gas_alarm,
  COALESCE(SUM(dp.buried_pipe),0) AS buried_pipe,
  COALESCE(SUM(dp.bluetooth_card),0) AS bluetooth_card,
  COALESCE(SUM(dp.eco_midea),0) AS eco_midea,
  COALESCE(SUM(dp.insulation_head),0) AS insulation_head,
  COALESCE(SUM(dp.geruite),0) AS geruite,
  COALESCE(SUM(dp.e_guard),0) AS e_guard,
  COALESCE(SUM(dp.eco_opai),0) AS eco_opai,
  COALESCE(SUM(dp.raw_total),0) AS total_perf,
  COALESCE((SELECT SUM(t.target) FROM hall_monthly_target t
     WHERE t.person_name=e.person_name
       AND t.year=YEAR(dp.work_date) AND t.month=MONTH(dp.work_date)
       AND t.deleted_at IS NULL),0) AS month_target
FROM hall_daily_perf dp
JOIN hall_employees e ON e.person_name=dp.person_name AND e.deleted_at IS NULL
WHERE dp.deleted_at IS NULL
GROUP BY e.person_name, e.side, DATE_FORMAT(dp.work_date, '%Y-%m');

CREATE VIEW v_hall_kpi_summary AS
SELECT * FROM (
  SELECT
    side AS scope, month_key,
    COUNT(*) AS headcount,
    SUM(attend_days) AS attend_days,
    SUM(total_perf) AS total_perf,
    SUM(month_target) AS total_target,
    ROUND(SUM(total_perf)/NULLIF(SUM(month_target),0),4) AS completion_rate,
    ROUND(SUM(total_perf)/NULLIF(COUNT(*),0),2) AS avg_perf,
    ROUND(SUM(total_perf)/NULLIF(SUM(attend_days),0),2) AS avg_daily_perf
  FROM v_hall_kpi_person_month GROUP BY side, month_key
  UNION ALL
  SELECT
    '全厅' AS scope, month_key,
    SUM(headcount), SUM(attend_days), SUM(total_perf), SUM(total_target),
    ROUND(SUM(total_perf)/NULLIF(SUM(total_target),0),4),
    ROUND(SUM(total_perf)/NULLIF(SUM(headcount),0),2),
    ROUND(SUM(total_perf)/NULLIF(SUM(attend_days),0),2)
  FROM (SELECT side, month_key, COUNT(*) AS headcount, SUM(attend_days) AS attend_days,
               SUM(total_perf) AS total_perf, SUM(month_target) AS total_target
        FROM v_hall_kpi_person_month GROUP BY side, month_key) x
  GROUP BY month_key
) y;
