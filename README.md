# Puppy Assistant · 工作笔记

一个以本机文件和数据为中心的个人工作管理工具：把今日待办、工作日志、项目档案与工作报告放在一起，减少重复整理。

当前源码版本 **5.11.0**（数据结构 14）。Puppy Assistant 在原工作笔记基础上加入主动工作助理、桌面伙伴、可自定义的工作习惯及 Writing 写作工作区。[更新记录](CHANGELOG.md)

首页整合四象限待办、提醒与随手记录；助理可以根据已授权的工作记录整理跟进建议和汇报提纲，不代替用户确认工作成果。基础工作管理仍可离线使用。

GitHub 源码与安装包的发布状态独立管理。历史源码标签和版本文档保留，公开下载以 GitHub Releases 实际附件为准。5.11.0 已有本地构建与隔离验证记录，尚不能据此宣称实际安装升级、卸载与新电脑验收完成。追溯规则见 [版本管理](VERSIONING.md)。

**仅允许非商业用途。** 自有代码、文档和品牌资源采用 [PolyForm Noncommercial 1.0.0](LICENSE)，版权范围见 [NOTICE.md](NOTICE.md)。允许在许可范围内阅读、研究、修改、分享与共创；商业用途不在本许可授权范围内。第三方组件保留原有许可。

## 功能

- **今日工作**：周目标、月目标、四象限待办、单层子事项、跨天待办顺延和快速记录。
- **工作日志**：按日期和项目查看工作事实，编辑记录并导出。
- **随手记录**：按需浏览本机文件夹，打开 Markdown、纯文本、图片和常见办公文档。可以在选中的目录新建文件夹或 Markdown，支持 Markdown 源码、预览、沉浸模式、移动、重命名和删除。从文件树隐藏文件夹时保留磁盘文件。
- **项目管理**：项目列表与档案，支持上传/粘贴/编辑、删除恢复、一键 AI 生成；首份全量，已有档案只读取近7天更新材料。人工保存不受模板结构限制，保留历史与冲突检查。
- **项目需求**：每项目按月独立需求表，完整描述、首行录入、下拉修改、系统/板块历史值选择、上月未完成递延、Excel预览导入/导出及“一句话需求”AI自动入表。
- **工作报告**：左侧显示报告列表，右侧默认显示首份报告的正文。可按指定日期创建、编辑和导出周报与月报。
- **Puppy Assistant**：汇总工作动态、跟进与汇报机会，支持对话、可编辑的汇报提纲、定时工作习惯和本机自动整理。外发资料仍需授权。
- **桌面陪伴**：支持桌面小狗、可自定义的伙伴与数字人，按伙伴管理对话、性格、记忆和权限；绘图及模型环境按需配置。
- **Writing**：以列表或网格管理文章，使用 Markdown 编辑、历史版本、标题润色和随手记录转文章，支持外部文件保存与冲突保护。
- **设置**：提供模型、模板、数据、工作时间与提醒、启动与接入和外观设置。下班前提醒默认关闭，开启后按工作日和下班时间触发。
- **可选 AI**：本机 Ollama 或兼容 Chat Completions 的 HTTPS 接口；可限制项目仅本地处理，AI 结果需要人工核对。

基础工作管理不需要模型账号。可选外部 CLI 或云端模型的使用取决于账户权限、可用环境和明确授权。

## 从其他 Agent 连接

1. 打开工作笔记，进入「设置 → 启动与接入」。本地 MCP 默认启用，数据权限由你勾选。
2. 分别授权工作日志、随手记、今日工作的查询与新增。随手记只授权首页记录，浏览到的其他文件不在 MCP 授权范围内。能从关联记录识别为「仅本地处理」项目的数据会被过滤。
3. 点击「复制 MCP 配置」，将 `work-notes` 条目加到支持本地 `stdio` 的 Agent 中。接受 `mcpServers` JSON 的客户端可直接合并这段配置。工作笔记打开或驻留托盘时即可调用。

可以试问「查询本周工作日志」「随手记一下这条想法」或「给今天添加一个待判断事项」。写入会直接落到对应模块。填入同一个 `request_id` 重试同一笔新增时，只会保存一份。MCP 只返回授权范围的数据，Agent 的模型仍可能在云端处理工具结果。

## 技术与支持范围

| 部分 | 实现 / 状态 |
| --- | --- |
| 本地服务与数据 | Python、SQLite；服务只监听本机回环地址 |
| 页面 | 原生 HTML / CSS / JavaScript，无前端依赖安装步骤 |
| Windows 桌面 | C# WinForms + WebView2，主要使用环境为 Windows 10/11 x64 |
| 协作 | GitHub 代码共创；应用仍为本机单用户工具，无云端同步 |

## 下载安装

公开附件见 [GitHub Releases](https://github.com/DeshawnYO/work-notes/releases)。最新本地封装的信息见 [5.11.0 Windows 版本说明](releases/windows/5.11.0/README.md)；源码更新不代表对应安装附件已发布。

完整目录见 [安装包与历史版本](releases/README.md)。安装前核对校验值，建议使用独立数据与项目副本试用。仅允许非商业用途。

升级前备份完整数据目录、外部项目文件、Writing 的 Markdown 与 assets 目录和其他外部归档。缺少 WebView2 Runtime 的电脑需要先安装该组件。[Microsoft WebView2 下载](https://developer.microsoft.com/microsoft-edge/webview2/#download-section)

## 从源码运行

建议使用 **Windows x64、Python 3.14**。源码可直接通过浏览器访问；Windows 安装包构建另有运行时及工具要求。Node.js 仅用于开发时检查 JavaScript。

在克隆目录打开 PowerShell，安装文档处理依赖：

```powershell
python -m pip install -r requirements.txt
```

使用独立数据、独立项目目录和端口，关闭自动调度：

```powershell
$devRoot = Join-Path (Get-Location) '.local/community-dev'
New-Item -ItemType Directory -Force -Path "$devRoot/data", "$devRoot/projects" | Out-Null
$env:PERSONAL_WORKBENCH_DATA_DIR = "$devRoot/data"
$env:PERSONAL_WORKBENCH_PORT = '18766'
$env:PERSONAL_WORKBENCH_DISABLE_SCHEDULER = '1'
python -B -X utf8 server.py
```

访问 <http://127.0.0.1:18766/>；若端口占用，换一个空闲本机端口。结束时按 Ctrl+C 并关闭专用终端。测试项目只接入此次 `.local/community-dev/projects/` 下的子目录，不用真实工作资料测试。

服务会在指定目录创建数据库。首次运行保持模型未配置即可使用基础功能。关闭调度器不阻止主动 AI 调用；验证时使用模拟结果，避免调用真实云模型。

旧 `启动工作台` 入口及 `build_portable.py` 用于历史本机/私人迁移流程，可能沿用已有数据库或复制接入项目；开发请使用上述隔离方式。

## 目录与文档

```text
根目录 Python 文件    业务、数据、服务与旧启动/迁移入口
static/               页面、交互与样式源码
scripts/              样式生成、隔离开发入口与资源同步
packaging/windows/    Windows 窗口及安装构建源码
packaging/harmonyos/  未完成的鸿蒙工程骨架
assets/brand/         品牌资源
vendor/               pypdf 及原有许可证
docs/                 开发手册、设计规范、需求方向与发布规则
releases/             按版本组织的安装包目录、下载链接与校验信息
```

- [发布管理](docs/发布管理.md)：版本目录、安装包附件、校验与升级。
- [目录说明](docs/目录说明.md)：公开文件与本地归档边界。
- [贡献指南](CONTRIBUTING.md)：Fork、分支、验证与 Pull Request。
- [开发手册](docs/开发手册.md)：模块、数据隔离、构建与验证；部分历史资料仅保留在作者本地。
- [设计规范](docs/DESIGN.md)：设计演进与历史规则；现行交互以 V5.11.0 开发手册及源码为准。
- [需求方向草稿](docs/requirements/V2.0.md)：历史方向，不代表细节均已确认。
- [Agent 工作约定](AGENTS.md)：使用编码助手前阅读。
- [安全反馈](SECURITY.md)：敏感问题的报告方式。

`static/style.css` 为生成文件。修改样式源码后执行 `python -B scripts/build_notebook_styles.py`，同时提交生成文件。

## 共创与数据边界

欢迎 Issue、功能建议、文档改进和代码 PR。先提出问题，再 Fork、建立功能分支，完成必要验证后提交 Pull Request，由维护者审核合并。公开仓库不向所有人开放直接写入主分支。贡献按同一非商业许可提供，详见 [贡献指南](CONTRIBUTING.md)。

数据库、密钥、真实项目、备份、历史对话、验收材料与运行时不纳入源码仓库。安装包二进制作为 GitHub Release 附件，版本说明与校验值保留在 releases/。数据库备份不等于项目文件备份；项目 Word 和档案可能位于外部目录。

模型密钥由当前 Windows 用户账户保护。云端模型在相应操作中使用所选资料，并受项目本地处理限制约束。保留本机访问、会话校验、未保存保护及历史记录机制。

首次源码快照保持原有范围。历史安装包现已单独归档，精确构建源码未知；后续新构建应记录实际源码提交。源码检查、构建清单核对不等于实际安装、升级、托盘、卸载或新电脑离线验收。
