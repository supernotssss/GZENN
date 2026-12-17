# 广州新奥 · 营业厅劳效看板 — 用户端 / 管理员端扩展设计

> 基线：已上线单页应用（营业厅劳效看板 v2.5），云端数据库已存在 `hall_admin`、`hall_daily_perf`、`hall_monthly_target`、`hall_change_log` 四张表。
> 扩展原则：**不修改任何既有计算逻辑与页面行为**，仅新增弹窗式导航入口、用户端、管理员端及其配套数据模型 / 接口 / 表结构；既有云端表采用「只读复用 + 审批后同步写入」方式接入。
> 统一约定：前端数据模型、后端 DTO、数据库字段一律使用 **snake_case 同名同义**；金额统一 `DECIMAL(12,2)` / JSON `number(2)`；时间统一 `TIMESTAMP` / ISO-8601 字符串。

---

## 第一部分：功能树状图

### 1. 公共入口层（在现有页面新增）
#### 1.1 弹窗式导航栏（PortalNav）
##### 1.1.1 悬浮入口按钮（常驻右下角，不遮挡原有控件）
##### 1.1.2 现有页面内跳转入口（页头徽标区 + 分区导航区，点击均唤起同一弹窗）
##### 1.1.3 弹窗内容：用户端卡片、管理员端卡片、返回看板、权限提示
##### 1.1.4 键盘可访问性：Esc 关闭、点击遮罩关闭、焦点回填
#### 1.2 身份与权限感知
##### 1.2.1 复用现有 WorkBuddy 登录态（`session`）
##### 1.2.2 复用现有 `hall_admin` 白名单判定（`isAdmin`）
##### 1.2.3 未登录时双端只读预览 + 登录后开放提交
##### 1.2.4 管理员端入口对非管理员置灰并提示

### 2. 用户端（员工视角）
#### 2.1 我的看板
##### 2.1.1 我的期间业绩（总业绩 / 四大类 / 十一项）
##### 2.1.2 我的指标完成率（月目标来自 `hall_monthly_target`）
##### 2.1.3 我的 F 分与同侪排名（复用现有 F 计算结果，只读）
##### 2.1.4 我的出勤与当班厅（来自我的排班）
#### 2.2 业绩数据提交
##### 2.2.1 按日期填写十一项业绩（`work_date` + 11 个数值字段）
##### 2.2.2 本地校验（日期范围、非负、两位小数、合计一致性）
##### 2.2.3 提交为「待审核」或暂存为「草稿」
##### 2.2.4 重复提交拦截（同人同日唯一）
#### 2.3 提交状态查看
##### 2.3.1 按日期区间 / 状态筛选我的提交
##### 2.3.2 状态时间线：草稿 → 待审核 → 已通过 / 已驳回
##### 2.3.3 驳回原因展示与重新编辑提交
##### 2.3.4 待审核记录撤回
#### 2.4 我的排班
##### 2.4.1 按周 / 月查看我的排班表
##### 2.4.2 当班营业厅、班次、出勤状态
##### 2.4.3 排班变更提示（只读）

### 3. 管理员端（营业厅管理视角）
#### 3.1 业务数据总览
##### 3.1.1 全员业绩完成率概览
##### 3.1.2 待审核事项计数（业绩提交 / 指标提交 / 排班）
##### 3.1.3 数据同步状态（云端 / 内嵌快照）
#### 3.2 全员排班表管理
##### 3.2.1 按日期区间 / 营业厅 / 人员查询排班
##### 3.2.2 单行新增、编辑、删除（软删除）
##### 3.2.3 批量导入 / 批量提交（单次 ≤ 500 行）
##### 3.2.4 排班提交审核（通过 / 驳回 + 意见）
##### 3.2.5 与 F 分「当班营业厅」人日口径对齐校验
#### 3.3 业绩数据管理
##### 3.3.1 已通过业绩查询（复用 `hall_daily_perf`）
##### 3.3.2 管理员代录 / 修正（写入提交表，审批后同步）
##### 3.3.3 用户提交审核（通过后事务同步到 `hall_daily_perf`）
##### 3.3.4 修改留痕（复用 `hall_change_log` + `hall_operation_logs`）
#### 3.4 指标数据管理
##### 3.4.1 月度指标维护（复用 `hall_monthly_target`）
##### 3.4.2 指标变更提交与审核（`hall_target_submissions`）
##### 3.4.3 营业厅层级目标维护（`hall_halls.target_amount`）
#### 3.5 关键操作管理
##### 3.5.1 员工档案维护（在职 / 离职、所属业务端）
##### 3.5.2 用户角色授权 / 取消管理员（与 `hall_admin` 双写）
##### 3.5.3 操作审计日志查询
##### 3.5.4 营业厅字典维护

### 4. 既有看板（保持不变）
#### 4.1 F 分公平分（人日归属）
#### 4.2 权重配置 / 单项 / 总劳效 / 四大类 / 日劳效 / 结构对比 / 总表
#### 4.3 口径对比 / 版本记录 / 云端同步 / CSV 导出 / 打印

---

## 第二部分：实体分析

| 实体(中文) | 字段名 | 类型 | 必填 | 说明 | 枚举值/关联 |
|---|---|---|---|---|---|
| 员工 | id | BIGINT UNSIGNED | 是 | 主键 | — |
| 员工 | employee_no | VARCHAR(32) | 是 | 工号 | 唯一（含 deleted_at） |
| 员工 | person_name | VARCHAR(64) | 是 | 姓名，与现有业绩表同名 | 唯一（含 deleted_at） |
| 员工 | side | VARCHAR(16) | 是 | 业务体系 | 营业员端 / 导购端 |
| 员工 | default_hall_code | VARCHAR(16) | 否 | 默认营业厅 | 关联 `hall_halls.hall_code` |
| 员工 | phone | CHAR(11) | 否 | 手机号 | 11 位 |
| 员工 | status | TINYINT | 是 | 在职状态 | 0-离职/禁用, 1-在职/启用 |
| 用户档案 | id | BIGINT UNSIGNED | 是 | 主键 | — |
| 用户档案 | user_id | VARCHAR(64) | 是 | 登录主体 ID | 与 `hall_admin.user_id` 逻辑关联 |
| 用户档案 | employee_id | BIGINT UNSIGNED | 否 | 绑定的员工 | 关联 `hall_employees.id` |
| 用户档案 | role | TINYINT | 是 | 角色 | 1-普通用户, 2-管理员 |
| 用户档案 | status | TINYINT | 是 | 账号状态 | 0-禁用, 1-启用 |
| 营业厅 | id | BIGINT UNSIGNED | 是 | 主键 | — |
| 营业厅 | hall_code | VARCHAR(16) | 是 | 厅编码 | SGL-曙光路 / SL-狮岭 / FHN-凤凰南 |
| 营业厅 | hall_name | VARCHAR(64) | 是 | 厅名称 | 与 F 分 hall_targets 键一致 |
| 营业厅 | target_amount | DECIMAL(12,2) | 否 | 厅层级目标金额 | 冗余自 F 分配置 |
| 排班 | id | BIGINT UNSIGNED | 是 | 主键 | — |
| 排班 | work_date | DATE | 是 | 排班日期 | 2016 起，业务期 2026 |
| 排班 | employee_id | BIGINT UNSIGNED | 是 | 员工 | 关联 `hall_employees.id` |
| 排班 | person_name | VARCHAR(64) | 是 | 姓名（冗余，源 employees.person_name） | — |
| 排班 | side | VARCHAR(16) | 是 | 业务端（冗余） | 营业员端 / 导购端 |
| 排班 | hall_code | VARCHAR(16) | 是 | 当班厅 | 关联 `hall_halls.hall_code` |
| 排班 | hall_name | VARCHAR(64) | 是 | 厅名（冗余，源 halls.hall_name） | F 分按人日归属依据 |
| 排班 | shift_code | VARCHAR(16) | 是 | 班次 | 早班 / 晚班 / 全天 / 休息 |
| 排班 | attendance_status | TINYINT | 是 | 出勤状态 | 0-休息, 1-出勤 |
| 排班 | submit_status | TINYINT | 是 | 提交状态 | 0-草稿, 1-待审核, 2-已通过, 3-已驳回 |
| 排班 | submitter_user_id | VARCHAR(64) | 否 | 提交人 | 关联登录主体 |
| 排班 | reviewer_user_id | VARCHAR(64) | 否 | 审核人 | 关联登录主体 |
| 排班 | source | TINYINT | 是 | 来源 | 1-管理员录入, 2-批量导入, 3-用户填报 |
| 排班 | remark | VARCHAR(255) | 否 | 备注 | — |
| 业绩提交 | id | BIGINT UNSIGNED | 是 | 主键 | — |
| 业绩提交 | work_date | DATE | 是 | 业绩日期 | 同人同日唯一 |
| 业绩提交 | employee_id | BIGINT UNSIGNED | 是 | 员工 | 关联 `hall_employees.id` |
| 业绩提交 | person_name | VARCHAR(64) | 是 | 姓名（冗余） | — |
| 业绩提交 | side | VARCHAR(16) | 是 | 业务端（冗余） | — |
| 业绩提交 | insurance | DECIMAL(12,2) | 是 | 保险 | 与现有 `hall_daily_perf` 同名列 |
| 业绩提交 | self_valve | DECIMAL(12,2) | 是 | 自闭阀 | 同上 |
| 业绩提交 | ai_valve | DECIMAL(12,2) | 是 | AI安全阀 | 同上 |
| 业绩提交 | gas_alarm | DECIMAL(12,2) | 是 | 燃气报警器 | 同上 |
| 业绩提交 | buried_pipe | DECIMAL(12,2) | 是 | 管道暗埋 | 同上 |
| 业绩提交 | bluetooth_card | DECIMAL(12,2) | 是 | 蓝牙卡 | 同上 |
| 业绩提交 | eco_midea | DECIMAL(12,2) | 是 | 生态美的 | 同上 |
| 业绩提交 | insulation_head | DECIMAL(12,2) | 是 | 绝缘头 | 同上 |
| 业绩提交 | geruite | DECIMAL(12,2) | 是 | 格瑞泰 | 同上 |
| 业绩提交 | e_guard | DECIMAL(12,2) | 是 | E安卫士 | 同上 |
| 业绩提交 | eco_opai | DECIMAL(12,2) | 是 | 生态欧派 | 同上 |
| 业绩提交 | raw_total | DECIMAL(12,2) | 是 | 合计 | 等于 11 项之和 |
| 业绩提交 | submit_status | TINYINT | 是 | 提交状态 | 0/1/2/3 |
| 业绩提交 | submitter_user_id | VARCHAR(64) | 否 | 提交人 | — |
| 业绩提交 | submitted_at | TIMESTAMP | 否 | 提交时间 | — |
| 业绩提交 | reviewer_user_id | VARCHAR(64) | 否 | 审核人 | — |
| 业绩提交 | reviewed_at | TIMESTAMP | 否 | 审核时间 | — |
| 业绩提交 | review_remark | VARCHAR(255) | 否 | 审核意见 | 驳回必填 |
| 业绩提交 | source | TINYINT | 是 | 来源 | 1-用户提交, 2-管理员代录, 3-批量导入 |
| 月度指标 | id | BIGINT UNSIGNED | 是 | 主键 | 现有表 `hall_monthly_target` |
| 月度指标 | person_name | VARCHAR(64) | 是 | 员工姓名 | — |
| 月度指标 | year | SMALLINT UNSIGNED | 是 | 年度 | 2026 |
| 月度指标 | month | TINYINT UNSIGNED | 是 | 月份 | 1-12 |
| 月度指标 | target | DECIMAL(12,2) | 是 | 指标金额 | > 0 |
| 指标提交 | id | BIGINT UNSIGNED | 是 | 主键 | — |
| 指标提交 | year / month | SMALLINT / TINYINT | 是 | 年月 | 同人同月唯一 |
| 指标提交 | employee_id / person_name / side | BIGINT / VARCHAR / VARCHAR | 是 | 员工信息 | 冗余 |
| 指标提交 | target | DECIMAL(12,2) | 是 | 提交指标 | — |
| 指标提交 | submit_status / submitter_user_id / reviewer_user_id / review_remark | TINYINT / VARCHAR / VARCHAR / VARCHAR | 部分 | 审核流字段 | 同业绩提交 |
| 操作审计 | id | BIGINT UNSIGNED | 是 | 主键 | — |
| 操作审计 | operator_user_id / operator_name | VARCHAR(64) | 是 | 操作人 | — |
| 操作审计 | action_code | VARCHAR(64) | 是 | 动作码 | schedule.create / perf.review ... |
| 操作审计 | target_type / target_id | VARCHAR(32) / BIGINT | 否 | 目标对象 | — |
| 操作审计 | detail | JSON | 否 | 变更明细 | 前后值 |
| 操作审计 | client_ip | VARCHAR(64) | 否 | 来源 IP | — |

---

## 第三部分：MySQL 8.0 DDL

```sql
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
```

---

## 第四部分：数据库 ER 图（Mermaid）

```mermaid
erDiagram
    HALL_EMPLOYEES ||--o{ HALL_USER_PROFILES : "绑定登录主体"
    HALL_EMPLOYEES ||--o{ HALL_SCHEDULES : "全员排班"
    HALL_EMPLOYEES ||--o{ HALL_PERF_SUBMISSIONS : "业绩提交"
    HALL_EMPLOYEES ||--o{ HALL_TARGET_SUBMISSIONS : "指标提交"
    HALL_EMPLOYEES ||--o{ HALL_DAILY_PERF : "姓名对齐"
    HALL_EMPLOYEES ||--o{ HALL_MONTHLY_TARGET : "姓名对齐"
    HALL_HALLS ||--o{ HALL_SCHEDULES : "当班厅"
    HALL_PERF_SUBMISSIONS ||--o| HALL_DAILY_PERF : "审核通过同步"
    HALL_TARGET_SUBMISSIONS ||--o| HALL_MONTHLY_TARGET : "审核通过同步"
    HALL_PERF_SUBMISSIONS ||--o{ HALL_CHANGE_LOG : "字段留痕"
    HALL_USER_PROFILES ||--o| HALL_ADMIN : "user_id 双写兼容"

    HALL_EMPLOYEES {
        bigint id PK
        varchar employee_no UK
        varchar person_name UK
        varchar side
        varchar default_hall_code FK
        char phone
        tinyint status
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }
    HALL_USER_PROFILES {
        bigint id PK
        varchar user_id UK
        bigint employee_id FK
        tinyint role
        tinyint status
        timestamp last_login_at
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }
    HALL_HALLS {
        bigint id PK
        varchar hall_code UK
        varchar hall_name UK
        decimal target_amount
        tinyint status
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }
    HALL_SCHEDULES {
        bigint id PK
        date work_date
        bigint employee_id FK
        varchar person_name
        varchar side
        varchar hall_code FK
        varchar hall_name
        varchar shift_code
        tinyint attendance_status
        tinyint submit_status
        varchar submitter_user_id
        varchar reviewer_user_id
        timestamp reviewed_at
        tinyint source
        varchar remark
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }
    HALL_PERF_SUBMISSIONS {
        bigint id PK
        date work_date
        bigint employee_id FK
        varchar person_name
        varchar side
        decimal insurance
        decimal self_valve
        decimal ai_valve
        decimal gas_alarm
        decimal buried_pipe
        decimal bluetooth_card
        decimal eco_midea
        decimal insulation_head
        decimal geruite
        decimal e_guard
        decimal eco_opai
        decimal raw_total
        tinyint submit_status
        varchar submitter_user_id
        timestamp submitted_at
        varchar reviewer_user_id
        timestamp reviewed_at
        varchar review_remark
        tinyint source
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }
    HALL_TARGET_SUBMISSIONS {
        bigint id PK
        smallint year
        tinyint month
        bigint employee_id FK
        varchar person_name
        varchar side
        decimal target
        tinyint submit_status
        varchar submitter_user_id
        timestamp submitted_at
        varchar reviewer_user_id
        timestamp reviewed_at
        varchar review_remark
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }
    HALL_MONTHLY_TARGET {
        bigint id PK
        varchar person_name
        smallint year
        tinyint month
        decimal target
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }
    HALL_DAILY_PERF {
        bigint id PK
        date work_date
        varchar person_name
        varchar side
        decimal raw_total
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }
    HALL_CHANGE_LOG {
        bigint id PK
        date work_date
        varchar person_name
        varchar field_name
        varchar old_value
        varchar new_value
        varchar editor_name
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }
    HALL_OPERATION_LOGS {
        bigint id PK
        varchar operator_user_id
        varchar operator_name
        varchar action_code
        varchar target_type
        bigint target_id
        json detail
        varchar client_ip
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }
    HALL_ADMIN {
        bigint id PK
        varchar user_id UK
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
    }
```

---

## 第五部分：OpenAPI 3.0 JSON（可导入 Apifox）

```json
{
  "openapi": "3.0.3",
  "info": {
    "title": "广州新奥营业厅看板 · 用户端/管理端 API",
    "version": "1.0.0",
    "description": "统一响应 {code,message,data,traceId}；分页 page 从 1 开始、size 默认 20 上限 100；排序 sort=+created_at,-updated_at；过滤 filter.field=value；搜索 q=keyword。鉴权 Bearer JWT。敏感接口限流 60 次/分钟；请求携带 X-Request-Id 防重放（缓存 5 分钟）；响应支持 Gzip 与 ETag。审核通过类写操作返回 202 + Location 指向状态查询接口。",
    "contact": {
      "name": "广州新奥营业厅"
    }
  },
  "servers": [
    {
      "url": "https://wbapp-nsiy9rtoyypi0fd5r9q1kj.app.workbuddy.host/api/v1",
      "description": "生产环境"
    },
    {
      "url": "http://localhost:8080/api/v1",
      "description": "本地联调"
    }
  ],
  "tags": [
    {
      "name": "公共",
      "description": "身份、字典与配置"
    },
    {
      "name": "用户端",
      "description": "员工视角：我的看板、业绩提交、状态查看、我的排班"
    },
    {
      "name": "管理员端",
      "description": "管理视角：排班、业绩、指标、角色与审计"
    }
  ],
  "security": [
    {
      "BearerAuth": []
    }
  ],
  "paths": {
    "/auth/me": {
      "get": {
        "tags": [
          "公共"
        ],
        "summary": "获取当前登录用户档案与角色",
        "description": "前端据此决定进入用户端或管理员端；role=2 且 status=1 时展示管理员入口。与 hall_admin 白名单以 role 为准，双写保持一致。",
        "operationId": "getCurrentUser",
        "responses": {
          "200": {
            "description": "成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/UserProfileVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "401": {
            "$ref": "#/components/responses/Unauthorized"
          },
          "500": {
            "$ref": "#/components/responses/ServerError"
          }
        }
      }
    },
    "/dictionaries/halls": {
      "get": {
        "tags": [
          "公共"
        ],
        "summary": "营业厅字典",
        "description": "返回曙光路/狮岭/凤凰南三厅编码、名称与厅目标；用于排班厅别下拉与 F 分口径说明。",
        "operationId": "listHalls",
        "responses": {
          "200": {
            "description": "成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "type": "array",
                          "items": {
                            "$ref": "#/components/schemas/HallVO"
                          }
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "401": {
            "$ref": "#/components/responses/Unauthorized"
          }
        }
      }
    },
    "/dictionaries/perf-items": {
      "get": {
        "tags": [
          "公共"
        ],
        "summary": "十一项业绩字段字典",
        "description": "前端表单与后端校验共用同一份字段清单，避免前后端字段漂移；顺序与 hall_daily_perf 列顺序一致。",
        "operationId": "listPerfItems",
        "responses": {
          "200": {
            "description": "成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "type": "array",
                          "items": {
                            "$ref": "#/components/schemas/PerfItemVO"
                          }
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "401": {
            "$ref": "#/components/responses/Unauthorized"
          }
        }
      }
    },
    "/me/dashboard": {
      "get": {
        "tags": [
          "用户端"
        ],
        "summary": "我的看板汇总",
        "description": "只读。复用现有 F 分与排名计算结果，不重新实现公式；指标取 hall_monthly_target 已通过数据。",
        "operationId": "getMyDashboard",
        "parameters": [
          {
            "name": "period",
            "in": "query",
            "schema": {
              "type": "string",
              "enum": [
                "day",
                "week",
                "month",
                "quarter",
                "half",
                "all"
              ],
              "example": "month"
            },
            "description": "统计期间，默认 month"
          },
          {
            "name": "year",
            "in": "query",
            "schema": {
              "type": "integer",
              "example": 2026
            },
            "description": "指标年度"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/DashboardVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "401": {
            "$ref": "#/components/responses/Unauthorized"
          }
        }
      }
    },
    "/me/schedules": {
      "get": {
        "tags": [
          "用户端"
        ],
        "summary": "我的排班列表",
        "description": "仅返回当前登录主体绑定员工的排班，且只展示 submit_status=2 已通过记录；不暴露全员数据。",
        "operationId": "listMySchedules",
        "parameters": [
          {
            "name": "start_date",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date",
              "example": "2026-12-01"
            }
          },
          {
            "name": "end_date",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date",
              "example": "2026-12-31"
            }
          },
          {
            "$ref": "#/components/parameters/PageParam"
          },
          {
            "$ref": "#/components/parameters/SizeParam"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/ScheduleListVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "401": {
            "$ref": "#/components/responses/Unauthorized"
          }
        }
      }
    },
    "/me/perf-submissions": {
      "get": {
        "tags": [
          "用户端"
        ],
        "summary": "我的业绩提交列表",
        "description": "支持按日期区间与状态筛选；仅当前用户自己的记录。",
        "operationId": "listMyPerfSubmissions",
        "parameters": [
          {
            "name": "work_date_from",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date",
              "example": "2026-12-01"
            }
          },
          {
            "name": "work_date_to",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date",
              "example": "2026-12-31"
            }
          },
          {
            "name": "submit_status",
            "in": "query",
            "schema": {
              "type": "integer",
              "enum": [
                0,
                1,
                2,
                3
              ]
            },
            "description": "0-草稿 1-待审核 2-已通过 3-已驳回"
          },
          {
            "$ref": "#/components/parameters/PageParam"
          },
          {
            "$ref": "#/components/parameters/SizeParam"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/PerfSubmissionListVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "401": {
            "$ref": "#/components/responses/Unauthorized"
          }
        }
      },
      "post": {
        "tags": [
          "用户端"
        ],
        "summary": "提交每日业绩",
        "description": "同人同日唯一。submit=true 直接进入待审核；否则存草稿。raw_total 服务端重算并校验，偏差 > 0.01 返回 400。审核通过前不影响看板数据。",
        "operationId": "createMyPerfSubmission",
        "parameters": [
          {
            "$ref": "#/components/parameters/RequestIdHeader"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/PerfSubmissionCreateRequest"
              }
            }
          }
        },
        "responses": {
          "201": {
            "description": "创建成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/PerfSubmissionVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "400": {
            "$ref": "#/components/responses/BadRequest"
          },
          "409": {
            "description": "同人同日已存在提交",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ErrorResponse"
                },
                "example": {
                  "code": 30003,
                  "message": "该日期已存在业绩提交，请编辑原记录",
                  "data": null,
                  "traceId": "7f3a..."
                }
              }
            }
          },
          "401": {
            "$ref": "#/components/responses/Unauthorized"
          },
          "429": {
            "$ref": "#/components/responses/TooManyRequests"
          }
        }
      }
    },
    "/me/perf-submissions/{submission_id}": {
      "get": {
        "tags": [
          "用户端"
        ],
        "summary": "业绩提交详情",
        "description": "返回状态时间线与审核意见；仅本人可见。",
        "operationId": "getMyPerfSubmission",
        "parameters": [
          {
            "name": "submission_id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "integer",
              "format": "int64",
              "example": 1001
            }
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/PerfSubmissionVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "404": {
            "$ref": "#/components/responses/NotFound"
          }
        }
      },
      "put": {
        "tags": [
          "用户端"
        ],
        "summary": "修改业绩提交",
        "description": "仅 submit_status 为 0-草稿 或 3-已驳回 时可改；改动后重新提交需再次审核。已通过记录锁定，用户不可修改。",
        "operationId": "updateMyPerfSubmission",
        "parameters": [
          {
            "name": "submission_id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "integer",
              "format": "int64"
            }
          },
          {
            "$ref": "#/components/parameters/RequestIdHeader"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/PerfSubmissionCreateRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "更新成功",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ApiResponseBase"
                }
              }
            }
          },
          "400": {
            "$ref": "#/components/responses/BadRequest"
          },
          "403": {
            "$ref": "#/components/responses/Forbidden"
          }
        }
      }
    },
    "/me/perf-submissions/{submission_id}/withdraw": {
      "post": {
        "tags": [
          "用户端"
        ],
        "summary": "撤回待审核提交",
        "description": "状态 1-待审核 -> 0-草稿；仅提交人本人可操作。",
        "operationId": "withdrawMyPerfSubmission",
        "parameters": [
          {
            "name": "submission_id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "integer",
              "format": "int64"
            }
          }
        ],
        "responses": {
          "200": {
            "description": "撤回成功",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ApiResponseBase"
                }
              }
            }
          },
          "403": {
            "$ref": "#/components/responses/Forbidden"
          }
        }
      }
    },
    "/admin/employees": {
      "get": {
        "tags": [
          "管理员端"
        ],
        "summary": "员工列表",
        "description": "仅 role=2 管理员可访问；支持按 side/status/q 筛选。",
        "operationId": "listEmployees",
        "parameters": [
          {
            "name": "side",
            "in": "query",
            "schema": {
              "type": "string",
              "enum": [
                "营业员端",
                "导购端"
              ]
            }
          },
          {
            "name": "status",
            "in": "query",
            "schema": {
              "type": "integer",
              "enum": [
                0,
                1
              ]
            }
          },
          {
            "$ref": "#/components/parameters/SearchParam"
          },
          {
            "$ref": "#/components/parameters/PageParam"
          },
          {
            "$ref": "#/components/parameters/SizeParam"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/EmployeeListVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "403": {
            "$ref": "#/components/responses/Forbidden"
          }
        }
      },
      "post": {
        "tags": [
          "管理员端"
        ],
        "summary": "新增员工",
        "description": "person_name 全库唯一（含软删记录由应用层校验）；创建后可在用户档案中绑定登录主体。",
        "operationId": "createEmployee",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/EmployeeCreateRequest"
              }
            }
          }
        },
        "responses": {
          "201": {
            "description": "创建成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/EmployeeVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "400": {
            "$ref": "#/components/responses/BadRequest"
          },
          "403": {
            "$ref": "#/components/responses/Forbidden"
          }
        }
      }
    },
    "/admin/employees/{employee_id}": {
      "put": {
        "tags": [
          "管理员端"
        ],
        "summary": "修改员工",
        "operationId": "updateEmployee",
        "parameters": [
          {
            "name": "employee_id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "integer",
              "format": "int64"
            }
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/EmployeeCreateRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "更新成功",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ApiResponseBase"
                }
              }
            }
          },
          "403": {
            "$ref": "#/components/responses/Forbidden"
          }
        }
      },
      "delete": {
        "tags": [
          "管理员端"
        ],
        "summary": "软删除员工",
        "description": "逻辑删除；存在未审核提交时拒绝删除，需先处理再删除。",
        "operationId": "deleteEmployee",
        "parameters": [
          {
            "name": "employee_id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "integer",
              "format": "int64"
            }
          }
        ],
        "responses": {
          "200": {
            "description": "删除成功",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ApiResponseBase"
                }
              }
            }
          },
          "409": {
            "description": "存在未处理业务数据",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ErrorResponse"
                }
              }
            }
          }
        }
      }
    },
    "/admin/schedules": {
      "get": {
        "tags": [
          "管理员端"
        ],
        "summary": "全员排班表查询",
        "description": "支持日期区间、营业厅、人员、状态筛选；排序默认 work_date 升序。",
        "operationId": "listSchedules",
        "parameters": [
          {
            "name": "start_date",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date",
              "example": "2026-12-01"
            }
          },
          {
            "name": "end_date",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date",
              "example": "2026-12-31"
            }
          },
          {
            "name": "hall_code",
            "in": "query",
            "schema": {
              "type": "string",
              "enum": [
                "SGL",
                "SL",
                "FHN"
              ]
            }
          },
          {
            "name": "employee_id",
            "in": "query",
            "schema": {
              "type": "integer",
              "format": "int64"
            }
          },
          {
            "name": "submit_status",
            "in": "query",
            "schema": {
              "type": "integer",
              "enum": [
                0,
                1,
                2,
                3
              ]
            }
          },
          {
            "$ref": "#/components/parameters/PageParam"
          },
          {
            "$ref": "#/components/parameters/SizeParam"
          },
          {
            "$ref": "#/components/parameters/SortParam"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/ScheduleListVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "403": {
            "$ref": "#/components/responses/Forbidden"
          }
        }
      },
      "post": {
        "tags": [
          "管理员端"
        ],
        "summary": "新增排班",
        "description": "同人同日唯一；hall_code 必须在营业厅字典中存在；attendance_status=1 时 shift_code 不可为休息。",
        "operationId": "createSchedule",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ScheduleCreateRequest"
              }
            }
          }
        },
        "responses": {
          "201": {
            "description": "创建成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/ScheduleVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "400": {
            "$ref": "#/components/responses/BadRequest"
          },
          "403": {
            "$ref": "#/components/responses/Forbidden"
          }
        }
      }
    },
    "/admin/schedules/batch": {
      "post": {
        "tags": [
          "管理员端"
        ],
        "summary": "批量提交排班",
        "description": "单次最多 500 行；服务端按 work_date+employee_id 去重后整批写入，任一行校验失败整批回滚；异步返回 202 + Location。",
        "operationId": "batchCreateSchedules",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ScheduleBatchRequest"
              }
            }
          }
        },
        "responses": {
          "202": {
            "description": "已受理",
            "headers": {
              "Location": {
                "description": "批次状态查询地址",
                "schema": {
                  "type": "string",
                  "example": "/api/v1/admin/schedules/batches/9001"
                }
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ApiResponseBase"
                }
              }
            }
          },
          "400": {
            "$ref": "#/components/responses/BadRequest"
          }
        }
      }
    },
    "/admin/schedules/{schedule_id}": {
      "put": {
        "tags": [
          "管理员端"
        ],
        "summary": "修改排班",
        "operationId": "updateSchedule",
        "parameters": [
          {
            "name": "schedule_id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "integer",
              "format": "int64"
            }
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ScheduleCreateRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "更新成功",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ApiResponseBase"
                }
              }
            }
          },
          "403": {
            "$ref": "#/components/responses/Forbidden"
          }
        }
      },
      "delete": {
        "tags": [
          "管理员端"
        ],
        "summary": "软删除排班",
        "description": "逻辑删除；同步写入 hall_operation_logs，记录删除前快照。",
        "operationId": "deleteSchedule",
        "parameters": [
          {
            "name": "schedule_id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "integer",
              "format": "int64"
            }
          }
        ],
        "responses": {
          "200": {
            "description": "删除成功",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ApiResponseBase"
                }
              }
            }
          }
        }
      }
    },
    "/admin/schedules/{schedule_id}/review": {
      "post": {
        "tags": [
          "管理员端"
        ],
        "summary": "审核排班",
        "description": "submit_status 1 -> 2 或 3；驳回时 review_remark 必填；通过后用户端可见。",
        "operationId": "reviewSchedule",
        "parameters": [
          {
            "name": "schedule_id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "integer",
              "format": "int64"
            }
          },
          {
            "$ref": "#/components/parameters/RequestIdHeader"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ReviewRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "审核完成",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ApiResponseBase"
                }
              }
            }
          },
          "400": {
            "$ref": "#/components/responses/BadRequest"
          },
          "403": {
            "$ref": "#/components/responses/Forbidden"
          }
        }
      }
    },
    "/admin/perf-submissions": {
      "get": {
        "tags": [
          "管理员端"
        ],
        "summary": "业绩提交审核列表",
        "description": "可按状态/日期/人员筛选；默认展示 submit_status=1 待审核。",
        "operationId": "listPerfSubmissionsForReview",
        "parameters": [
          {
            "name": "submit_status",
            "in": "query",
            "schema": {
              "type": "integer",
              "enum": [
                0,
                1,
                2,
                3
              ],
              "default": 1
            }
          },
          {
            "name": "work_date_from",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date"
            }
          },
          {
            "name": "work_date_to",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date"
            }
          },
          {
            "$ref": "#/components/parameters/SearchParam"
          },
          {
            "$ref": "#/components/parameters/PageParam"
          },
          {
            "$ref": "#/components/parameters/SizeParam"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/PerfSubmissionListVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "403": {
            "$ref": "#/components/responses/Forbidden"
          }
        }
      },
      "post": {
        "tags": [
          "管理员端"
        ],
        "summary": "管理员代录业绩",
        "description": "管理员录入历史或补录业绩，写入提交表并直接进入待审核，审核通过后同步 hall_daily_perf；与用户提交使用同一校验规则。",
        "operationId": "adminCreatePerfSubmission",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/PerfSubmissionCreateRequest"
              }
            }
          }
        },
        "responses": {
          "201": {
            "description": "创建成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/PerfSubmissionVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "400": {
            "$ref": "#/components/responses/BadRequest"
          },
          "403": {
            "$ref": "#/components/responses/Forbidden"
          }
        }
      }
    },
    "/admin/perf-submissions/{submission_id}/review": {
      "post": {
        "tags": [
          "管理员端"
        ],
        "summary": "审核业绩提交",
        "description": "核心难点：通过后必须在一个数据库事务内完成 submission 状态更新、hall_daily_perf UPSERT、hall_change_log 字段级留痕、hall_operation_logs 审计；失败整体回滚。通过后在看板端立即生效。",
        "operationId": "reviewPerfSubmission",
        "parameters": [
          {
            "name": "submission_id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "integer",
              "format": "int64"
            }
          },
          {
            "$ref": "#/components/parameters/RequestIdHeader"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ReviewRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "审核完成",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ApiResponseBase"
                }
              }
            }
          },
          "400": {
            "$ref": "#/components/responses/BadRequest"
          },
          "409": {
            "description": "记录已被其他管理员处理",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ErrorResponse"
                }
              }
            }
          }
        }
      }
    },
    "/admin/daily-perf": {
      "get": {
        "tags": [
          "管理员端"
        ],
        "summary": "查询已生效业绩宽表",
        "description": "直接读取现有 hall_daily_perf，供管理员核对看板数据与提交数据是否一致。",
        "operationId": "listDailyPerf",
        "parameters": [
          {
            "name": "work_date_from",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date"
            }
          },
          {
            "name": "work_date_to",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date"
            }
          },
          {
            "$ref": "#/components/parameters/SearchParam"
          },
          {
            "$ref": "#/components/parameters/PageParam"
          },
          {
            "$ref": "#/components/parameters/SizeParam"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/DailyPerfListVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          }
        }
      }
    },
    "/admin/monthly-targets": {
      "get": {
        "tags": [
          "管理员端"
        ],
        "summary": "月度指标列表",
        "description": "读取 hall_monthly_target；看板指标口径不变。",
        "operationId": "listMonthlyTargets",
        "parameters": [
          {
            "name": "year",
            "in": "query",
            "schema": {
              "type": "integer",
              "example": 2026
            }
          },
          {
            "name": "month",
            "in": "query",
            "schema": {
              "type": "integer",
              "minimum": 1,
              "maximum": 12
            }
          },
          {
            "$ref": "#/components/parameters/PageParam"
          },
          {
            "$ref": "#/components/parameters/SizeParam"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/MonthlyTargetListVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          }
        }
      },
      "post": {
        "tags": [
          "管理员端"
        ],
        "summary": "新增/覆盖月度指标",
        "description": "同人同年月唯一；建议通过 hall_target_submissions 审核后同步调用本接口写入，避免指标口径漂移。",
        "operationId": "createMonthlyTarget",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/MonthlyTargetCreateRequest"
              }
            }
          }
        },
        "responses": {
          "201": {
            "description": "创建成功",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ApiResponseBase"
                }
              }
            }
          },
          "400": {
            "$ref": "#/components/responses/BadRequest"
          }
        }
      }
    },
    "/admin/monthly-targets/{target_id}": {
      "put": {
        "tags": [
          "管理员端"
        ],
        "summary": "修改月度指标",
        "operationId": "updateMonthlyTarget",
        "parameters": [
          {
            "name": "target_id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "integer",
              "format": "int64"
            }
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/MonthlyTargetCreateRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "更新成功",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ApiResponseBase"
                }
              }
            }
          }
        }
      },
      "delete": {
        "tags": [
          "管理员端"
        ],
        "summary": "软删除月度指标",
        "operationId": "deleteMonthlyTarget",
        "parameters": [
          {
            "name": "target_id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "integer",
              "format": "int64"
            }
          }
        ],
        "responses": {
          "200": {
            "description": "删除成功",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ApiResponseBase"
                }
              }
            }
          }
        }
      }
    },
    "/admin/target-submissions": {
      "get": {
        "tags": [
          "管理员端"
        ],
        "summary": "指标变更提交列表",
        "operationId": "listTargetSubmissions",
        "parameters": [
          {
            "name": "submit_status",
            "in": "query",
            "schema": {
              "type": "integer",
              "enum": [
                0,
                1,
                2,
                3
              ]
            }
          },
          {
            "$ref": "#/components/parameters/PageParam"
          },
          {
            "$ref": "#/components/parameters/SizeParam"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/TargetSubmissionListVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          }
        }
      }
    },
    "/admin/target-submissions/{submission_id}/review": {
      "post": {
        "tags": [
          "管理员端"
        ],
        "summary": "审核指标变更",
        "description": "通过后事务同步 hall_monthly_target 并写审计日志。",
        "operationId": "reviewTargetSubmission",
        "parameters": [
          {
            "name": "submission_id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "integer",
              "format": "int64"
            }
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/ReviewRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "审核完成",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ApiResponseBase"
                }
              }
            }
          }
        }
      }
    },
    "/admin/users/{user_id}/role": {
      "put": {
        "tags": [
          "管理员端"
        ],
        "summary": "授予或取消管理员角色",
        "description": "关键操作：必须二次确认；同步更新 hall_user_profiles.role 与 hall_admin 白名单；操作人不能取消自己的管理员角色。",
        "operationId": "updateUserRole",
        "parameters": [
          {
            "name": "user_id",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "example": "usr_123"
            }
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/RoleUpdateRequest"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "更新成功",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/ApiResponseBase"
                }
              }
            }
          },
          "403": {
            "$ref": "#/components/responses/Forbidden"
          }
        }
      }
    },
    "/admin/operation-logs": {
      "get": {
        "tags": [
          "管理员端"
        ],
        "summary": "操作审计日志",
        "description": "记录所有管理员关键操作与字段级变更；支持 action_code / 操作人 / 时间区间筛选。",
        "operationId": "listOperationLogs",
        "parameters": [
          {
            "name": "action_code",
            "in": "query",
            "schema": {
              "type": "string",
              "example": "perf.review"
            }
          },
          {
            "name": "operator_user_id",
            "in": "query",
            "schema": {
              "type": "string"
            }
          },
          {
            "name": "start_date",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date"
            }
          },
          {
            "name": "end_date",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date"
            }
          },
          {
            "$ref": "#/components/parameters/PageParam"
          },
          {
            "$ref": "#/components/parameters/SizeParam"
          }
        ],
        "responses": {
          "200": {
            "description": "成功",
            "content": {
              "application/json": {
                "schema": {
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/ApiResponseBase"
                    },
                    {
                      "type": "object",
                      "properties": {
                        "data": {
                          "$ref": "#/components/schemas/OperationLogListVO"
                        }
                      }
                    }
                  ]
                }
              }
            }
          }
        }
      }
    },
    "/api/v1/config/schedule-link": {
      "get": {
        "tags": [
          "Config"
        ],
        "summary": "查询排班关联强制开关",
        "security": [
          {
            "bearerAuth": []
          }
        ],
        "responses": {
          "200": {
            "description": "ok",
            "content": {
              "application/json": {
                "schema": {
                  "type": "object",
                  "properties": {
                    "code": {
                      "type": "integer"
                    },
                    "data": {
                      "type": "object",
                      "properties": {
                        "require_schedule_link": {
                          "type": "boolean",
                          "example": true
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      },
      "put": {
        "tags": [
          "Config"
        ],
        "summary": "管理员修改排班关联强制开关",
        "security": [
          {
            "bearerAuth": []
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "type": "object",
                "required": [
                  "require_schedule_link"
                ],
                "properties": {
                  "require_schedule_link": {
                    "type": "boolean",
                    "example": true
                  }
                }
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "ok"
          },
          "403": {
            "description": "非管理员"
          }
        }
      }
    }
  },
  "components": {
    "securitySchemes": {
      "BearerAuth": {
        "type": "http",
        "scheme": "bearer",
        "bearerFormat": "JWT",
        "description": "WorkBuddy 登录态换取的业务 JWT"
      }
    },
    "parameters": {
      "PageParam": {
        "name": "page",
        "in": "query",
        "required": false,
        "description": "页码，从 1 开始",
        "schema": {
          "type": "integer",
          "minimum": 1,
          "default": 1
        }
      },
      "SizeParam": {
        "name": "size",
        "in": "query",
        "required": false,
        "description": "每页条数，默认 20，上限 100",
        "schema": {
          "type": "integer",
          "minimum": 1,
          "maximum": 100,
          "default": 20
        }
      },
      "SortParam": {
        "name": "sort",
        "in": "query",
        "required": false,
        "description": "排序：+ 升序、- 降序，如 -work_date,+person_name",
        "schema": {
          "type": "string",
          "example": "-work_date,+person_name"
        }
      },
      "SearchParam": {
        "name": "q",
        "in": "query",
        "required": false,
        "description": "姓名/工号模糊搜索",
        "schema": {
          "type": "string",
          "example": "卢好意"
        }
      },
      "RequestIdHeader": {
        "name": "X-Request-Id",
        "in": "header",
        "required": false,
        "description": "防重放请求 ID（UUID），服务端缓存 5 分钟",
        "schema": {
          "type": "string",
          "format": "uuid"
        }
      }
    },
    "responses": {
      "BadRequest": {
        "description": "参数校验失败",
        "content": {
          "application/json": {
            "schema": {
              "$ref": "#/components/schemas/ErrorResponse"
            },
            "example": {
              "code": 400,
              "message": "insurance 必须为非负且不超过两位小数",
              "data": null,
              "traceId": "7f3a..."
            }
          }
        }
      },
      "Unauthorized": {
        "description": "未认证",
        "content": {
          "application/json": {
            "schema": {
              "$ref": "#/components/schemas/ErrorResponse"
            },
            "example": {
              "code": 401,
              "message": "未登录或登录态失效",
              "data": null,
              "traceId": "7f3a..."
            }
          }
        }
      },
      "Forbidden": {
        "description": "无权限（非管理员访问管理端）",
        "content": {
          "application/json": {
            "schema": {
              "$ref": "#/components/schemas/ErrorResponse"
            },
            "example": {
              "code": 403,
              "message": "需要管理员角色",
              "data": null,
              "traceId": "7f3a..."
            }
          }
        }
      },
      "NotFound": {
        "description": "资源不存在",
        "content": {
          "application/json": {
            "schema": {
              "$ref": "#/components/schemas/ErrorResponse"
            },
            "example": {
              "code": 404,
              "message": "提交记录不存在",
              "data": null,
              "traceId": "7f3a..."
            }
          }
        }
      },
      "TooManyRequests": {
        "description": "触发限流（60 次/分钟）",
        "content": {
          "application/json": {
            "schema": {
              "$ref": "#/components/schemas/ErrorResponse"
            }
          }
        }
      },
      "ServerError": {
        "description": "服务器内部错误（不暴露详情）",
        "content": {
          "application/json": {
            "schema": {
              "$ref": "#/components/schemas/ErrorResponse"
            }
          }
        }
      }
    },
    "schemas": {
      "ApiResponseBase": {
        "type": "object",
        "required": [
          "code",
          "message",
          "data",
          "traceId"
        ],
        "properties": {
          "code": {
            "type": "integer",
            "description": "业务错误码，0 成功",
            "example": 0
          },
          "message": {
            "type": "string",
            "description": "结果描述",
            "example": "success"
          },
          "data": {
            "description": "业务数据，各接口覆盖定义"
          },
          "traceId": {
            "type": "string",
            "description": "链路追踪 ID",
            "example": "7f3a9c2e-5b10-4f7a-9d2c-1a8e6f4b0c11"
          }
        }
      },
      "ErrorResponse": {
        "type": "object",
        "required": [
          "code",
          "message",
          "data",
          "traceId"
        ],
        "properties": {
          "code": {
            "type": "integer",
            "example": 30003
          },
          "message": {
            "type": "string",
            "example": "该日期已存在业绩提交"
          },
          "data": {
            "nullable": true,
            "example": null
          },
          "traceId": {
            "type": "string",
            "example": "7f3a9c2e-5b10-4f7a-9d2c-1a8e6f4b0c11"
          }
        }
      },
      "Pagination": {
        "type": "object",
        "description": "分页元信息",
        "required": [
          "page",
          "size",
          "total",
          "totalPages"
        ],
        "properties": {
          "page": {
            "type": "integer",
            "example": 1
          },
          "size": {
            "type": "integer",
            "example": 20
          },
          "total": {
            "type": "integer",
            "example": 137
          },
          "totalPages": {
            "type": "integer",
            "example": 7
          }
        }
      },
      "UserProfileVO": {
        "type": "object",
        "description": "当前用户档案；role 决定双端权限边界",
        "required": [
          "user_id",
          "role",
          "status"
        ],
        "properties": {
          "user_id": {
            "type": "string",
            "description": "登录主体 ID",
            "example": "usr_123"
          },
          "employee_id": {
            "type": "integer",
            "format": "int64",
            "nullable": true,
            "description": "绑定员工 ID",
            "example": 12
          },
          "person_name": {
            "type": "string",
            "description": "姓名",
            "example": "卢好意"
          },
          "side": {
            "type": "string",
            "enum": [
              "营业员端",
              "导购端"
            ],
            "example": "导购端"
          },
          "role": {
            "type": "integer",
            "description": "1-普通用户(用户端), 2-管理员(管理员端)",
            "enum": [
              1,
              2
            ],
            "example": 1
          },
          "status": {
            "type": "integer",
            "description": "0-禁用, 1-启用",
            "enum": [
              0,
              1
            ],
            "example": 1
          },
          "permissions": {
            "type": "array",
            "description": "权限码列表",
            "items": {
              "type": "string"
            },
            "example": [
              "me.dashboard.read",
              "me.perf.submit"
            ]
          }
        }
      },
      "HallVO": {
        "type": "object",
        "required": [
          "hall_code",
          "hall_name"
        ],
        "properties": {
          "hall_code": {
            "type": "string",
            "enum": [
              "SGL",
              "SL",
              "FHN"
            ],
            "description": "厅编码",
            "example": "FHN"
          },
          "hall_name": {
            "type": "string",
            "description": "厅名称",
            "example": "凤凰南"
          },
          "target_amount": {
            "type": "number",
            "format": "decimal",
            "description": "厅目标金额",
            "example": 17000.0
          },
          "status": {
            "type": "integer",
            "enum": [
              0,
              1
            ],
            "example": 1
          },
          "column65_value": {
            "type": "string",
            "nullable": true,
            "description": "个人每日表第65列原值",
            "example": "凤凰南"
          }
        }
      },
      "PerfItemVO": {
        "type": "object",
        "required": [
          "field_name",
          "label"
        ],
        "properties": {
          "field_name": {
            "type": "string",
            "description": "统一字段名，与数据库列同名",
            "example": "insurance"
          },
          "label": {
            "type": "string",
            "description": "中文名",
            "example": "保险"
          },
          "big4": {
            "type": "string",
            "description": "所属四大类",
            "example": "保险产品"
          }
        }
      },
      "DashboardVO": {
        "type": "object",
        "description": "我的看板汇总，全部只读",
        "properties": {
          "person_name": {
            "type": "string",
            "example": "卢好意"
          },
          "side": {
            "type": "string",
            "example": "导购端"
          },
          "period": {
            "type": "string",
            "example": "month"
          },
          "total_perf": {
            "type": "number",
            "format": "decimal",
            "description": "期间总业绩",
            "example": 58231.5
          },
          "target": {
            "type": "number",
            "format": "decimal",
            "description": "期间指标",
            "example": 60000.0
          },
          "completion_rate": {
            "type": "number",
            "format": "decimal",
            "description": "完成率，保留 4 位小数",
            "example": 0.9705
          },
          "fair_score": {
            "type": "number",
            "format": "decimal",
            "description": "F 分，只读复用现有公式",
            "example": 48.72
          },
          "rank": {
            "type": "integer",
            "description": "同侪名次",
            "example": 3
          },
          "attendance_days": {
            "type": "integer",
            "description": "期间出勤人日",
            "example": 19
          },
          "pending_submission_count": {
            "type": "integer",
            "description": "待审核提交数",
            "example": 2
          }
        }
      },
      "ScheduleVO": {
        "type": "object",
        "description": "排班记录；前端数据模型与本结构同名同类型",
        "required": [
          "id",
          "work_date",
          "employee_id",
          "hall_code"
        ],
        "properties": {
          "id": {
            "type": "integer",
            "format": "int64",
            "example": 1001
          },
          "work_date": {
            "type": "string",
            "format": "date",
            "example": "2026-12-08"
          },
          "employee_id": {
            "type": "integer",
            "format": "int64",
            "example": 12
          },
          "person_name": {
            "type": "string",
            "example": "卢好意"
          },
          "side": {
            "type": "string",
            "example": "导购端"
          },
          "hall_code": {
            "type": "string",
            "enum": [
              "SGL",
              "SL",
              "FHN"
            ],
            "example": "FHN"
          },
          "hall_name": {
            "type": "string",
            "example": "凤凰南"
          },
          "shift_code": {
            "type": "string",
            "enum": [
              "早班",
              "晚班",
              "全天",
              "休息"
            ],
            "example": "全天"
          },
          "attendance_status": {
            "type": "integer",
            "enum": [
              0,
              1
            ],
            "description": "0-休息, 1-出勤",
            "example": 1
          },
          "submit_status": {
            "type": "integer",
            "enum": [
              0,
              1,
              2,
              3
            ],
            "example": 2
          },
          "submitter_user_id": {
            "type": "string",
            "nullable": true,
            "example": "usr_123"
          },
          "reviewer_user_id": {
            "type": "string",
            "nullable": true,
            "example": "usr_999"
          },
          "reviewed_at": {
            "type": "string",
            "format": "date-time",
            "nullable": true,
            "example": "2026-12-09T10:22:00+08:00"
          },
          "source": {
            "type": "integer",
            "enum": [
              1,
              2,
              3
            ],
            "example": 2
          },
          "remark": {
            "type": "string",
            "nullable": true,
            "example": "与当月排班表一致"
          },
          "plan_date": {
            "type": "string",
            "format": "date",
            "nullable": true,
            "description": "生成排班当天",
            "example": "2026-12-10"
          },
          "column65_value": {
            "type": "string",
            "nullable": true,
            "description": "第65列当班营业厅原值",
            "example": "凤凰南"
          },
          "updated_by": {
            "type": "string",
            "nullable": true,
            "description": "最近修改人登录 ID",
            "example": "usr_admin"
          }
        }
      },
      "ScheduleCreateRequest": {
        "type": "object",
        "required": [
          "work_date",
          "employee_id",
          "hall_code",
          "shift_code",
          "attendance_status"
        ],
        "properties": {
          "work_date": {
            "type": "string",
            "format": "date",
            "description": "YYYY-MM-DD，业务期内",
            "example": "2026-12-08"
          },
          "employee_id": {
            "type": "integer",
            "format": "int64",
            "description": "必须存在且在职",
            "example": 12
          },
          "hall_code": {
            "type": "string",
            "enum": [
              "SGL",
              "SL",
              "FHN"
            ],
            "example": "FHN"
          },
          "shift_code": {
            "type": "string",
            "enum": [
              "早班",
              "晚班",
              "全天",
              "休息"
            ],
            "example": "全天"
          },
          "attendance_status": {
            "type": "integer",
            "enum": [
              0,
              1
            ],
            "description": "出勤状态，0-休息 1-出勤",
            "example": 1
          },
          "submit_status": {
            "type": "integer",
            "enum": [
              0,
              1
            ],
            "description": "0-草稿 1-直接待审核，默认 0",
            "example": 1
          },
          "remark": {
            "type": "string",
            "maxLength": 255,
            "example": "调休"
          }
        }
      },
      "ScheduleBatchRequest": {
        "type": "object",
        "required": [
          "items",
          "submit"
        ],
        "properties": {
          "items": {
            "type": "array",
            "maxItems": 500,
            "description": "排班行数组",
            "items": {
              "$ref": "#/components/schemas/ScheduleCreateRequest"
            }
          },
          "submit": {
            "type": "boolean",
            "description": "true 表示整批提交审核",
            "example": true
          }
        }
      },
      "ScheduleListVO": {
        "type": "object",
        "required": [
          "list",
          "pagination"
        ],
        "properties": {
          "list": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/ScheduleVO"
            }
          },
          "pagination": {
            "$ref": "#/components/schemas/Pagination"
          }
        }
      },
      "PerfSubmissionVO": {
        "type": "object",
        "description": "业绩提交；11 项字段与数据库、前端表单完全同名",
        "required": [
          "id",
          "work_date",
          "employee_id",
          "submit_status",
          "raw_total"
        ],
        "properties": {
          "id": {
            "type": "integer",
            "format": "int64",
            "example": 2001
          },
          "work_date": {
            "type": "string",
            "format": "date",
            "example": "2026-12-08"
          },
          "employee_id": {
            "type": "integer",
            "format": "int64",
            "example": 12
          },
          "person_name": {
            "type": "string",
            "example": "卢好意"
          },
          "side": {
            "type": "string",
            "example": "导购端"
          },
          "insurance": {
            "type": "number",
            "format": "decimal",
            "example": 1520.0
          },
          "self_valve": {
            "type": "number",
            "format": "decimal",
            "example": 256.0
          },
          "ai_valve": {
            "type": "number",
            "format": "decimal",
            "example": 0
          },
          "gas_alarm": {
            "type": "number",
            "format": "decimal",
            "example": 0
          },
          "buried_pipe": {
            "type": "number",
            "format": "decimal",
            "example": 0
          },
          "bluetooth_card": {
            "type": "number",
            "format": "decimal",
            "example": 0
          },
          "eco_midea": {
            "type": "number",
            "format": "decimal",
            "example": 0
          },
          "insulation_head": {
            "type": "number",
            "format": "decimal",
            "example": 0
          },
          "geruite": {
            "type": "number",
            "format": "decimal",
            "example": 3100.0
          },
          "e_guard": {
            "type": "number",
            "format": "decimal",
            "example": 0
          },
          "eco_opai": {
            "type": "number",
            "format": "decimal",
            "example": 0
          },
          "raw_total": {
            "type": "number",
            "format": "decimal",
            "description": "11 项之和",
            "example": 4876.0
          },
          "submit_status": {
            "type": "integer",
            "enum": [
              0,
              1,
              2,
              3
            ],
            "description": "0-草稿 1-待审核 2-已通过 3-已驳回",
            "example": 1
          },
          "submitter_user_id": {
            "type": "string",
            "nullable": true,
            "example": "usr_123"
          },
          "submitted_at": {
            "type": "string",
            "format": "date-time",
            "nullable": true
          },
          "reviewer_user_id": {
            "type": "string",
            "nullable": true
          },
          "reviewed_at": {
            "type": "string",
            "format": "date-time",
            "nullable": true
          },
          "review_remark": {
            "type": "string",
            "nullable": true,
            "example": "数量有误，请核对"
          },
          "source": {
            "type": "integer",
            "enum": [
              1,
              2,
              3
            ],
            "example": 1
          },
          "schedule_id": {
            "type": "integer",
            "nullable": true,
            "description": "关联排班 ID",
            "example": 1024
          },
          "hall_code": {
            "type": "string",
            "nullable": true,
            "enum": [
              "SGL",
              "SL",
              "FHN"
            ],
            "example": "FHN"
          },
          "hall_name": {
            "type": "string",
            "nullable": true,
            "example": "凤凰南"
          },
          "schedule_link_status": {
            "type": "integer",
            "enum": [
              0,
              1,
              2
            ],
            "description": "0未关联/1自动关联/2管理员修正",
            "example": 1
          }
        }
      },
      "PerfSubmissionCreateRequest": {
        "type": "object",
        "required": [
          "work_date",
          "insurance",
          "self_valve",
          "ai_valve",
          "gas_alarm",
          "buried_pipe",
          "bluetooth_card",
          "eco_midea",
          "insulation_head",
          "geruite",
          "e_guard",
          "eco_opai"
        ],
        "properties": {
          "work_date": {
            "type": "string",
            "format": "date",
            "description": "YYYY-MM-DD；同人同日唯一，范围 2026-01-01 ~ 2026-12-31",
            "example": "2026-12-08"
          },
          "employee_id": {
            "type": "integer",
            "format": "int64",
            "description": "管理员代录时必填；用户端提交时由登录身份推导，无需传入",
            "example": 12
          },
          "person_name": {
            "type": "string",
            "maxLength": 64,
            "description": "管理员代录时可与 employee_id 二选一，需与员工档案逐字一致",
            "example": "卢好意"
          },
          "insurance": {
            "type": "number",
            "format": "decimal",
            "minimum": 0,
            "multipleOf": 0.01,
            "description": "保险，非负，最多两位小数",
            "example": 1520.0
          },
          "self_valve": {
            "type": "number",
            "format": "decimal",
            "minimum": 0,
            "multipleOf": 0.01,
            "example": 256.0
          },
          "ai_valve": {
            "type": "number",
            "format": "decimal",
            "minimum": 0,
            "multipleOf": 0.01,
            "example": 0
          },
          "gas_alarm": {
            "type": "number",
            "format": "decimal",
            "minimum": 0,
            "example": 0
          },
          "buried_pipe": {
            "type": "number",
            "format": "decimal",
            "minimum": 0,
            "example": 0
          },
          "bluetooth_card": {
            "type": "number",
            "format": "decimal",
            "minimum": 0,
            "example": 0
          },
          "eco_midea": {
            "type": "number",
            "format": "decimal",
            "example": 0
          },
          "insulation_head": {
            "type": "number",
            "format": "decimal",
            "example": 0
          },
          "geruite": {
            "type": "number",
            "format": "decimal",
            "example": 3100.0
          },
          "e_guard": {
            "type": "number",
            "format": "decimal",
            "example": 0
          },
          "eco_opai": {
            "type": "number",
            "format": "decimal",
            "example": 0
          },
          "submit": {
            "type": "boolean",
            "description": "true-提交待审核, false-存草稿，默认 false",
            "example": true
          },
          "remark": {
            "type": "string",
            "maxLength": 255,
            "description": "备注",
            "example": "12月8日导购业绩"
          },
          "require_schedule_link": {
            "type": "boolean",
            "description": "本次提交是否按管理员设置强制关联当日排班",
            "example": true
          }
        }
      },
      "PerfSubmissionListVO": {
        "type": "object",
        "required": [
          "list",
          "pagination"
        ],
        "properties": {
          "list": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/PerfSubmissionVO"
            }
          },
          "pagination": {
            "$ref": "#/components/schemas/Pagination"
          }
        }
      },
      "EmployeeVO": {
        "type": "object",
        "properties": {
          "id": {
            "type": "integer",
            "format": "int64",
            "example": 12
          },
          "employee_no": {
            "type": "string",
            "example": "GZXA0012"
          },
          "person_name": {
            "type": "string",
            "example": "卢好意"
          },
          "side": {
            "type": "string",
            "enum": [
              "营业员端",
              "导购端"
            ],
            "example": "导购端"
          },
          "default_hall_code": {
            "type": "string",
            "nullable": true,
            "example": "FHN"
          },
          "phone": {
            "type": "string",
            "nullable": true,
            "example": "13800138000"
          },
          "status": {
            "type": "integer",
            "enum": [
              0,
              1
            ],
            "example": 1
          }
        }
      },
      "EmployeeCreateRequest": {
        "type": "object",
        "required": [
          "employee_no",
          "person_name",
          "side"
        ],
        "properties": {
          "employee_no": {
            "type": "string",
            "maxLength": 32,
            "example": "GZXA0012"
          },
          "person_name": {
            "type": "string",
            "minLength": 2,
            "maxLength": 64,
            "example": "卢好意"
          },
          "side": {
            "type": "string",
            "enum": [
              "营业员端",
              "导购端"
            ]
          },
          "default_hall_code": {
            "type": "string",
            "enum": [
              "SGL",
              "SL",
              "FHN"
            ],
            "nullable": true
          },
          "phone": {
            "type": "string",
            "pattern": "^1[3-9]\\d{9}$",
            "nullable": true,
            "example": "13800138000"
          },
          "status": {
            "type": "integer",
            "enum": [
              0,
              1
            ],
            "default": 1
          }
        }
      },
      "EmployeeListVO": {
        "type": "object",
        "required": [
          "list",
          "pagination"
        ],
        "properties": {
          "list": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/EmployeeVO"
            }
          },
          "pagination": {
            "$ref": "#/components/schemas/Pagination"
          }
        }
      },
      "DailyPerfVO": {
        "type": "object",
        "description": "已生效业绩宽表记录",
        "properties": {
          "id": {
            "type": "integer",
            "format": "int64",
            "example": 3001
          },
          "work_date": {
            "type": "string",
            "format": "date",
            "example": "2026-12-08"
          },
          "person_name": {
            "type": "string",
            "example": "卢好意"
          },
          "side": {
            "type": "string",
            "example": "导购端"
          },
          "insurance": {
            "type": "number",
            "example": 1520.0
          },
          "raw_total": {
            "type": "number",
            "example": 4876.0
          }
        }
      },
      "DailyPerfListVO": {
        "type": "object",
        "properties": {
          "list": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/DailyPerfVO"
            }
          },
          "pagination": {
            "$ref": "#/components/schemas/Pagination"
          }
        }
      },
      "MonthlyTargetVO": {
        "type": "object",
        "properties": {
          "id": {
            "type": "integer",
            "format": "int64",
            "example": 4001
          },
          "person_name": {
            "type": "string",
            "example": "卢好意"
          },
          "year": {
            "type": "integer",
            "example": 2026
          },
          "month": {
            "type": "integer",
            "example": 12
          },
          "target": {
            "type": "number",
            "format": "decimal",
            "example": 60000.0
          }
        }
      },
      "MonthlyTargetCreateRequest": {
        "type": "object",
        "required": [
          "person_name",
          "year",
          "month",
          "target"
        ],
        "properties": {
          "person_name": {
            "type": "string",
            "example": "卢好意"
          },
          "year": {
            "type": "integer",
            "minimum": 2026,
            "maximum": 2100,
            "example": 2026
          },
          "month": {
            "type": "integer",
            "minimum": 1,
            "maximum": 12,
            "example": 12
          },
          "target": {
            "type": "number",
            "format": "decimal",
            "exclusiveMinimum": 0,
            "maximum": 10000000,
            "example": 60000.0
          }
        }
      },
      "MonthlyTargetListVO": {
        "type": "object",
        "properties": {
          "list": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/MonthlyTargetVO"
            }
          },
          "pagination": {
            "$ref": "#/components/schemas/Pagination"
          }
        }
      },
      "TargetSubmissionVO": {
        "type": "object",
        "description": "指标变更提交",
        "properties": {
          "id": {
            "type": "integer",
            "format": "int64",
            "example": 5001
          },
          "year": {
            "type": "integer",
            "example": 2026
          },
          "month": {
            "type": "integer",
            "example": 12
          },
          "employee_id": {
            "type": "integer",
            "format": "int64",
            "example": 12
          },
          "person_name": {
            "type": "string",
            "example": "卢好意"
          },
          "side": {
            "type": "string",
            "example": "导购端"
          },
          "target": {
            "type": "number",
            "format": "decimal",
            "example": 62000.0
          },
          "submit_status": {
            "type": "integer",
            "enum": [
              0,
              1,
              2,
              3
            ],
            "example": 1
          },
          "submitter_user_id": {
            "type": "string",
            "nullable": true
          },
          "submitted_at": {
            "type": "string",
            "format": "date-time",
            "nullable": true
          },
          "reviewer_user_id": {
            "type": "string",
            "nullable": true
          },
          "reviewed_at": {
            "type": "string",
            "format": "date-time",
            "nullable": true
          },
          "review_remark": {
            "type": "string",
            "nullable": true
          }
        }
      },
      "TargetSubmissionListVO": {
        "type": "object",
        "properties": {
          "list": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/TargetSubmissionVO"
            }
          },
          "pagination": {
            "$ref": "#/components/schemas/Pagination"
          }
        }
      },
      "ReviewRequest": {
        "type": "object",
        "required": [
          "submit_status"
        ],
        "description": "审核动作；submit_status=3 驳回时 review_remark 必填",
        "properties": {
          "submit_status": {
            "type": "integer",
            "enum": [
              2,
              3
            ],
            "description": "2-通过, 3-驳回",
            "example": 2
          },
          "review_remark": {
            "type": "string",
            "maxLength": 255,
            "description": "审核意见，驳回必填",
            "example": "数据已核对"
          }
        }
      },
      "RoleUpdateRequest": {
        "type": "object",
        "required": [
          "role",
          "confirm_token"
        ],
        "description": "角色变更属于关键操作，需要前端二次确认获取 confirm_token",
        "properties": {
          "role": {
            "type": "integer",
            "enum": [
              1,
              2
            ],
            "description": "1-普通用户, 2-管理员",
            "example": 2
          },
          "employee_id": {
            "type": "integer",
            "format": "int64",
            "nullable": true,
            "example": 12
          },
          "confirm_token": {
            "type": "string",
            "description": "二次确认令牌，5 分钟内有效",
            "example": "ct_9f8e..."
          }
        }
      },
      "OperationLogVO": {
        "type": "object",
        "properties": {
          "id": {
            "type": "integer",
            "format": "int64",
            "example": 6001
          },
          "operator_user_id": {
            "type": "string",
            "example": "usr_999"
          },
          "operator_name": {
            "type": "string",
            "example": "管理员"
          },
          "action_code": {
            "type": "string",
            "description": "动作码，如 perf.review / schedule.batch / role.update",
            "example": "perf.review"
          },
          "target_type": {
            "type": "string",
            "example": "perf_submission"
          },
          "target_id": {
            "type": "integer",
            "format": "int64",
            "example": 2001
          },
          "detail": {
            "type": "object",
            "description": "变更前后值",
            "example": {
              "submit_status": [
                1,
                2
              ]
            }
          },
          "client_ip": {
            "type": "string",
            "example": "10.0.0.8"
          },
          "created_at": {
            "type": "string",
            "format": "date-time",
            "example": "2026-12-09T10:22:00+08:00"
          }
        }
      },
      "OperationLogListVO": {
        "type": "object",
        "properties": {
          "list": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/OperationLogVO"
            }
          },
          "pagination": {
            "$ref": "#/components/schemas/Pagination"
          }
        }
      }
    }
  }
}
```

---

## 角色权限边界

| 能力 | 游客（未登录） | 用户端（role=1） | 管理员端（role=2） |
|---|---|---|---|
| 查看现有看板 | 允许（内嵌快照） | 允许 | 允许 |
| 查看我的看板 / 我的排班 | 仅预览提示 | 允许，仅本人数据 | 允许，且可查看全员 |
| 提交每日业绩 | 禁止（引导登录） | 允许，仅本人 | 允许代录任意员工 |
| 修改/撤回自己的提交 | 禁止 | 草稿/驳回可改，待审可撤回，通过锁定 | 可改任意状态（需审计） |
| 审核业绩/排班/指标 | 禁止 | 禁止 | 允许 |
| 全员排班表维护 | 禁止 | 禁止 | 允许 |
| 月度指标维护 | 禁止 | 禁止 | 允许 |
| 角色授权 / 取消管理员 | 禁止 | 禁止 | 允许（不可取消自身，二次确认） |
| 查看操作审计日志 | 禁止 | 禁止 | 允许 |
| 云端配置保存 | 禁止 | 允许（个人配置） | 允许（个人配置） |

服务端必须在每个管理端接口做角色校验（不能只靠前端隐藏入口）；数据层查询强制注入 `employee_id = 当前用户绑定员工`，防止越权读取他人数据。

---

## 前后端统一字段命名与类型对照

| 语义 | 前端 JS（新模块） | API JSON | MySQL 列 | 类型/枚举 |
|---|---|---|---|---|
| 业绩日期 | `work_date` | `work_date` | `work_date` | `DATE` / `YYYY-MM-DD` |
| 员工 ID | `employee_id` | `employee_id` | `employee_id` | `BIGINT UNSIGNED` / `int64` |
| 姓名 | `person_name` | `person_name` | `person_name` | `VARCHAR(64)` / `string` |
| 业务端 | `side` | `side` | `side` | `VARCHAR(16)` / `营业员端｜导购端` |
| 当班厅编码 | `hall_code` | `hall_code` | `hall_code` | `VARCHAR(16)` / `SGL｜SL｜FHN` |
| 班次 | `shift_code` | `shift_code` | `shift_code` | `VARCHAR(16)` / `早班｜晚班｜全天｜休息` |
| 出勤状态 | `attendance_status` | `attendance_status` | `attendance_status` | `0-休息 1-出勤` |
| 提交状态 | `submit_status` | `submit_status` | `submit_status` | `0-草稿 1-待审 2-通过 3-驳回` |
| 十一项业绩 | `insurance` … `eco_opai`（共 11 个） | 同名 | 同名 | `DECIMAL(12,2)` / `number` |
| 业绩合计 | `raw_total` | `raw_total` | `raw_total` | `DECIMAL(12,2)` / `number` |
| 审核意见 | `review_remark` | `review_remark` | `review_remark` | `VARCHAR(255)` / `string` |
| 月度指标 | `target` | `target` | `target` | `DECIMAL(12,2)` / `number` |
| 角色 | `role` | `role` | `role` | `TINYINT` / `1-用户 2-管理员` |

> 既有内嵌快照使用位置数组 `RAW.people[].days[].v[0..10]` 表示十一项，属于历史数据格式。新模块统一使用命名字段；前端在读取现有快照时按 `PERF_FIELDS` 顺序做一层映射，不改变原有看板任何计算。

---

## 数据校验规则

1. `work_date`：必填，`YYYY-MM-DD` 合法日期，限定在 2026-01-01 至 2026-12-31；不得晚于今天 + 7 天。
2. `employee_id` / `person_name`：必填，必须命中 `hall_employees.status=1` 的在职员工；`person_name` 与姓名列逐字一致（不做模糊匹配）。
3. `side`：`营业员端` 或 `导购端`，且与员工档案一致，不一致返回 400。
4. 十一项业绩字段：数字，`>= 0`，小数点后最多 2 位，单项上限 1,000,000.00；缺省按 0 处理。
5. `raw_total`：服务端按十一项重算；与客户端传入值偏差 > 0.01 判 400；所有写路径统一重算，禁止信任前端合计。
6. `hall_code`：必填且命中营业厅字典；`hall_name` 冗余字段由服务端按字典写入，禁止客户端直接提交。
7. `shift_code`：`早班 / 晚班 / 全天 / 休息`；`attendance_status=1` 时不得为 `休息`。
8. `submit_status` 流转：`0→1`、`1→2|3`、`3→0|1`；`2` 已通过锁定，用户侧不可再改；管理员重开需写审计。
9. 驳回时 `review_remark` 必填且长度 1–255；通过后不可再驳回同一记录，需走管理员重开流程。
10. 唯一性：排班 `work_date + employee_id`、业绩提交 `work_date + employee_id`、指标 `person_name + year + month` 均唯一（含软删记录由应用层兜底）。
11. 分页：`page >= 1`、`1 <= size <= 100`；排序字段必须在白名单内，防止 SQL 注入。
12. 批量：排班单次 ≤ 500 行；同批内重复键整批拒绝，不静默覆盖。
13. 防重放：写操作要求 `X-Request-Id`（UUID），服务端缓存 5 分钟，重复返回同结果。
14. 敏感接口（提交、审核、角色变更）限流 60 次/分钟；角色变更需二次确认令牌。
15. 冲突处理：审核并发使用乐观锁（提交表增加 `version` 字段或按 `updated_at` 比对），冲突返回 409 并要求刷新。

---

## 兼容性与不影响现有流程的保证

1. **零改动既有脚本**：原 F 分计算、权重、排名、图表、云端同步逻辑全部保留；新增脚本以独立 IIFE 挂载在页面末尾，使用独立命名空间 `GZXA_PORTAL`。
2. **只读复用现有表**：看板继续直接读取 `hall_daily_perf` 与 `hall_monthly_target`；新流程只在审核通过后写入这两张表，写入格式与现有列完全兼容（`work_date`、`person_name`、`side`、11 项、`raw_total`）。
3. **管理员判定保持双通道**：原 `isAdmin`（查 `hall_admin`）继续生效；新 `hall_user_profiles.role=2` 授权时同步写入 `hall_admin`，旧页面判定不受影响。
4. **入口非侵入**：弹窗导航为独立浮层，不占用原页头控件位置；原有分区导航按钮保留，仅追加一个「双端入口」按钮，点击唤起弹窗而非跳转，不触发原滚动逻辑。
5. **离线可用**：云端 SDK 未加载或未登录时，新模块使用本地 `localStorage` 队列暂存提交，恢复登录后提示同步；现有看板仍使用内嵌快照，不受影响。
6. **数据迁移安全**：DDL 全部使用 `CREATE TABLE IF NOT EXISTS`，不删除、不重建现有表；新增列只出现在新表；无需停机。
7. **回退方案**：如新端出现问题，隐藏浮层入口按钮即可恢复原页面，数据仍留在新增表，不污染原表。

---

## 规则确认（2026-12-10 定稿，替代原 7 项待确认）

1. **提交与排班关联**：用户提交业绩时按当日排班自动关联 `schedule_id/hall_code/hall_name`；管理员设置的 `require_schedule_link`（默认 `true`）决定是否强制关联。管理员审核业绩时可修改关联（0 取消关联 / 填排班 ID 重新关联，状态 `schedule_link_status=2`），并写入审计日志。
2. **管理员代录**：代录统一走 `hall_perf_submissions`，审核通过后事务同步 `hall_daily_perf`，不直接落宽表，保留完整审计。
3. **营业厅编码映射（已固定）**：`SGL=曙光路`、`SL=狮岭`、`FHN=凤凰南`；在 `hall_halls` 增加 `column65_value`（第 65 列原值）字段，前端 `HALLS` 与字典同源；F 分 `hall_targets` 键使用 `hall_name`。
4. **指标提交**：用户端只读，指标变更由管理员在管理端提交并审核后同步 `hall_monthly_target`。
5. **批量排班模板**：与 13 张个人每日表第 65 列「当班营业厅」对齐；模板列 `日期,姓名,当班营业厅,班次,出勤`，第三列同时接受厅编码、厅名或第 65 列原值；仅允许导入“明天”；单次 ≤ 500 行。
6. **F 分明细**：用户端展示 F 分与名次，明细仍在原看板，不重复实现。
7. **BaaS 等价表**：MySQL DDL 为权威设计；等价 PostgreSQL DDL 见 `baas_schema_postgres.sql`（bigint / varchar / smallint / numeric(12,2) / timestamptz / date / jsonb）。前端 `probeCloudTables()` 对 8 张新表逐一探测，**全部就绪且已登录**才切换云端；否则始终本地模式。**2026-12-10 15:5x 更新：8 张等价表已在云端（wbapp_NSIy9rtoYyPI0fD5r9q1kj）实际创建完成**——`hall_employees` / `hall_user_profiles` / `hall_halls` / `hall_schedule_days` / `hall_schedules` / `hall_perf_submissions` / `hall_target_submissions` / `hall_operation_logs`，含全部索引、RLS 与 17 条新策略，`hall_halls` 已种入三厅（SGL=曙光路/30000、SL=狮岭/15000、FHN=凤凰南/17000）；`hall_employees` 暂为空，由管理员在管理端维护。管理员登录后在顶栏点「检测云端等价表」即可通过探测并切换云端模式。

## 排班专项规则（本次新增）

- **今天排明天**：排班只能为明天 `work_date = current_date + 1`；新增/批量导入均校验，日期控件限定为明天。
- **出一天排班存储一天**：每天生成一批，`hall_schedule_days` 一行记录当天排班的 `plan_date/headcount/generated_by`，明细写入 `hall_schedules`。
- **管理员可修改**：管理员对已存在排班执行修改（姓名、当班厅、班次、出勤、状态、备注），写 `schedule.update` 审计；不再只能新增/删除。
- **仅显示过往 62 天 + 明天**：前端 `retentionStart() = today - 61`，过滤更早记录；新增/批量/生成后调用 `pruneSchedules()` 自动清除最早一天的记录，并写本地留存审计。
- **页面简洁**：排班页只保留日期条（明天 + 各厅人数）与 6 列紧凑表；批量导入折叠；用户端排班只显示日期 / 当班厅 / 班次 / 出勤 / 备注。
