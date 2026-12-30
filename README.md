<p align="center">
  <img src="core/examples/playground/logo.svg" width="68" height="68" alt="">
</p>

<h1 align="center">AwakenCore</h1>

<p align="center">
  <strong>人形角色交互引擎</strong><br>
  从一次触碰、牵引或支撑，实时算出角色的步伐、重心和表情。
</p>

<p align="center">
  <a href="https://awakencore.mod.zone/"><strong>在线试玩</strong></a> ·
  <a href="https://awakencore.mod.zone/?input=auto&amp;xr=try&amp;aa=1">WebXR 试播</a> ·
  <a href="#下载与运行">选下载包</a> ·
  <a href="#游戏适配">游戏适配</a> ·
  <a href="#架构">看架构</a> ·
  <a href="#接入自己的项目">接入项目</a>
</p>

<p align="center"><code>0.3.0-dev.17</code>　开发预览　·　场景协议 v1　·　ABI 1</p>

[![同一路径牵引左手腕，左侧慢牵，右侧快拉。点击打开网页试玩](docs/media/compare-pull.gif)](https://awakencore.mod.zone/)

**同样牵引 1.5 米，改变速度会发生什么？** 用 2 秒慢慢牵，角色跟着走了 **4 步**。缩短到 0.7 秒，角色只来得及迈出 **1 步**。两次都只指定手腕的路径，角色自己调整步伐。[复现实验](#在本机复现) · [演示素材来源](core/examples/playground/NOTICE.txt)

## 下载与运行

**想看带模型的角色，直接[打开网页版](https://awakencore.mod.zone/)。想在 Windows 离线试手感，选 AwakenCore SDK 里的骨架预览器。**

以下是 [dev.17 预发布版的附件](https://github.com/honxi1/AwakenCore/releases/tag/v0.3.0-dev.17)。要在《终末地》中使用，请直接看[游戏适配](#游戏适配)。线上试玩独立更新，要核对本版行为请用同一提交的源码或构建包。

| 你想做什么 | 选择 | 到手后怎么用 |
| --- | --- | --- |
| 在 Windows x64 上试拖动、锁定和提起 | `AwakenCore-0.3.0-dev.17-win-x64-sdk.zip` | **可直接运行**。完整解压，双击 `bin\AwakenCorePreview.exe`，保留同目录的 DLL。无需安装 Node.js 或 Python |
| 在自己的程序里驱动全身 | 同一个 AwakenCore 包 | 加载 `AwakenCore.dll`，或启动 `bin\AwakenCoreHost.exe` 逐行收发 JSON。Host 是无窗口进程 |
| 已有动画，只想加触碰反应和表情 | `AwakenPerformance-0.3.0-dev.17-win-x64-sdk.zip` | **需要接入程序**。含 DLL、C 示例、C# 绑定和一帧测试输入，没有独立预览器 |
| 本地运行网页版或修改宿主 | 仓库源码或 Source code 压缩包 | 按[本机运行步骤](#在本机复现)启动网页，或编译 [Poser](poser/README.md)。源码包不含预编译 DLL |

下载 SDK 时可用 `Get-FileHash -Algorithm SHA256 文件名.zip` 与同名 `.sha256` 比较。包内 `SHA256SUMS` 记录各文件校验值，`SOURCE.md` 说明如何取得对应源码。

### 第一次试玩

- **网页和 Windows 预览器**　对准手腕圆点，直接拖动可以牵引。原地按住约 0.6 秒，等「已锁定」后向上拖动可以提起。按 `Esc` 取消，`R` 复位。
- **网页版**　锁定后再停留约 0.75 秒可固定，双击固定点解开。拖空白处转动视角，牵引时用滚轮调整深度。可以沿相同路径比较步态 A、B、C，默认 A。
- **WebXR 实验功能**　用手柄驱动虚拟双手，碰到手腕后按住扳机或握键，另一只手仍可轻触。支持关节追踪的设备也可试[裸手捏合](https://awakencore.mod.zone/?input=hands&xr=try&aa=1)。PICO 4 的实际表现取决于设备和浏览器，退出后可在「操作说明」查看「上次 VR」。[完整操作与排查](core/examples/playground/README.md)

## 游戏适配

| 目标 | 从哪里开始 | 还需要什么 |
| --- | --- | --- |
| 在《明日方舟：终末地》里使用 | [EFPoser 0.4.27 桌面预览版](https://github.com/honxi1/Endfield-Poser/releases/tag/v0.4.27-applepie.dev17) · [安装说明](https://github.com/honxi1/Endfield-Poser/tree/v0.4.27-applepie.dev17#下载和使用) | Windows x64 和 [Applepie Manager 0.2.3](https://github.com/zonemodAE/ApplepieManager/releases/tag/v0.2.3)。插件已带 dev.17 求解器，选 **Engine** 即可，无需另装 SDK。已做离线验证，游戏内待实测 |
| 给 Unreal Engine 游戏写适配 | [UE4SS 通用框架](poser/adapters/ue4ss/README.md) · [UE4SS 上游](https://github.com/UE4SS-RE/RE-UE4SS) | 提供目标游戏的角色配置、骨名映射和 `ac_link` 桥接。当前提供框架和离线测试 |
| 给其他引擎写适配 | [Poser Core](poser/core/README.md) · [宿主接入示例](poser/README.md#从输入到姿态) | 宿主读取相机和骨骼，用通用库处理输入与抓取，再把引擎结果写回角色 |

## 架构

**一套引擎，两个可独立加载的 Windows SDK。** Performance 在这里指角色表演。比如牵手时，AwakenCore 负责角色往哪里迈步、身体能承受多大牵引。轻碰腰侧时，AwakenPerformance 可以让角色收肘、改变眉眼，再逐渐回到原有动作。

```mermaid
flowchart TD
    H["宿主 · 网页 / WebXR / Poser / 自有应用"] --> I["输入与命中 · 触点、手掌、抓取事件"]
    I --> C["AwakenCore · 全身求解、步伐、支撑"]
    I -->|触碰事件| P["AwakenPerformance · 局部动作、手指、表情"]
    C -->|场景姿态| P
    A["已有动画控制器"] -->|可替代身体输入| P
    C -->|直接使用身体结果| R["宿主 · 骨骼映射、混合、渲染"]
    P -->|显示姿态| R
    C -.-> O["可选 · 支撑观察、录制与回放"]
```

每个角色每帧只推进一次身体。已有控制器可直接给表演模块送姿态。组合使用时，关闭场景的局部 `performance` 通道，将本帧 `reply.frame` 和交互输入交给完整表演模块一次。下一帧继续传入新的身体姿态，避免重复叠加。

| 能力 | 输入与结果 | 说明 |
| --- | --- | --- |
| 指针和近手交互 | 13 个交互点、19 个轻抚分区，区分轻抚、牵引、提起、固定和取消 | [交互接口](core/docs/interaction.md) · [Grab v1](core/docs/grab-v1.md) |
| 身体与平衡 | 单手牵引、双手交接、转向补步、失衡和起身。空手接触可参与推移、承重和摩擦计算 | [引擎架构](core/docs/architecture.md) · [场景接口](core/sdk/README.md#场景接口-v1) |
| 表演与模型 | 输入当前骨架和触点，输出局部姿态、视线、表情权重和手指动作。宿主映射到具体模型 | [表演协议](core/docs/performance.md) · [骨架重定向](core/pose-solver/README.md#骨架重定向) |
| 观察与复验 | 区分平稳放低、空中失去支撑和接近地面后撤手。可录制掌心与表面接触，逐帧回放 | [支撑回传](core/docs/support-feedback.md) · [实验工具](core/docs/research.md) |

## 接入自己的项目

| 已有环境 | 从这里开始 |
| --- | --- |
| 网页或 Node.js | 从本仓 [pose-solver](core/pose-solver/README.md) 导入模块。`createScene()` 接收 `init` 和逐帧 `step`，读取 `frame.pose` 与 `frame.grip`。参考[网页实现](core/examples/playground/)和[牵引示例](core/examples/compare-pull.mjs)。该包未发布到 npm |
| C / C++，已有游戏骨架 | 按 [Windows SDK](core/sdk/README.md) 接入 `awaken.h`。`AC_Actor` 返回根位移和 21 个局部旋转。宿主已判定抓取时用 [`ac_step_grab`](core/sdk/README.md#宿主已完成抓取判定时) 提交开始、移动、放手或取消 |
| 世界坐标或独立进程 | 用 `AC_Scene` 或 `AwakenCoreHost.exe`，传入米制世界坐标与本帧秒数 `dt`。Node 的 `local-solver.mjs` 使用角色 `tick` 协议。[两种入口与时钟](core/docs/architecture.md#两种入口) |
| 已有动画的 C# / Unity 项目 | Windows x64 下使用 [AwakenPerformance](core/sdk/performance/README.md) 的 DLL 与 `bindings/AwakenPerformance.cs`，每个角色保留一个实例。Unity 播放器与 IL2CPP 仍需在目标项目验证 |
| 自建游戏宿主 | 从[宿主接入示例](poser/README.md#从输入到姿态)对照 EFPoser 的本机进程和 UE4SS 的原生桥接，选择[角色接口或场景接口](core/docs/architecture.md#两种入口) |

这里提供通用宿主源码与离线测试。仓库不含特定游戏的安装包、游戏角色、衣物资源或专用校准数据。网页演示模型在构建时另行下载。支撑回传示例使用模拟播放回执，可离线运行，无需对话或语音服务。

## 在本机复现

以下命令从仓库根目录运行，各组可以独立使用。

### 网页试玩

使用 Python 3.9+ 和支持 WebGL 2、导入映射的浏览器。首次构建下载并校验渲染库、Vita 和双手模型。打开终端打印的本机地址，按 `Ctrl+C` 停止服务。缓存齐全后可以加 `--offline`。

```sh
python core/examples/playground/build.py --preview
```

### 只看表演

安装 Node.js 24 即可。这个[独立示例](core/examples/performance/standalone.mjs)从静态站姿开始，打印腰侧轻触后的手肘位置和眉部权重。

```sh
node core/examples/performance/standalone.mjs
```

### 对比慢牵和快拉

使用 Node.js 24 和 npm。第二行复现首页动图的输入，第三行对比四种支撑情况。

```sh
npm ci --prefix core/pose-solver --ignore-scripts
node core/examples/compare-pull.mjs
node core/examples/research/support-feedback.mjs
```

| 默认骨架 · 60 Hz · 松手前一帧 | 反应 | 步数 | 髋部 Z | 张力 |
| --- | --- | ---: | ---: | ---: |
| 2.0 秒慢牵 | 跟着走 `together` | 4 | 1.50 米 | 0.00 |
| 0.7 秒快拉 | 被拉走 `pulled` | 1 | 0.46 米 | 1.00 |

安装依赖后，运行 `node core/tools/research.mjs demo`，打开输出的 `review.html` 可同步慢放三段转向轨迹。回放可检查相同输入下的差异，手感仍需在实际设备上体验。

[运行回归与构建两个 SDK](core/README.md#验证与构建) · [编译 Poser 并测试 UE4SS](poser/README.md) · [录制自己的轨迹](core/docs/research.md)

## 许可与署名

Copyright © 2026 honxi1。自有引擎实现、运行库、通用宿主、网页试玩和工具采用 [AGPL-3.0-only](LICENSE)。[许可清单](core/LICENSE)逐项列出可单独按 [MIT](core/licenses/AwakenCore-SDK-MIT.txt) 使用的 SDK 接口、协议文档和示例。两个 DLL 仍按 AGPL-3.0-only 提供。

历史代码和第三方材料各自保留原许可。详见[引擎来源](core/NOTICE.md)、[求解器](core/pose-solver/NOTICE.md)、[七段动作素材](core/pose-solver/src/three-adapter/MOTION_NOTICES.md)、[试玩资源](core/examples/playground/NOTICE.txt)和 [Poser 来源](poser/NOTICE.md)。

### 推荐署名格式

欢迎在「关于」页面、致谢或项目文档中使用以下格式。文案和位置可自行选择，分发时仍需按适用许可保留版权声明、许可文本和第三方署名。

```text
Powered by AwakenCore
Copyright © 2026 honxi1
https://github.com/honxi1/AwakenCore
```
