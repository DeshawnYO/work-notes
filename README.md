<p align="center"><img src="assets/brand/work-notes.png" width="108" alt="Puppy Assistant"></p>

# Puppy Assistant · 工作笔记

**一个本机优先的个人工作台与智能工作伙伴。**

把目标、待办、工作日志、项目资料、Git 仓库、工作汇报和写作放在同一个空间。Puppy 可以依据你授权的记录主动发现跟进事项、整理工作成果及准备汇报。外部模型调用与关键操作均受明确的权限设置约束。

适合需要同时推进多个项目、持续沉淀工作知识、定期总结和撰写材料的个人用户。基础工作管理无需模型账号，也不依赖云端同步。

[功能介绍](#主要功能) · [下载安装](#下载安装) · [用户指南](docs/使用指南.md) · [更新记录](CHANGELOG.md) · [参与共创](CONTRIBUTING.md)

## 下载安装

| 项目 | 当前状态 |
| --- | --- |
| 最新源码 | **5.12.0**，数据结构 14 |
| 最新本地 Windows 安装包 | **5.12.0**，32.3 MiB，[版本说明和验证范围](releases/windows/5.12.0/README.md) |
| GitHub 安装包 | [查看 Releases](https://github.com/DeshawnYO/work-notes/releases)，以实际附件为准 |
| 平台 | Windows 10（1607+）/ Windows 11 x64；需 Microsoft Edge WebView2 Runtime |

> 5.12.0 源码及说明见本仓库。对应 Windows 安装包已完成本地构建，公开下载以 Releases 中的实际附件为准。

安装前请核对 [SHA-256](releases/windows/5.12.0/SHA256.txt) 并备份完整数据目录、外部项目文件及 Writing 正文和 assets。5.12.0 安装包未签名、未内置 WebView2 安装程序，尚未完成系统安装向导、实际覆盖升级、卸载或无 WebView2 新电脑验收。[安装与使用指南](docs/使用指南.md#安装与升级)

## 主要功能

| 模块 | 能解决什么问题 |
| --- | --- |
| **今日工作** | 设置周/月目标，按四象限和待判断组织事项，维护子事项、截止日期及跟进日期，跨天顺延。 |
| **Puppy 智能助理** | 汇总工作动态、发现跟进和汇报机会，查看来源、整理提纲、处理建议以及围绕工作记录交流。 |
| **工作习惯与提醒** | 通过自然语言或表单定制多日、多时段规则；在本机进行条件判断、跟进提醒和自动整理。 |
| **桌面伙伴** | 内置小狗、可选自定义伙伴与数字人，支持速记、主动话题、对话、记忆、性格及免打扰设置。 |
| **工作日志** | 按日期、项目记录实际进展，编辑和导出工作事实，持续沉淀工作过程。 |
| **Git 仓库** | 在文件管理中克隆或关联仓库，搜索、预览和编辑文件，比较版本、提交、推送、拉取和管理分支。依赖本机 Git。 |
| **文件管理与随手记录** | 浏览已授权本机文件夹，离线编辑 Markdown、预览图片及常见办公文档；收藏、色标、搜索、移动、重命名。 |
| **Writing 写作** | 管理文章、写作要求、Markdown 正文和历史版本；从随手记录追加灵感，按授权用 AI 润色标题或辅助创作。 |
| **项目管理** | 维护项目档案及需求，支持全量和增量 AI 整理、归档历史、冲突检查、按月需求表和 Excel 导入/导出。 |
| **工作报告** | 按日期范围整理周报、月报；在助理中根据实际工作记录准备汇报提纲和 PPT 草稿。 |
| **模型与设置** | 按用途配置本机规则、Ollama、兼容 API 或支持的 CLI，管理模板、数据、提醒、主题及连接授权。 |

## 界面预览

以下图片来自 5.11.0 和 5.12.0 的独立验证环境，使用模拟数据。

**Git 仓库 · 文件树与 Markdown 预览**

![Git 仓库文件管理](releases/windows/5.12.0/preview.png)

**Git 仓库 · 变更与左右差异对比**

![Git 变更管理](releases/windows/5.12.0/compare.png)

**今日工作 · 首次使用引导**

![Puppy Assistant 首页与新手引导](docs/images/5.11.0-home.png)

**Writing · 文章工作区**

![Writing 文章列表](docs/images/5.11.0-writing.png)

## 5.12.0 的重点变化

- 在「文件管理」中克隆远程仓库或关联本地仓库。兼容 GitHub、GitLab、Gitee 等托管平台及标准 HTTPS、SSH 的企业自建 Git 服务。
- 单击文件即可在右侧预览，支持 Markdown、代码语法高亮、全文搜索及文本编辑，也可新建、移动、删除、上传和下载文件。
- 支持分支切换、新建与合并、勾选提交、获取更新、拉取、推送、查看历史和两种差异视图。
- 企业仓库遵循本机网络及 Git 身份验证设置。保存内容写入本地工作副本，远程同步由用户主动发起。

使用 Git 功能需安装 Git 2.30 或更高版本。第一次操作参见 [Git 使用指南](docs/使用指南.md#git-仓库)。本版支持本地工作副本，拉取采用快进方式。

## 5.11.0 的重点变化

- 汇报提醒先核对工作事实，再附可编辑提纲；没有有效内容时不提示。
- 工作习惯支持提示词创建、多个工作日和多时段执行，优化重复提醒判断。
- Writing 支持网格/列表、文章标题润色和随手记录转文章，完善删除与外部文件保护。
- 优化首页自适应日期条与桌面伙伴更新气泡时的焦点保护。

完整记录见 [CHANGELOG](CHANGELOG.md)。

## AI、数据与隐私

- 本机单用户应用，基础数据保存在选择的本地数据目录；外部项目和笔记文件留在用户指定的位置。
- 基础待办、文件管理及记录不需要 AI。可选本机 Ollama、兼容 Chat Completions 的 HTTPS API，以及受支持的外部 CLI。
- 默认不会把用户资料自动发送到云端。涉及外发、图像和 PPT 等能力时按实际连接、资料范围和权限处理；标记为仅本地的项目不能混入外部调用。
- 助理给出的是建议、草稿与整理结果，不能代替用户确认工作完成、验收或汇报结论。
- 数据库备份不包含全部外部文件；升级、迁移前还需备份项目文件、Markdown、图片素材等。

## 从其他 Agent 连接

在「设置 → 启动与接入」按需开启本地 MCP 并选择工作日志、随手记、今日工作等查询与新增权限。点击「复制 MCP 配置」，把 `work-notes` 条目加入支持本地 `stdio` 的 Agent。相同 `request_id` 的重复新增请求按幂等规则处理。

仅返回授权范围内的数据；能识别为仅本地处理的项目记录会被过滤。外部 Agent 的模型可能继续在云端处理其获得的资料，连接前请检查权限和使用边界。

## 技术架构与平台支持

| 部分 | 实现 / 状态 |
| --- | --- |
| 本地服务与数据 | Python、SQLite；服务只监听本机回环地址，使用 Host、Origin 和会话校验。 |
| 前端 | 原生 HTML / CSS / JavaScript，离线渲染依赖随源码提供。 |
| Git | 通过本机 Git 支持标准 HTTPS、SSH 仓库及本地工作副本，登录交给 Git 凭据管理器。 |
| Windows 桌面 | C# WinForms + WebView2；Inno Setup 封装。 |
| 模型能力 | 本机规则、Ollama、兼容 API、按需配置的 CLI；实际模型可用性与质量取决于用户环境。 |
| macOS | 有[打包源码](packaging/macos/README.md)，当前未提供经过真机验收的公开安装包。 |
| 鸿蒙 | 仅有工程骨架，不是可下载安装的版本。 |

## 从源码运行

建议使用 **Windows x64、Python 3.14**。Node.js 用于开发语法检查，而非基础应用运行依赖。

在项目根目录打开 PowerShell，安装文档处理依赖：

```powershell
python -m pip install -r requirements.txt
```

使用独立数据、独立项目目录与本机端口，关闭自动调度：

```powershell
$devRoot = Join-Path (Get-Location) '.local/community-dev'
New-Item -ItemType Directory -Force -Path "$devRoot/data", "$devRoot/projects" | Out-Null
$env:PERSONAL_WORKBENCH_DATA_DIR = "$devRoot/data"
$env:PERSONAL_WORKBENCH_PORT = '18766'
$env:PERSONAL_WORKBENCH_DISABLE_SCHEDULER = '1'
python -B -X utf8 server.py
```

访问 <http://127.0.0.1:18766/>。若端口占用，换一个空闲本机端口。结束时按 Ctrl+C。测试项目只接入此次 `.local/community-dev/projects/` 下的副本；首次运行保持模型未配置即可使用基础功能。关闭调度器不阻止主动 AI 调用，开发验证使用模拟服务。

旧 `启动工作台` 入口及 `build_portable.py` 用于本机/私人迁移流程，可能沿用已有数据库或复制接入项目，不用于隔离开发测试。

## 项目目录与文档

```text
根目录 Python 文件    业务、数据、服务与启动入口
static/               页面、交互、样式及离线资源
scripts/              样式生成、隔离测试与资源同步
packaging/            桌面窗口及安装构建源码
assets/brand/         品牌资源
vendor/               第三方依赖及许可证
docs/                 用户指南、开发手册、设计规范
releases/             安装包目录、版本说明与校验信息
```

- [用户指南](docs/使用指南.md) — 安装、使用、AI 授权、升级与备份。
- [安装包目录](releases/README.md) — 当前版本与下载状态。
- [开发手册](docs/开发手册.md) — 模块、隔离启动、构建、迁移及验证。
- [版本管理](VERSIONING.md) / [发布流程](docs/发布管理.md) — 版本追溯及安装包规则。
- [设计演进](docs/DESIGN.md) / [目录说明](docs/目录说明.md) — 视觉与文件组织。
- [Agent 工作约定](AGENTS.md) / [贡献指南](CONTRIBUTING.md) / [安全反馈](SECURITY.md)。

`static/style.css` 为生成文件，修改样式源后运行 `python -B scripts/build_notebook_styles.py`，同时提交生成文件。历史需求方向不等于当前功能承诺；以最新源码和开发手册为准。

## 使用许可与共创

**仅允许非商业用途。** 自有代码、文档与品牌资源采用 [PolyForm Noncommercial 1.0.0](LICENSE)，版权及第三方组件许可详见 [NOTICE.md](NOTICE.md)。欢迎通过 Issue、Fork 和 Pull Request 提出反馈和参与共创，不授予商业使用许可。

公开仓库不纳入真实数据库、密钥、工作项目、备份、历史对话、私有设计或构建运行时。安装二进制作为 GitHub Release 附件分发，不写入普通 Git 历史。已公开历史标签、源码和安装包校验值保留原含义。
