# AwakenCore Engine

本页命令从 `core/` 目录执行。[仓库首页](../README.md)提供快速上手步骤。可以先[在线试玩](https://awakencore.mod.zone/)，再对照[网页示例](examples/playground/README.md)和[合成回放工具](docs/research.md)查看角色的反应。

一个可独立运行的人形角色交互引擎。宿主告诉它观察者在哪、手抓住了哪里、目标怎样移动。引擎根据受力、视线、身体姿势和脚下支撑，连续计算角色的反应，返回骨架、表情和接触状态。

当前开发预览版 `0.3.0-dev.17`，场景协议 v1，ABI 1。引擎运行不依赖桌宠、游戏插件或语音服务。网页版在首次构建时单独下载演示模型。

## 版本与兼容性

- **dev.17**　场景可以同时接收掌心位置和表面接触，回报承重、摩擦与滑移。[支撑观察器](docs/support-feedback.md)和[录制回放](docs/research.md)可以用同一段输入比较保持、放低与撤手。未提交掌心数据的宿主仍可沿用原有抓取事件。仓库也提供 [Poser Core 与 UE4SS 通用宿主](../poser/README.md)。
- **dev.16**　改善轻抚与拖动的切换、双手牵引交接和 WebXR 追踪恢复。屏幕触头时角色继续看向观察者，松开脸颊后按身体朝向计算头部摆动。与旧场景库混用时，请查看[头部轻触参数](pose-solver/README.md)。
- **dev.15**　新增 [`ac_step_grab`](sdk/README.md#宿主已完成抓取判定时)，允许已完成命中和拖动判定的宿主直接提交抓取事件。更早的开发历史见 [引擎来源](NOTICE.md)。

## 选用引擎模块

身体求解和表演在同一个仓库内开发，使用同一版本与构建入口。身体层负责支撑、受力、位移和关节求解。[AwakenPerformance](docs/performance.md) 负责接触反射、情绪和显示姿态。游戏有自己的运动控制器时，可只调用表演模块。

| 用途 | JavaScript | Windows x64 |
| --- | --- | --- |
| 身体和场景 | `@awaken-core/pose-solver/scene` | `AwakenCore.dll` |
| 表演 | `@awaken-core/pose-solver/performance` | `AwakenPerformance.dll` |
| [指针、邀请、避让与交互回放](docs/interaction.md) | `@awaken-core/pose-solver/interaction` | 由宿主或 JS 适配层生成场景和表演输入 |
| 模型表面拾取、表情和动作混合 | `@awaken-core/pose-solver/three-adapter` | 可选 Three.js 适配层 |
| 离线实验与回放 | [`@awaken-core/pose-solver/research`](docs/research.md) | 仅开发时按需加载 |

运行 `node examples/performance/standalone.mjs` 可用静态站姿测一次轻触反应，无需安装身体求解器的依赖。

## 先跑一次牵手

在 `core/` 目录使用 Node.js 24 和 npm，以下命令适用于 Windows PowerShell。

```powershell
npm.cmd --prefix pose-solver ci --ignore-scripts
node examples/compare-pull.mjs
```

[示例](examples/compare-pull.mjs)分别用 2 秒和 0.7 秒把同一个手腕向前牵 1.5 米。它只提交抓取和位置，跟随模式由引擎决定。观察松手前一帧的结果。

| 耗时 | 引导状态 | 迈步数 | 髋部 Z（米） | 张力 |
| --- | --- | --- | --- | --- |
| 2.0 秒 | together，跟着走 | 4 | 1.50 | 0.00 |
| 0.7 秒 | pulled，被拉走 | 1 | 0.46 | 1.00 |

这些数值来自默认骨架、60 Hz 输入和示例中的路径。换骨架、改变初始姿势或中途松手，都可能改变结果。

想比较牵手中途突然换方向的结果，运行 `node tools/research.mjs demo`。打开命令输出的 `review.html`，可以同步慢放三段骨架、对比腕部偏差，挑选有用的片段。[录制与筛选说明](docs/research.md)介绍了怎样构造新场景和导出数据。

## 选择接入方式

| 宿主需要什么 | 入口 | 文档 |
| --- | --- | --- |
| 驱动已绑定的人形模型，读取 21 个局部四元数 | `createSolver` 或 `AC_Actor` | [姿态和抓取事件](pose-solver/README.md) |
| 在自己的场景里操作世界坐标，录制逐关节轨迹 | `createScene` 或 `AC_Scene` | [场景与 Windows SDK](sdk/README.md) |
| 隔离进程，逐行交换 JSON | Node 的 `bin/local-solver.mjs` 处理 tick，Windows 的 `AwakenCoreHost.exe` 处理场景命令 | [两种时钟与坐标系](docs/architecture.md#两种入口) |

每个角色选择一个身体状态来源，视需要接入表演模块。宿主负责摄像头识别、模型重定向、渲染和交互界面。开发前请读[模块分工、回归测试和来源](docs/architecture.md)。

## 验证与构建

安装上面的 npm 依赖后，可在没有游戏、相机和网络服务的环境运行 JavaScript 回归。

```powershell
node --test 'pose-solver/test/*.test.mjs' 'tests/*.test.mjs' 'examples/playground/test-*.mjs'
```

构建 Windows x64 SDK 使用 Python 3.12 或 3.13、Node.js 24、Visual Studio 的 MSVC x64 工具和 Windows SDK。原生构建单独核验依赖，不依赖开发机上已安装的 npm 包。

```powershell
python -B tools/build.py
powershell.exe -NoProfile -ExecutionPolicy Bypass -File cpp-core/tests/run_tests.ps1
```

首次构建会下载并校验固定版本的依赖。已有 `build/downloads/qjs.tgz`、`esbuild.tgz`、`three.tgz` 时，可改用 `python -B tools/build.py --offline`。默认构建两个模块，分别输出 SDK 压缩包与 SHA-256 到 `dist/`。可加 `--module core` 或 `--module performance` 只构建选定目标，后者只需前两份缓存。

## 使用范围

**AwakenCore Engine · Copyright (c) 2026 honxi1**。自有引擎实现、内部头文件、工具、测试及其余自有文档与示例采用 [AGPL-3.0-only](licenses/Endfield-Poser-AGPL-3.0.txt)。指定 SDK 接口、协议文档和示例保留 [MIT](licenses/AwakenCore-SDK-MIT.txt)。详见[逐项范围](LICENSE)及[来源与第三方署名](NOTICE.md)。

求解器的 [npm 包](pose-solver/NOTICE.md)附带适用的许可、历史来源和动作署名，测试留在仓库内运行。包继续禁用 npm 发布。两个 SDK 各有 `LICENSE`、`THIRD_PARTY_NOTICES.md`、`SOURCE.md` 和 `licenses/`。对外分发前请确认接收者可以取得与该构建匹配的完整对应源码，包括所需的依赖源码和构建脚本。
