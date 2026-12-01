# 工作笔记的 macOS 打包

在 Mac 上生成 `.dmg`。打开磁盘映像后，把「工作笔记」拖到「应用程序」。按构建用 Python 的架构生成单独的 Apple 芯片（`arm64`）或 Intel（`x86_64`）版本。最低目标为 macOS 13，实际兼容版本以真机验收为准。

## 在 Mac 上构建

1. 解压构建源码 ZIP，或复制本项目源码到 Mac。
2. 安装标准版 Python 3.13，并在解压目录内运行下列命令。构建时会下载 Python 依赖，使用时由安装包提供 Python 运行环境和文档依赖。

   ```sh
   bash packaging/macos/build.sh
   ```

   如果终端找不到 `python3.13`，用 `WORK_NOTES_MACOS_PYTHON=/实际路径/python3.13 bash packaging/macos/build.sh` 指定解释器。Apple 芯片版使用原生 arm64 Python，Intel 版使用 x86_64 Python。

3. 在 `releases/macos/<版本>/<架构>/` 查找 `Work-Notes-<版本>-macOS-<架构>.dmg`、`SHA256.txt` 和构建信息。脚本拒绝覆盖已有版本及架构的输出目录。

默认临时签名适合在 Mac 上内部验证。对外分发前使用 Developer ID 签名和 Apple 公证。打包时可通过 `WORK_NOTES_MACOS_SIGNING_IDENTITY` 指定已安装的 Developer ID Application 身份。公证需由发布方单独完成。

## 使用与安装检查

- 首次启动可以使用默认数据目录 `~/Library/Application Support/Work Notes/Data`，或选取其他位置。应用升级和移除时，数据保留在所选外部目录。关闭窗口保留草稿，点击 Dock 图标重新打开。使用 `⌘Q` 完整退出。
- 已有 Windows 数据先保留原备份。Windows 的云端密钥需要在 Mac 重新填写，旧项目的 `D:\…` 等路径需要单独迁移和重新绑定。Mac 使用系统钥匙串存储新密钥。数据库备份保留凭据引用，跨机器恢复后可能要重新填写。
- 基础功能离线使用。完整迁移时需备份外部项目和笔记目录、数据目录内的 `随手记录` 和历史 `meeting-audio`。
- 构建脚本用独立目录、动态本机端口和关闭调度器的方式检查随包后端、静态资源、写入和访问限制。真机验收需检查首次启动、新建与重开数据、退出保护、笔记目录操作、文件上传下载、废纸篓及钥匙串。每种芯片架构分别验证。
