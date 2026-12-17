# 广州新奥 · 营业厅劳效看板 — 独立项目基础架构

本项目以现有应用 `wbapp_NSIy9rtoYyPI0fD5r9q1kj` 为基线，复刻其核心功能、页面结构、交互流程与视觉风格，并提供可独立运行的前端、后端接口、SQLite 数据库和数据初始化脚本。**不新增无关业务功能。**

## 快速运行

```bash
# 1) 初始化数据库（已随项目提供 data/app.db；如需重建执行）
python3 scripts/init_db.py
# 强制重建：python3 scripts/init_db.py --force

# 2) 启动服务（无第三方依赖，Python 3.9+ 标准库即可）
python3 server/app.py

# 3) 浏览器打开
http://127.0.0.1:8765/
```

首次启动若数据库不存在，`server/app.py` 会自动执行初始化。

## 目录结构

```text
hall-efficiency-project/
├── config.json                 # 端口、数据库路径、写入开关、默认操作员
├── db/schema.sql               # 数据库表结构
├── seed/
│   ├── snapshot.json           # 已核验全年业绩快照（2830 条人员日记录）
│   ├── fscore.json             # F 分预计算结果与口径说明
│   └── versions.json           # 版本更新记录
├── scripts/init_db.py          # 数据库初始化与种子数据灌入
├── server/
│   ├── app.py                  # HTTP 服务与路由
│   └── repository.py           # SQLite 数据访问、快照重建、业绩更新
├── static/
│   ├── index.template.html     # 页面骨架（服务端注入快照）
│   ├── css/app.css             # 原应用视觉样式
│   └── js/
│       ├── app.js              # 原页面计算与渲染逻辑（改为读取注入快照）
│       ├── cloud-adapter.js    # 将原云同步改为本地后端 API
│       └── fscore.js           # F 分看板渲染
└── data/app.db                 # SQLite 数据库
```

## 页面与交互基线

- 顶部蓝色渐变 Hero、KPI 卡片、吸顶控制栏、分区导航。
- 控制项：业务体系、统计粒度、选择期间、筛选业务、计算口径、显示口径。
- 操作：权重配置、恢复默认/归一化、CSV 导出、打印、版本记录、数据同步。
- 分析板块：口径对比（总览/月度结构/单人拆分）、F 分公平分、单项业务排名、总劳效排名、四大类分项、日劳效专榜、结构与口径对照、全员劳效总表、口径说明。
- 表格支持搜索、点击表头排序、当前口径列联动、领先者高亮。

视觉风格沿用原应用：浅灰蓝底、白色圆角卡片、蓝色主色，燃气具/暗装/安防/保险分别使用琥珀/绿/靛/粉，排名条带与 KPI 左侧色条保持一致。

## 后端接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/` | 渲染页面并注入业绩快照与 F 分快照 |
| GET | `/api/health` | 健康检查 |
| GET | `/api/meta` | 应用元数据 |
| GET | `/api/snapshot` | 完整业绩快照（前端 RAW 结构） |
| GET | `/api/fscore` | F 分快照 |
| GET | `/api/version` | 版本更新记录 |
| GET | `/api/config` | 读取已保存的前端配置 |
| PUT | `/api/config` | 保存前端配置 |
| GET | `/api/records?person=&date=` | 读取单条人员日业绩 |
| PUT | `/api/records` | 更新人员日业绩并写审计日志 |

业绩更新请求体：

```json
{
  "person": "陈嘉文",
  "date": "2026-12-08",
  "values": { "insurance": 0, "geruite": 11707 }
}
```

可通过请求头 `X-Operator` 指定操作员；未指定时使用 `config.json` 的 `default_operator`。

## 数据库模型

- `app_meta`：统计期、门店、业务项、四大类映射等元数据。
- `business_items` / `big4_items`：十一项业务与四大类归类。
- `people`：人员、业务体系、是否排除排名。
- `daily_performance`：人员日业绩，11 个业务项分列 + 总额 + 日期类型。
- `monthly_targets`：月度指标，用于完成度与期间折算。
- `fscore_snapshot`：F 分预计算结果，避免前端重算产生口径漂移。
- `app_config`：前端配置同步。
- `version_log`：版本记录。
- `audit_log`：业绩修改留痕。

## 假设与改动原因

1. **本地后端替代原 WorkBuddy 云服务**：原应用依赖 WorkBuddy Cloud SDK、OAuth 与云数据库。为独立运行，改为本地 SQLite + 标准库 HTTP API；按钮与交互流程保留，文案调整为“本地服务”。
2. **数据基线固定为 2026-01-01 ~ 2026-12-08 已核验快照**：共 2830 条人员日记录，合计 23,418,538.79 元，与原应用口径一致。
3. **F 分使用预计算快照**：原应用 F 分由独立脚本产出；项目直接加载 `seed/fscore.json`，不引入计算逻辑差异。
4. **默认不接入鉴权**：`default_operator=local-admin`，便于本地验证；生产环境需补充登录与角色控制。
5. **移除原 CDN 埋点脚本**：避免独立项目依赖外部统计服务，不影响看板功能。
6. **不自动发布上线**：本项目仅搭建基础架构，不覆盖原线上应用链接。

## 待补充确认

- 是否需要接入真实 WorkBuddy 云登录与白名单权限？
- 是否需要每日源工作簿同步流水线（导入 CSV/XLSX → `daily_performance`）？
- 是否提供逐人每日“当班营业厅”明细？当前仅有 F 分预计算结果，无法在前端重算 F 分。
- 生产部署的主机、端口、HTTPS、备份策略与数据库文件位置。
- 是否需要增加单元测试/数据校验脚本（合计校验、日期类型校验、排名一致性校验）。
- 是否需要把配置同步从“单一默认配置”扩展为多用户配置（当前仅 `default_prefs`）。
