# 广州新奥 · 营业厅劳效看板

> 多页面静态前端 + 单端口后端 + Excel→云数据库工具链
> 目标形态：可对外分享的独立网站（WorkBuddy 发布 / 自建主机均可）

---

## 1. 这个项目是什么

一个面向广州新奥营业厅的经营看板：11 项业务的业绩分析、F 分公平分、排班管理、用户端/管理端双端交互。

| 层 | 目录 | 说明 |
|---|---|---|
| 前端 | `*.html` + `assets/` | 12 个页面 + 共享资产（无构建框架，纯静态，可任意静态托管） |
| 后端 | `server/server.js` | Node ≥18 标准库单端口服务：静态托管 + `/api/v1/*` 数据库代理 |
| 数据层 | WorkBuddy 云数据库 | Postgres + RLS，14 张表（`hall_*`），见 `schema.sql` / `baas_schema_postgres.sql` |
| 数据源 | 每日导出的源工作簿 | `kdocs_latest_export.xlsx`（36 sheet），经 `tools/` 导入云端 |
| 构建 | `build_pages.py` | 从母版 `_archive/单文件完整版_含双端_2026-12-10.html` 拆分生成 12 页 + 4 份共享脚本 |
| 校验 | `_check/*.js` | jsdom 全站渲染校验（50 项断言） |

## 2. 快速开始

```bash
# 依赖：Node ≥ 18、Python ≥ 3.9（仅构建脚本需要）
cp .env.example .env      # 按实际环境填写

# 1) 构建（从母版重新生成页面与共享脚本）
npm run build

# 2) 启动（单端口：静态站点 + API 同源）
npm start                 # → http://127.0.0.1:8799

# 3) 校验（13 页渲染 + 排班要素 + 管理端）
npm run verify
```

纯静态形态（不启后端）仍可用，前端会自动降级为直连云 SDK：

```bash
npm run start:static
```

## 3. 数据流：Excel → 云数据库 → 站点

```text
kdocs_latest_export.xlsx（每日导出，36 sheet）
   │  排班表 / 个人每日表 / 营业厅个人完成
   ▼
tools/import_excel_to_db.js ──upsert──▶ WorkBuddy 云数据库
   │                                        hall_schedules / hall_daily_perf / hall_monthly_target
   ▼                                        （RLS：读对 anon 开放，写需管理员白名单）
tools/verify_excel_vs_db.js ──逐字段比对──▶ 一致性报告
   ▲
   │  /api/v1/db/<table>（后端代理，带登录用户 token）
   ▼
浏览器 ──▶ assets/api.js（GZXA_API）──▶ server/server.js ──▶ WorkBuddy 云数据库
```

`assets/api.js` 的取数顺序：**先打后端**（`/api/v1/health` 探测成功即走代理），探测失败才降级直连云 SDK。
两种模式对上层调用完全同构（`select/eq/order/range/limit/maybeSingle/insert/update/upsert/delete`），
因此纯静态托管形态不会因为本次改造而中断服务。

## 4. Excel 字段映射（口径基准）

| Excel 工作表 | 关键列（1-based） | 映射到表 | 映射到字段 |
|---|---|---|---|
| 排班表 | 日期 / 人员 / 当班营业厅 | `hall_schedules` | `work_date` / `person_name` / `hall_code`+`hall_name`+`column65_value` |
| 个人每日表（13 张） | 51,55 / 39 / 43 / 35 / 31 / 47 / 17,22,27 / 57 | `hall_daily_perf` | `insurance` / `self_valve` / `ai_valve` / `gas_alarm` / `buried_pipe` / `insulation_head` / `geruite` / `raw_total` |
| 营业厅个人完成 | 第 7 + (月-1)×15 列 | `hall_monthly_target` | `target`（保险口径） |

### C 班人选规则

- **原则池 = 8 人**（`tools/daily_fscore.py` 的 `C_SHIFT_POOL`）：
  刘凤枚 / 卢小慧 / 姚凯琳 / 张婉珊 / 张静霞 / 谢婉芳 / 陈丽花 / 范嘉欣
  —— 恰等于源表全年 273 条 C 班记录中历史上过 C 班的人员全集
- **公平分是单日口径**（不是月度、不是多日平均）：`tools/daily_fscore.py`
  `F = 50 × (0.625R + 0.375C) × K`，R 取同厅当日人日中位数、C 取当月目标÷当月工作日
- **用当天的单日公平分排后天的 C 班** → 目标日 D 的 C 班，依据日 = **D − 2 天**
  （依据日当日业绩未落地时，自动回退到最近可用的单日并在页面/输出中标注回退）
- 选人：当日公平分最低者优先，并回避最近 **7 天**已上过 C 班的人（7 天 = 池规模 = 一个轮转周期）
- 范嘉欣不进全期 F 分展示榜（入职晚、数据少），但**参与 C 班候选的 F 分计算**

### 人工补充排班

源工作簿排班滞后时，用 `data/schedule_overrides.json` 补录（优先级高于源表）：

```jsonc
"2026-12-17": {
  "rows": [
    { "person_name": "陈丽花", "hall_code": "SGL", "hall_name": "曙光路",
      "shift_code": "B", "tentative": false, "remark": "管理员指定" }
  ]
}
```

`tentative: true` 标记"推定待确认"的条目（未在补充说明中列出、按历史默认厅推定）。

口径要点：

- **业务项→Excel 列映射只有 6 项有来源**：`蓝牙卡 / 生态美的 / E安卫士 / 生态欧派` 在源表中无对应列，恒为 0。
- **业绩只取工作日**（周一~周五），周末业绩不入库；Excel 含周末 → 逐字段比对时会出现"Excel 有、DB 无"的整行差异。
- **`hall_monthly_target` 被压平为"保险目标"单值**，源表同格还有 12 个业务项目标与合计 → 6~12 月与源表已发生口径漂移（实测一致率 48%），需人工核对。
- 手工百分号编码中文过滤参数会查不到数据（`person_name=eq.%E9%AB%A5...`），请用 `curl --data-urlencode`。

## 4.0 年度口径的权威源：Excel「营业厅个人完成」（2026-12-17）

全期（ALL）视图的**指标与完成情况**一律取自源工作簿「营业厅个人完成」，不再用日级快照推算：

| 字段 | 口径 | 源表位置 | 全厅值 |
|---|---|---|---|
| 指标 | 年度下达（D33 分解块合计） | 「营业厅个人完成」D33（表内小计标注「合计（2185）」） | **¥21,850,000**（2185 万） |
| 完成情况 | 每人 12 个月「X月合计」之和 | 各月「X月合计」列（表内小计 GF18） | **¥24,123,457.23**（15 人名册） |
| 自驱指标 | 12 个月「X月目标」累加 | 各月「X月目标」列 | ¥25,484,200（2548 万） |

- **名册 15 人**：表内 14 人 + 「保险完成情况」中的范方秋；导购端＝卢好意（曙光路）、温静欣（凤凰南）
- 分端：营业员端 13 人（¥20,944,494 / 指标 ¥20,200,000）、导购端 2 人（¥3,178,963 / 指标 ¥1,650,000）
- 工具：`npm run excel:annual`（生成 `assets/excel_annual.json`）→ `refresh_snapshot.py` 注入 `RAW.excelAnnual`
- 非全期（日/周/月/季/半年）仍用日级快照 + Excel 月度/季度指标分解

> 温静欣 72 万、卢小慧 30 万的年度指标**未纳入**源表 D33 分解块，故分端指标按 D33 拆分后不含此二人。

## 4.1 视觉风格：彩色（2026-12-17 恢复）

站点**沿用母版原彩色**（品牌蓝 `#2563eb` 为主色，语义色绿/黄/红区分达标与异常）。

- 灰阶化管线**保留但默认关闭**：`build_pages.py` 的 `GRAY_THEME = False` 开关；
  置 `True` 即可让 `to_gray()` 对 CSS / 共享 JS / 页面 HTML 统一生效（关键色定向映射 +
  其余 hex 按亮度转灰 + rgba RGB 分量同样转灰）。
- 母版 `_archive/单文件完整版_含双端_2026-12-10.html` **始终保留彩色**，切换主题无损、可逆。
- 注意：`assets/summary.js` / `assets/summary.css` 是独立维护模块，历史上被**就地**灰阶化过；
  恢复彩色时需从灰阶前的版本回滚（`git checkout <pre-gray-commit> -- assets/summary.js assets/summary.css`）。
- 校验口径：产物 hex 配色集合应与灰阶前版本逐文件一致。

## 4.2 两套指标口径（2026-12-17 修正）

看板上有两个不同的「指标」，数值不同、用途不同，**不要混用**：

| 名称 | 口径 | 来源 | 全厅值 |
|---|---|---|---|
| **指标** | 公司/厅里下达的年度指标 | 源表「营业厅个人完成」C 列「2026年指标」（+ D/E/F/G 季度分解） | **¥22,870,000**（2287 万） |
| **自驱指标** | 团队自行分解的月度目标累加 | 源表每月「X月目标」列，12 个月求和 | **¥25,484,200**（2548 万） |

对应完成率：完成率 = 业绩 ÷ 指标；自驱完成率 = 业绩 ÷ 自驱指标。

**历史缺陷（已修复）**：`build_efficiency_data.py` 的 `MONTH_COL` 曾指向分项列而非「X月目标」列，
导致日更把 6~11 月的指标写成实际业绩，全厅指标只剩 1,494 万。已修正列号（1:8 … 12:173），
并在日更链路前接入**指标口径闸门** `tools/verify_targets.py`（云端与源表不一致即中止写入）。

口径校验：
```bash
python tools/verify_targets.py --xlsx "<源工作簿>"          # 只校验（不一致返回码 2）
python tools/verify_targets.py --xlsx "<源工作簿>" --repair # 校验并修复云端
```

> 源表自身存在一处口径差：季度指标合计 22,570,000 ≠ 年度指标 22,870,000（差 30 万 = 卢小慧的年指标，其季度指标为 0），非计算错误。

## 5. 环境变量

见 `.env.example`。要点：

| 变量 | 用途 | 缺失后果 |
|---|---|---|
| `WB_ENDPOINT` | 云数据库地址 | 后端代理不可用，前端降级直连 |
| `WB_PUBLISHABLE_KEY` | 认证 SDK 公开凭证 | 同上；**该值必然下发到浏览器**（WorkBuddy 认证 SDK 设计），写操作靠 RLS 兜底 |
| `WB_ACCESS_TOKEN` | 管理员 token，仅命令行工具用 | 云端写操作被 RLS 拒绝（`DATABASE_42501`） |
| `DASHBOARD_SOURCE_XLSX` | 每日导出的源工作簿 | 导入/校验工具无法定位数据源 |

## 6. 发布

### 6.1 WorkBuddy 托管（当前形态）

`node server/server.js` 为单端口 HTTP 服务，可直接由 WorkBuddy 发布/托管：
静态资源与 `/api/v1/*` 同源，无需额外域名。

### 6.2 纯静态托管

把 `*.html` + `assets/` 上传到任意静态托管即可；前端会自动降级直连云 SDK（见 §3）。

## 6.3 每日运维流程（两条产线隔离后）

```bash
# 0) 人工补录排班（如源表滞后）→ 编辑 data/schedule_overrides.json
# 1) 提取真实排班（含人工覆盖）
python tools/build_schedule_source.py --xlsx "<源工作簿>"
# 2) 生成当日单日公平分（C 班候选）
python tools/daily_fscore.py --date 2026-12-17
# 3) 预测排班（C 班用「当天」单日公平分排后天）
python tools/predict_schedule.py --date 2026-12-18
python tools/predict_schedule.py --date 2026-12-19
# 4) 重建 seed 与页面
node build_schedule_seed.js && npm run build
```

```bash
# 1) 源表每日导出 → 云库增量（每日自动化在做：抓取 → 重算 → 写云库）
# 2) 把云库最新数据回灌到多页面站点的内嵌快照（含母版 RAW）
python tools/refresh_snapshot.py --apply
# 3) 重建 12 页 + 共享脚本
npm run build
# 4) 回归校验
npm run verify
# 5) 同步到部署目录并发布（单端口 http-service，链接不变）
# 6) 明日排班：系统预测（可重复执行，管理员随后调整）
python tools/predict_schedule.py --date 2026-12-19
```

## 7. 运维要点

- **母版是唯一构建源**：改动页面必须改 `_archive/单文件完整版_含双端_2026-12-10.html`（或 `patch_master*.py`），否则 `npm run build` 会覆盖。
  母版正文片段按行号提取，**在正文区之前增删行会导致片段错位**；`build_pages.py` 内置护栏会在错位时直接报错中止。
- **写操作需要管理员白名单**：`hall_admin` 为空时，登录用户也无法写（RLS 要求 `auth.uid()` 命中白名单）。
- **排班云端表当前为空**（`hall_schedules` 0 行），需管理员登录后执行「导入源表排班到云端」回灌 779 条留存窗口数据。

## 8. 目录速览

```text
├── server/server.js            单端口后端（静态 + /api/v1/db 代理）
├── assets/
│   ├── api.js                  GZXA_API 前端数据访问层（后端优先 / 直连降级）
│   ├── engine.js               业绩引擎（含内嵌业绩快照 RAW）
│   ├── fscore.js               F 分公平分
│   ├── portal.js               用户端 / 管理端
│   └── schedule.js             排班数据层（GZXA_SCHEDULE）
├── tools/
│   ├── import_excel_to_db.js   Excel → 云数据库 upsert 载荷（支持 --apply）
│   ├── verify_excel_vs_db.js   Excel ↔ 云数据库逐字段一致性校验
│   ├── refresh_snapshot.py     云库 → 内嵌快照回灌（刷新母版 RAW + assets/snapshot.json）
│   ├── predict_schedule.py     排班自动预测（同星期几众数 + 容量修正；C 班按单日公平分）
│   ├── build_schedule_source.py  源工作簿 → 真实排班（含人工覆盖与 A/B/C/D 班次）
│   ├── verify_targets.py       指标口径闸门：云端月度指标 vs 源表权威值逐行校验
│   └── fix_monthly_target.py   从源表重建「X月目标」并回灌云端
├── _check/                     jsdom 全站校验（check / check_schedule / check_admin / check_summary）
├── _archive/                   母版与历史归档
├── schema.sql / baas_schema_postgres.sql   表结构（MySQL 版 / Postgres 版）
├── openapi.json                接口契约草案（注意：线上实际数据通道是 PostgREST，非 /api/v1）
└── build_pages.py              构建脚本（母版 → 页面 + 共享脚本）
```

## 9. 已知问题

| # | 问题 | 影响 | 状态 |
|---|---|---|---|
| 1 | `hall_admin` 白名单为空 | 所有写接口对任何人都不可用 | 需人工在云端补白名单 |
| 2 | `hall_schedules` 云端 0 行 | 排班看板只能看内置快照 | 需管理员登录后回灌 |
| 3 | 4/11 业务项在源表无来源列 | `蓝牙卡/生态美的/E安卫士/生态欧派` 恒为 0 | 口径确认中 |
| 4 | 月度目标 6~12 月口径漂移 | 目标达成率口径与源表不一致 | 需人工核对 |
| 5 | `openapi.json` 与线上实现不一致 | 文档描述的 `/api/v1/*` 业务路由线上 404 | 以 `assets/api.js` + `server/server.js` 为准 |
| 7 | 每日自动化与多页面站点曾互相覆盖发布 | 自动化把 `index.html` 覆盖成单文件版，线上双端消失 | 已隔离：自动化输出改 `index.auto.html`，多页面 `index.html` 只由 `build_pages.py` 产出 |
| 8 | 内嵌快照会随云库变旧 | 快照固化在母版 `const RAW` 里 | 每日用 `python tools/refresh_snapshot.py --apply` 回灌（保留周末口径 + 范嘉欣），再 `npm run build` |
| 6 | 业绩快照 `RAW` 内嵌在前端产物 | 全年明细可被任意访客读取 | 需改为后端分页下发 |
