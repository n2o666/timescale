# timescale

桌面日程与计划助手（Electron + Vue 3 + TypeScript），提供可自定义皮肤的常驻桌宠交互，支持日程自然语言录入与多层提醒（本机冒泡 + 系统通知 + 微信推送）、多工作区计划聚合与勾选回写、晨报/周报推送、番茄钟、统计与皮肤系统。

> 仓库包含可公开的源码、合成测试和文档。个人日志、真实工作区测试、截图、会话元数据和非公开素材统一放在 `private/`，整目录不入 Git；运行 npm run icons 即可生成原创默认皮肤和应用图标。

## 快速开始

```bash
npm install          # electron 二进制走 .npmrc 里的 npmmirror
npm run icons        # 从原创 SVG 生成应用与托盘图标（发布时自动运行）
npm run dev          # 桌宠出现在屏幕右下角；托盘有菜单
npm run typecheck    # 双 tsconfig 类型检查
npm test             # vitest：解析器 / 统计 / 推送 / 拖拽等纯函数单测
npm run check:public # 检查可提交文件及 Git 历史中的常见隐私模式
npm run test:release # 发布清理与路径边界测试
npm run dist         # 只生成最新点击即用便携版，成功后清理旧版
npm run dist:setup   # 仅在明确需要 Setup 时运行，生成当前便携版 + 安装版
```

从托盘退出旧实例后，直接运行 `dist/` 中的 timescale 便携版即可启动。用户数据继续沿用 `%APPDATA%\desktop-agent`。默认只保留最新便携 EXE。需要安装版时运行 `npm run dist:setup`。下次默认发布会清除 Setup。构建失败会保留原有版本。

**资源准备**（默认皮肤与图标自动生成，可另行导入自备皮肤）：

| 路径 | 用途 |
| --- | --- |
| `private/resources/skins/<皮肤id>/` | 皮肤：`skin.json` 清单 + 各姿势立绘（idle/sleep/…），清单驱动，缺失姿势自动回退 idle |
| `private/resources/icon.png` | 托盘图标，由 `npm run icons` 生成 |
| `private/build/icon.ico` | 应用图标，由 `npm run icons` 生成 |

## 功能总览

- **桌宠窗**：透明置顶、呼吸待机、单击开心 + 快速录入、双击开面板、长按拖拽（主进程采样跟随）、摸头彩蛋；23:00 后自动睡姿
- **日程**：中文自然语言解析（今天/明天/这周X/周X/M月N日/`10.24` 点分日期/`2026-11-02` 完整年份/`45分钟后` 等相对时长）+ 表单兜底；时间段（上午十点到十二点）；只有日期没有钟点自动记为全天日程（不做定时提醒）；重复日程按次完成——划掉当期后下一周期自动出现（日程页与今日页同一套 occurrence 规则）；提前提醒（默认提前 3 小时 + 1 小时）；贪睡；勿扰时段；系统通知兜底；错过补发
- **日程属性**：普通日程 / 会议 / 考试三种预置属性，自定义名称和底色、属性筛选；日程页、面板快速录入和桌宠快速录入共用，今日页显示彩色标签
- **自由时间**：在日／周时间轴拖放半透明计划块，拖动移动、上下边缘调时长、双击写备注、悬停看详情；可与日程同时显示，月历显示计划标记
- **计划**：适配器注册表模式聚合多个工作区的今日任务，支持勾选回写源文件；文件变更监听自动刷新
- **微信推送**：日程提前提醒、晨间播报、周日周报三类内容推到手机（WxPusher / Server酱 / 企业微信群机器人三通道）
- **主面板**：今日（问候 + 接下来 + 合并时间线 + 最近 7 天统计）、日程、计划、皮肤、设置五页签；快速录入条
- **其他**：番茄钟、连续打卡统计、全局快捷键（可自定义）、数据导出/导入、每日备份、崩溃日志

番茄钟点击标题、倒计时或「全屏专注」即可进入全屏，开始专注时也会自动打开。深色主题使用墨黑表盘、金色刻度、大号倒计时和细线进度环，休息阶段以柔和浅金区分；支持暂停、继续、结束本轮及跳过休息。Esc 或右上角退出后继续计时，重新打开沿用当前进度；全屏受系统限制时使用铺满窗口的专注界面。

## 自由时间计划（v0.14.0）

1. 打开「日程 → 分配自由时间」，或切换到日／周／月视图，在时间轴上分配计划。提供学习、阅读、复习、练习、项目、技能和运动等通用模板，默认 60 分钟，户外运动 90 分钟。可拖到任意钟点；点击模板会寻找所选日期 09:00–22:00 的首个空档。空白处双击或「＋ 计划」可新建自定义计划，所有时长均可调整。
2. 拖动计划可改变钟点，周视图可跨日期移动；拖动上下边缘改变开始或结束，按 15 分钟吸附，Esc 取消拖动。双击后可精确到分钟编辑名称、日期、颜色和详细备注。备注以纯文本保存，悬停或键盘聚焦时直接预览。
3. 日程、自由时间计划和课程共用时间线，按时间排列，仅在时间重叠时临时并排。「日程」「计划」「课程」可独立开关，「自动」根据当前日期范围显示日程与计划。属性筛选只影响日程。
4. 提供重叠提示、可用时间统计、当前时刻线、复制到空档及单步撤销（新增、调整、编辑、删除）。聚焦计划后，方向键移动，上下键每次 15 分钟，左右键切换日期；Shift + 上下键调整结束时间，Enter 编辑，Delete 删除。

计划至少 15 分钟，范围为同一天 00:00–24:00；跨午夜的计划可分成两块。未设结束的日程按 30 分钟估算，跨午夜和重复日程沿用原时长，全天事项不占用钟点。计划允许与日程重叠，标记仅作提示。自由时间计划不触发提醒，也不修改工作区文件；存于现有 `schedules.json` 的独立 `timeBlocks` 字段，随日程备份和导入导出保存，旧日程无需迁移。

## 日程属性与新版界面（v0.13.0）

1. 在「日程」页输入安排，选择属性后解析、确认；也可点「手动填写」选择日期和重复规则。点击已有日程的名称或「编辑」可修改属性及日程内容。
2. 点「管理属性」展开编辑区：点已有属性修改名称与底色，或点「新建属性」添加；提供柔和预设底色及自定义颜色。每条日程选择一个属性，旧日程自动显示为普通日程。
3. 列表上方用「全部」或属性按钮筛选，数量随日程更新；没有匹配项时显示空态。属性改名、换色会同步应用到已有日程，无需逐条修改。
4. 单击桌宠，选择「记一条」后，在保存按钮左侧选择属性；面板顶部快速录入条也可选择。桌宠保存后，已打开的面板自动刷新。

界面统一使用线条导航图标、柔和选中底色、圆角卡片与更宽松的留白，日程录入、属性管理和列表各有清晰层次，支持深浅色和窄窗口。

**数据与接口**：`Schedule.tagId?: string` 关联 `AppSettings.scheduleTags?: { id, name, color }[]`；属性目录随 `settings.json` 的备份和导入导出保存。属性 ID 固定，名称去空白后需唯一、1–20 字符，底色为六位十六进制颜色，最多 40 个属性，保留默认属性。旧数据/未知属性回退普通日程，更新不会批量重写已有日程。编辑时保留原 ID、创建时间、提前提醒、重复规则和完成记录。

继续使用 `settings.get/set` 和 `schedules.upsert/list`，未新增外部 API、账号或 npm 依赖。新增 `PanelBus` 的 `schedulesChanged` 消息负责面板刷新；现有 `settingsChanged` 同步属性。`onBus` / `onPanelBus` 现在返回取消订阅函数，页面卸载时释放监听。共享校验与颜色工具在 `src/shared/scheduleTags.ts`，选择器和徽标在 `src/renderer/shared/`。

自动化检查使用合成测试和隔离配置，不读取真实日程、工作区内容或推送凭据。

```powershell
npm run build
.\node_modules\.bin\electron.cmd tools/tags_regression.cjs
.\node_modules\.bin\electron.cmd tools/hold_regression.cjs
.\node_modules\.bin\electron.cmd tools/resetpos_regression.cjs
```

截图与测试配置在 `private/assets/_raw/tags-regression/`，不随库或安装包分发。统一使用 `npm run dist`（仅便携版）或按需 `npm run dist:setup`，自动复用本机 Electron。发布在 `private/release-staging/` 构建，验证成功后更新 `dist/`，清理旧版本、Setup（默认发布时）、blockmap 和解包目录。不要绕过发布脚本直接运行 electron-builder。

## Blackboard 作业同步

1. 登录南科大 Blackboard，在「日程表」底部选择「获取外部日历链接」并复制 iCal 链接。
2. 打开 timescale 的「日程 → Blackboard 同步」，粘贴链接后点击「订阅并同步」。同步的条目可在「作业 DDL」属性下筛选。已有同名属性时会直接使用。

应用启动时及运行期间每 30 分钟同步一次，也可以手动点击「立即同步」。新版在同步时合并旧版生成的重复作业。如果其中一条已勾选，合并后仍为完成状态。完成的作业默认从列表收起，可通过「显示已完成作业」查看或取消勾选。可用的作业链接或稳定标识支持改期后继续沿用原记录，缺少稳定标识时用作业名、截止时间及可用的课程信息识别重复条目。

订阅提供课程信息时，日程显示为「课程 · 作业」。如果订阅只给出作业名和截止时间，在该条目点击「补课程」，填写 Blackboard 事件详情里的「日程表」名称。之后同步会保留补填的课程名。手动删除后会跳过该作业，停止订阅会保留现有日程。

订阅链接在本机使用系统凭据加密保存。Blackboard 只会提供已发布到日程订阅的截止时间。[Blackboard 经典版日程说明](https://help.anthology.com/blackboard/instructor/en/original-course-view/set-up-courses/calendar.html)

## 工作区适配器

计划来源是「适配器注册表」：每个工作区类型一个文件（`src/main/plans/adapters/`），`detect(dir)` 识别 + `getTodayTasks(dir)` 解析 + `toggle(task)` 回写，新增类型只加文件。

| adapter | 识别方式（通用描述） | 回写约定 |
| --- | --- | --- |
| `english` | 按今天日期匹配 `Day(N)_M.D学习任务` 文件夹，读其中 `今日学习任务.md` 的 `### ① 标题（25 min）` 分组复选框 | 同行 `[ ]`↔`[x]` |
| `npu` | 读台账「当前进行单元」→ 对应单元的 `01_学习任务书.md` | 任务书表格任务写台账 ☑ |
| `project_learning` | 读 `PROGRESS.md` 当前周次 → 周任务清单表格（无复选框，🔴核心/🟡可选） | 向「已完成清单」追加带完成日期的记录 |
| `generic_markdown` | 任意含 `- [ ]` 的 md；日期感知筛选（今天 → 最近一天 → 全量） | 完成即删行（防误删：行内容校验 + ±3 行按标题搜索） |

**配置**：设置页添加工作区目录 + 选择 adapter（或 auto 自动识别）。路径支持绝对路径，或相对当前用户 `~/Desktop` 的相对路径。所有适配器自动排除 `.zcode/` 与 `node_modules`。

## 提醒与推送

- 提前提醒触达两路：桌宠冒泡（可完成/贪睡/详情）+ 微信；冒泡被忽略 N 分钟后系统通知兜底
- 晨间播报（默认 08:30）：桌宠冒泡 + 微信推送当日日程逐条与各工作区计划抽样；推送前自动刷新计划快照
- 周日周报（默认 21:00）：本周完成明细、连续打卡、近 7 天分布、各工作区待办、未来一周日程预告
- 勿扰时段只静默本机冒泡；托盘「暂停提醒」全部静默

## 目录结构

```
Desktop_Agent/
├─ src/
│  ├─ shared/        # 主/渲染共用：ipc.ts（通道名集中）、types.ts、constants.ts、drag.ts、scheduleTags.ts
│  ├─ main/          # 主进程：scheduler（提醒循环）、plans（适配器+监听）、schedules（NL 解析+存储）、
│  │                 #   wechat/wechatCore（推送）、stats、pomodoro、skins、store（设置/备份）、windows、tray
│  ├─ preload/       # contextBridge 暴露 window.api
│  └─ renderer/      # pet（桌宠页）+ panel（面板页，五页签）+ shared（属性选择器/徽标）
├─ resources/branding/ # 原创应用图标 SVG，可随仓库公开
├─ tests/            # vitest 纯函数单测（解析/统计/推送/拖拽/通用适配器）
├─ tools/            # 发布、隐私检查与独立回归（release / check-public / tags_regression / hold_regression）
├─ private/          # 本地隐私与素材：日志、真实测试、截图、元数据、resources、build（不入 Git）
└─ dist/             # 仅最新便携 EXE；明确要求时附当前 Setup（不入 Git）
```

## 关键机制（改代码前必读）

- **点击穿透握手**：桌宠窗平时 `setIgnoreMouseEvents(true, {forward:true})`，渲染层逐帧命中立绘矩形切换 `pet:set-clickable`；改交互必须保持双向握手
- **拖拽**：渲染层只发 press/drag-start/drag-end 信号，主进程采样光标-窗口关系并 16ms 跟随；位置数学在 `src/shared/drag.ts`（纯函数）
- **PetBus / PanelBus**：主进程 → 渲染层的单通道对象消息 union，新事件扩展 type 而不是新开通道
- **存储 schema 只增不改**：新字段必须 optional 并进 DEFAULTS 浅合并，旧配置永不失效
- **IPC 三处一致**：新增通道 = `shared/ipc.ts` 常量 + main handler + preload 暴露
- **适配器注册表**：新增工作区类型只加 `src/main/plans/adapters/` 一个文件并注册

## 开发约定

- TS strict 全开；交付前 `npm run typecheck` 与 `npm test` 必须全绿
- 提交信息以版本号开头（如 `v0.13.0: ...`）；`npm run dist` 产物不入库
- 本地开发记录 `private/log.md`、真实工作区冒烟测试 `private/tests/adapters.test.ts`、`private/tools/` 素材加工脚本不随仓库分发；默认测试排除整个 `private/`
- 后续在本文件夹更新并交付最新点击即用 EXE，同时更新 README 和 `private/log.md`；Setup 仅按明确要求生成，遵循 `AGENTS.md`

## 应用图标与测试皮肤

应用名称为「timescale」，是一款通用日程与计划工具。默认皮肤和应用 icon 共用原创「日程卡片 + 提醒光点」设计：雾蓝底、米白卡片、暖黄色光点。矢量原图为 `resources/branding/icon.svg`，可随仓库公开；`npm run icons` 导出 PNG、含 16–256px 图层的 ICO 和默认皮肤，发布时自动生成。已选择的其他皮肤可继续使用，旧皮肤 ID 保持兼容。

本仓库包含原创应用图标的 SVG 源文件，**不包含任何第三方立绘或照片素材**；默认皮肤由原创 SVG 生成；导入其他皮肤时需自行确认素材使用权。皮肤清单（`skin.json`）的 `source` 字段用于记录素材来源，请保留。

## 隐私与公开上传

- `private/` 是工作区内本地资料的唯一存放位置；具体分类见 `docs/WORKSPACE.md`。现有程序用户数据继续留在系统 `%APPDATA%/desktop-agent`，不迁移、不删除。
- `.gitignore` 额外拦截 `.env`、证书私钥、用户设置、日程、备份和构建产物；不要使用 `git add -f` 绕过规则。
- 上传前运行 `npm run check:public`，人工复核提交差异及 Git 作者信息。脚本检查可提交文件、所有可达历史文件内容及匿名作者元数据，仅输出问题位置，不回显密钥；模式扫描不能替代人工检查。
- GitHub 只接收经审核的 Git 文件。整个工作区 ZIP 和本机 EXE 可能带有非公开内容或仅限个人使用的素材，不直接上传。公开分发 EXE 前需换成有分发授权的素材。
- `dist:setup` 的应用标识统一为 `com.timescale.app`；历史安装版使用过旧标识，首次改用新 Setup 前应手动卸载旧安装版，便携版和原用户数据路径不受此影响。

公开源码快照不包含本机旧历史、会话检查点或个人测试记录；提交统一使用匿名身份 `Desktop Agent contributors <contributors@example.invalid>`。

## 快捷键显隐与启动显示（v0.13.10）

`Alt+Q` 显示/隐藏桌宠，`Alt+N` 显示/隐藏主界面，保留已有自定义按键。移除原生 `setOpacity` 及构造器 `opacity=0`，避免透明窗口停留在不可见状态。隐藏时先通过网页 visibility 清空内容，完成绘制后隐藏原生窗口；显示时恢复网页内容，保留取消及有界等待。显示流程不使用截图 API。

启动测试使用独立合成 profile，不读真实日程：

```powershell
npm run build
.\node_modules\.bin\electron.cmd tools/startup_regression.cjs
.\node_modules\.bin\electron.cmd tools/startup_regression.cjs --stalled
```

窗口回归使用隔离合成配置，视觉效果可按上述命令在本机复核。
