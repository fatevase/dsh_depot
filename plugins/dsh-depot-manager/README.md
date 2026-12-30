# DSH 离线插件管理器

在 DSH 内查看后来安装的第三方插件，并载入和导出离线包。页面沿用官方插件页样式；点击“载入插件”后拖入已构建的 `.tgz` 或成品目录，检查新装、替换或重装的版本后点击“确认离线安装”。点击插件进入详情，可导出程序与运行依赖，配置和业务数据留在原机。卸载默认保留数据。

首次安装可在 DSH 的 Plugins 中选择「添加插件 → 安装第三方插件」，粘贴对应平台的管理器 .tgz 直链或本机绝对路径。安装完成后点击「立即启用」，再进入左侧「离线插件」。此方式可能联网解析依赖。若要求强制离线，请使用完整包或轻量包，在桌面版完全退出后运行独立安装助手。请保留同版本助手，用于处理异常中断。

`plugin/` 是装入 DSH 的插件，`core/`、`adapters/`、`worker/` 管理检查与操作，`bootstrap/` 提供终端安装入口。build.mjs 生成已编译的标准插件，build-bootstrap.mjs 将插件与入口放进完整包或轻量包。构建验证与发布编排位于 `distribution/manager/`。

在仓库根目录运行 `npm run manager:test`；`npm run manager:build` 默认构建当前平台轻量包，输出 `.runtime/manager-local/`。平台选项、依赖准备和完整包要求见[维护说明](../../MAINTAINING.md)。

管理器 0.1.22 允许从 0.2.2-rc.5 起的 0.x 正式版及预发布版进入兼容检查，包括 CLI/Web 和官方 DeepSeek Harness Desktop（macOS/Windows）。仍保留已适配的早期版本与 macOS DSH Desktop 0.12.0。安装前会检查宿主结构和插件管理模块。应用内载入还要求宿主提供安装、写锁和启用接口。未逐版验证的环境以实际检查结果为准，1.0.0 及其预发布版需重新适配。Desktop 使用应用自带 DSH、Electron 和 pnpm，实际平台验证结果见随包报告。网站提供三平台完整包和轻量测试包，并显示尚未完成的验收及已知失败。测试版可下载，不代表已通过完整原生验收。

[下载管理器与查看逐步说明](https://fatevase.github.io/dsh_depot/manager.html)

## 找不到安装位置时

安装器检查 PATH 中的 CLI、常见安装位置和当前 DSH 进程；进程只帮助定位，仍需验证包身份与配置归属。自定义目录可在菜单手动输入。

每个安装包附带可编辑的 `settings.json`：`dshHome` 是包含 profiles 的配置主目录，`dshRoot` 是 DSH 包目录，`hostNode` 是目标 DSH 的运行时，`desktopApp` 是桌面应用、安装目录、EXE 或 `dsh.cmd` 的位置，`searchPaths` 是其他待查路径。留空自动查找，非空字段优先于环境变量。Windows 路径可用正斜杠，如 `D:/Apps/DSH`。不要把 shell 命令粘贴进路径字段。

Windows 用 `install.cmd diagnose`，macOS/Linux 用 `sh install.sh diagnose` 查看只读诊断。完整包的 Node 用于运行安装器，不会自动冒充目标宿主的 Node。找到唯一的受支持 Desktop 后自动使用它并显示五项操作。选择第 1 项直接安装随包管理器，不再要求 yes。官方 Desktop 自带的命令要求先完全退出应用，运行中提交会保存任务，退出后选择第 3 项继续；CLI/Web 与旧版 Desktop 可运行中安装。安装完成后重新打开或重启。第 3 项仍可继续旧的待处理任务。多个独立环境才要求选择目标。未支持的核心版本会显示明确原因。

安装和替换时，管理器先用 DSH 在临时配置中离线安装成品，只合并目标插件和对应的锁文件记录。安装检查失败会自动恢复。若遇到外部改动，先完全退出 DSH，选择“恢复任务”并输入任务编号，管理器不会强行覆盖冲突文件。 支持 DSH 默认 hoisted 布局和 pnpm 9.0 格式的锁文件。依赖须随成品打包，不支持额外的 bin 命令或覆盖链接目录。卸载仍由 DSH 处理。

安装助手复用目标 DSH 的包管理入口。Desktop 使用应用自带的 pnpm、启动包装和锁恢复入口；CLI 使用其原有解析方式。安装包不再附带另一套 pnpm，也不按 profile 记录另选版本或强制指定 store。缺少 Desktop 安装入口时会说明具体问题，请先修复或更新 DSH。完整包内的 Node 仅用于启动安装助手，安装操作使用目标 DSH 的运行时。

官方 Windows Desktop 的入口为 `resources/runtime/cli/bin/dsh.cmd`，内部调用 `DeepSeek Harness.exe` 和 `app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js`。安装助手等价调用这个专用入口，不要求 PATH 已注册 dsh。默认配置主目录为 `~/.dsh`，插件配置在 `profiles/desktop`；自定义时填写 `dshHome`，不要填写 Electron 的 AppData 设置目录。先启动 Desktop 完成初始化。自动发现还会读取 Windows 卸载注册表的 InstallLocation，失败时可手动指定路径。

Windows 0.1.11 修复了找到 Desktop 后出现“无交互终端”的问题。输入继续留在启动脚本所在的终端，切换到应用自带 DSH 后会正常显示五项菜单。请重新下载并完整解压新版，不要继续运行 0.1.10 的旧目录。

0.1.12 调整应用内管理页面：第三方插件列表、离线载入弹窗、插件详情和导出下载。应用内安装使用当前 DSH 的包管理服务与共享写锁；外部脚本继续复用目标 DSH 的 CLI。
