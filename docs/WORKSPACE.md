# 工作区与发布

## 本地资料

| 目录 | 内容 | Git / 安装包 |
| --- | --- | --- |
| `private/log.md` | 本地开发记录 | 均排除 |
| `private/assets/_raw/` | 原图、截图、回归夹具、测试 profile | 均排除 |
| `private/metadata/` | 原 `.mimosa/`、`.zcode/` 及发布目录的本地元数据 | 均排除 |
| `private/tests/` | 涉及真实工作区的本机测试，默认不运行 | 均排除 |
| `private/tools/` | 个人工作区操作、素材加工脚本 | 均排除 |
| `private/history/` | 已校验的 Git 历史备份 bundle；私有历史从可推送分支移出 | 均排除 |
| `private/cache/` | TypeScript 增量缓存与独立图标渲染 profile | 均排除 |
| `private/resources/` | 自备皮肤与自动生成的托盘图标 | 不入 Git；只有皮肤图片、清单和图标随本机 EXE 打包 |
| `private/build/` | 由原创 SVG 自动生成的 `icon.ico` | 不入 Git；图标用于本机 EXE |
| `private/data/` | 手动导出的设置、日程、备份、凭据 | 均排除；没有需要时不用创建 |
| `private/branding/` | 最新图标 PNG 预览，原 SVG 在公开目录 | 均排除 |
| `private/release-staging/` | 发布中间文件，成功后删除 | 均排除 |
| `dist/` | 当前版本便携 EXE；明确要求时附 Setup | 不入 Git |

开发时资源由 `src/main/paths.ts` 从 `private/resources/` 读取；打包后仍从应用资源目录读取。真实运行数据继续由 Electron 存放在系统用户目录，Windows 为 `%APPDATA%/desktop-agent`，工作区整理不影响已有设置和日程。

应用统一称为「timescale」（小写），默认皮肤与 icon 共用原创「日程卡片 + 提醒光点」图形。`resources/branding/icon.svg` 可随 Git 公开；发布脚本会调用 `tools/build-icons.cjs`，自动导出本机 PNG、ICO 和默认皮肤。旧皮肤 ID 保持兼容，不包含第三方测试素材。

公开克隆后运行 `npm run icons` 生成 `private/resources/icon.png`、`private/build/icon.ico` 和 `private/resources/skins/timescale/`，无需另备图片即可启动。默认皮肤清单位于 `resources/skins/timescale/skin.json`；所有姿势共用 icon 图片，拖动、提醒等交互沿用现有机制。自备皮肤放在 `private/resources/skins/<id>/`，每个目录包含 `skin.json` 和对应图片，也可在设置中导入、切换。最小清单示例：

```json
{
  "id": "my-skin",
  "name": "我的皮肤",
  "poses": { "idle": "idle.png" },
  "baseHeight": 190,
  "source": "自行绘制或取得授权的素材"
}
```

不要把没有分发授权的素材或本机 EXE 上传到 GitHub。

## 发布命令

- `npm run dist`：先检查公开文件，在暂存目录构建当前便携版，成功后覆盖当前 EXE 并删除旧版本、Setup、blockmap、更新清单、解包目录。
- `npm run dist:setup`：仅在用户要求 Setup 时使用，生成当前便携版和安装版，清理以前版本。
- 构建失败时保留上次 `dist/` 产物，失败的暂存文件只位于 `private/`；正在运行的 EXE 无法被替换时先退出旧实例再重试。
- 不手工积累带版本号的源码副本、安装包副本或 `old/`、`backup/` 发布目录；源码历史由 Git 管理。用户数据备份不属于旧程序版本，不能按此规则删除。

## 上传前检查

运行 `npm run check:public`、`npm run test:release`、`npm run typecheck`、`npm test`。资源路径变化时还需构建及相应 Electron 回归。

公开检查覆盖 Git 已跟踪文件、未忽略的新文件和所有可达历史文件快照，检测常见服务密钥、带密码的 URL、私钥、个人用户目录、误跟踪的私密目录和二进制文件。报告只包含路径、行号和类别。扫描不是完整安全审计，仍需复核提交内容和 Git 作者名 / 邮箱。

公开提交的作者和提交者使用匿名身份 `Desktop Agent contributors <contributors@example.invalid>`。上传前检查实际提交树、提交元数据和可达历史，不上传本机会话检查点、旧历史备份或个人测试记录。

`.gitignore` 无法隐藏已提交的内容。如果发现历史中有真实凭据，停止上传，隔离文件并报告，由用户决定凭据轮换及历史处理。不要自行强推或重写历史。
