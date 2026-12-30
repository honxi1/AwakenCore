# AwakenCore

[Poser 通用宿主](poser/README.md) · [UE4SS 适配框架](poser/adapters/ue4ss/README.md) · [宿主许可与来源](poser/NOTICE.md)

**[在线试玩](https://awakencore.mod.zone/)** · [WebXR 双手试播](https://awakencore.mod.zone/?input=auto&xr=try&aa=1) · [引擎文档](core/README.md) · [Windows SDK](core/sdk/README.md)

[![慢牵和快拉的并排对比，点击进入 AwakenCore 网页试玩](docs/media/compare-pull.gif)](https://awakencore.mod.zone/)

AwakenCore 是一个人形角色交互引擎。宿主告诉引擎抓住了哪里、手怎样移动。引擎逐帧计算角色的步伐、平衡和表情。

同样把牵引目标往前移动 1.5 米，慢牵 2 秒时角色走了 **4 步**，快拉 0.7 秒时只迈出 **1 步**。步数统计到松手前一帧。[复现实验](#运行第一个示例) · [演示素材与署名](core/examples/playground/NOTICE.txt)

当前开发预览版为 `0.3.0-dev.15`，使用场景协议 v1 和 ABI 1。默认步态为 A。

## 试试牵手

打开[网页版](https://awakencore.mod.zone/)即可体验，无需安装游戏或 SDK。

- **牵引与提起**　拖动手腕光圈，试着加速、急停或换方向。按住不动约 0.6 秒，等到「已锁定」再向上拖动。
- **观察步态**　用相同路径分别试试 A、B、C，观察脚步和上身怎样配合。拖动空白处可转动视角，按 `R` 复位。
- **双手互动**　在支持 WebXR 的头显中进入 VR，左右手可以分别牵住角色的两只手。启用手部追踪后，可用拇指和食指捏合。也可以让实体手柄驱动画面中的双手。

[仅裸手试播](https://awakencore.mod.zone/?input=hands&xr=try&aa=1)首次进入约 8 秒后自动返回。裸手追踪取决于头显和浏览器。PICO 4 适配仍在实测中，遇到问题可在退出后查看「操作说明」里的「上次 VR」。[更多操作与排查方法](core/examples/playground/README.md)

## 在本机运行

以下命令都从仓库根目录执行。网页和命令行示例可以分别运行。

### 网页试玩

使用 Python 3.9 或更高版本，配合支持 WebGL 2 和导入映射的浏览器。

```sh
python core/examples/playground/build.py --preview
```

首次构建会下载并校验渲染库、角色和双手模型。打开终端打印的本机地址即可试玩。缓存齐全后可加 `--offline` 离线构建。按 `Ctrl+C` 停止预览。

### 运行第一个示例

使用 Node.js 24。先运行[独立表演示例](core/examples/performance/standalone.mjs)，无需安装依赖。终端会打印轻触后手肘的位置变化和眉部表情权重。

```sh
node core/examples/performance/standalone.mjs
```

再安装锁定的依赖，运行[牵手对照实验](core/examples/compare-pull.mjs)。

```sh
npm ci --prefix core/pose-solver --ignore-scripts
node core/examples/compare-pull.mjs
```

示例以 60 Hz 将左手腕向前移动 1.5 米。下面是默认骨架在松手前一帧的结果。

| 牵引耗时 | 角色反应 | 迈步数 | 髋部 Z 坐标 |
| --- | --- | ---: | ---: |
| 2.0 秒 | 跟着走（`together`） | 4 | 1.50 米 |
| 0.7 秒 | 被拉走（`pulled`） | 1 | 0.46 米 |

## 接入自己的项目

宿主负责输入、视角、模型绑定和渲染。引擎返回骨架、表情权重与接触状态。已有角色控制器的项目可以单独接入表演模块。

| 想做什么 | 入口 |
| --- | --- |
| 了解网页场景和模型绑定 | [试玩源码](core/examples/playground/) · [骨架重定向](core/pose-solver/README.md#骨架重定向) |
| 接入身体求解，提交抓取和放手事件 | [SDK](core/sdk/README.md) · [Grab v1](core/docs/grab-v1.md) |
| 使用自己的游戏动画，只叠加表演 | [表演协议](core/docs/performance.md) · [C 与 C#](core/sdk/performance/README.md) |
| 判断命中、拖动、固定和轻抚 | [交互接口](core/docs/interaction.md) |
| 比较同一输入的逐帧结果 | [合成轨迹与回放](core/docs/research.md) |
| 构建 Windows x64 SDK | [构建与测试](core/README.md#验证与构建) |

当前支持 13 个交互点和 19 个轻抚分区。躯干保留普通接触与保护动作，唇部保留几何命中。旧版输入可读取，表演结果可能不同。对照测试请使用同一提交构建的 SDK，并校验随包的 SHA-256。

## 回放与测试

安装上述 npm 依赖后，进入 `core/` 目录生成三段转向回放。打开终端输出的 `review.html` 即可同步慢放。最后一条命令运行引擎、网页交互与 WebXR 测试。

```sh
cd core
node tools/research.mjs demo
node --test "pose-solver/test/*.test.mjs" "tests/*.test.mjs" "examples/playground/test-*.mjs"
```

## 开发方向

- **抓取手感**　用相同输入回放检查单手牵引、双手交接、松手与恢复，减少动作切换时的跳变。
- **WebXR 与触屏**　在不同头显和移动浏览器上验证手部追踪、遮挡恢复与触控操作。
- **宿主适配**　补充不同骨架的接入示例，让宿主能通过公开接口使用抓取和表演功能。

反馈问题时，请附上设备和浏览器、所选步态、复现步骤以及预期和实际表现。VR 问题可附「上次 VR」报告。

## 许可与署名

Copyright (c) 2026 honxi1。自有引擎实现、运行库、网页试玩代码、工具、测试和本文档采用 [AGPL-3.0-only](LICENSE)。[许可清单](core/LICENSE)列出的 SDK 接口、协议文档和示例可单独按 [MIT](core/licenses/AwakenCore-SDK-MIT.txt) 使用。

历史代码、第三方依赖、动作数据和模型各自保留原许可。参见[引擎署名](core/NOTICE.md)、[求解器声明](core/pose-solver/NOTICE.md)和[试玩资源说明](core/examples/playground/NOTICE.txt)。

### 推荐署名格式

如果你的项目使用了 AwakenCore，欢迎在「关于」页面、致谢或项目文档中使用以下格式。

```text
Powered by AwakenCore
Copyright © 2026 honxi1
https://github.com/honxi1/AwakenCore
```

这段署名文案和展示位置可自行选择。分发时仍须按适用许可保留版权声明、许可文本和第三方署名。
