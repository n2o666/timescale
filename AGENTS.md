# 工作区规范

- 保留现有功能与用户未提交的修改；本文件适用于整个工作区。
- 应用统一称为「timescale」（小写）。默认皮肤使用原创应用 icon，`npm run icons` 同步生成。旧设置中的皮肤 ID 保持兼容。
- 应用使用原创 icon：雾蓝底、米白日程卡片、暖黄色提醒光点。矢量原图为 `resources/branding/icon.svg`，`npm run icons` 导出本机 PNG/ICO，发布时自动生成。应用 icon 独立于测试皮肤，皮肤加工脚本不得覆盖它。
- `package.json` 是当前版本号唯一来源，`package-lock.json` 根包版本同步。
- 默认交付命令为 `npm run dist`：`dist/` 只保留当前版本的点击即用便携 EXE。
- 仅在用户明确要求安装版时运行 `npm run dist:setup`，保留当前便携版和当前 Setup。下一次默认发布删除 Setup、旧版及中间产物。
- 发布先在 `private/release-staging/` 构建并校验，成功后替换产物，再清理旧版。构建失败保留原来的可用版本；禁止提前清空 `dist/`。
- 本地日志、用户数据测试、截图、原图、会话元数据、凭据、导出和非公开素材集中到 `private/`；该目录整目录 gitignore，禁止强制添加。
- 程序现有用户数据继续位于系统 `userData`（Windows 为 `%APPDATA%/desktop-agent`）；不可为了整理仓库移动或删除运行中的真实数据。需要复制进工作区时放 `private/`。
- 测试不得读取真实工作区、日程或推送凭据；本机冒烟测试只存放 `private/tests/`，默认测试排除该目录。
- 公开文件不得包含真实密钥、Webhook、个人账号、机器专属路径、用户数据和没有分发授权的图片。示例用合成数据。打包资源只选皮肤和图标，禁止把 `private/` 整体打包。
- 交付前运行 `npm run check:public`、`npm run test:release`、`npm run typecheck` 和 `npm test`；资源路径变化时验证构建与相关 Electron 回归。
- 上传 GitHub 前检查将提交的 diff 与历史。`.gitignore` 不会清除已经跟踪的文件或历史；发现真实凭据时先隔离并报告，不得擅自上传或重写历史。
- 公开提交使用匿名作者信息：本仓库提交作者和提交者统一使用 `Desktop Agent contributors <contributors@example.invalid>`。本地 Git 已设置该身份；不得恢复全局的真实身份。公开检查同时校验作者元数据。
- 不自动上传 GitHub。只上传 Git 中审核过的文件，禁止直接上传工作区 ZIP 或本机便携 EXE（可能含仅限个人使用的素材）。
- 全应用深色 UI 采用黑底鎏金。面板、弹窗、番茄钟、桌宠气泡及后续新增界面共用 `src/renderer/shared/dark-theme.css` 的主题变量。以墨黑分层、象牙白正文、香槟金主操作与焦点、细金线和局部金属渐变为准；分类色与错误等状态色保留其含义。验证深色、浅色、跟随系统，以及番茄钟全屏与窗口回退时的遮挡情况。
