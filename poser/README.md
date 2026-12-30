# Poser 通用宿主

[Poser Core](core/README.md) 提供 C++17 的输入、投影、抓取、姿态和连接管理。[UE4SS](adapters/ue4ss/README.md) 提供 Lua 宿主框架和独立鼠标适配头。此目录不含游戏插件安装包、特定角色配置或引擎二进制文件。

想在《终末地》里直接使用？下载 [EFPoser 桌面预览版](https://github.com/honxi1/Endfield-Poser/releases/tag/v0.4.27-applepie.dev17)，按[安装说明](https://github.com/honxi1/Endfield-Poser/tree/v0.4.27-applepie.dev17#下载和使用)配合 [Applepie Manager 0.2.3](https://github.com/zonemodAE/ApplepieManager/releases/tag/v0.2.3) 使用。插件自带 AwakenCore 0.3.0-dev.17 的 JavaScript 求解器，游戏专用代码在 [Endfield-Poser 对应标签](https://github.com/honxi1/Endfield-Poser/tree/v0.4.27-applepie.dev17)。

## 从输入到姿态

以鼠标牵手为例，宿主确定点中了哪只手、怎样把鼠标位移换成抓取目标，AwakenCore 计算身体如何跟随。使用下面的链接可以沿同一帧查看两个宿主的实现。

| 步骤 | EFPoser · 独立 Node 进程 | UE4SS · 宿主提供原生桥接 |
| --- | --- | --- |
| 读输入 | [表面命中](https://github.com/honxi1/Endfield-Poser/blob/v0.4.27-applepie.dev17/src/adapter_endfield/interaction_touch.h) → [鼠标按住与提起](https://github.com/honxi1/Endfield-Poser/blob/v0.4.27-applepie.dev17/src/adapter_endfield/interaction_mouse_lift.h) | [鼠标事件](adapters/ue4ss/native/mouse_input.h) |
| 接入引擎 | [连接管理](https://github.com/honxi1/Endfield-Poser/blob/v0.4.27-applepie.dev17/src/adapter_endfield/local_solver.h) → [每角色脚本](https://github.com/honxi1/Endfield-Poser/blob/v0.4.27-applepie.dev17/solver/src/engine-solver.mjs) | [Lua 会话](adapters/ue4ss/common/ac_session.lua) → [需实现的 ac_link](adapters/ue4ss/README.md#入口与接口) |
| 求解和显示 | [角色会话](https://github.com/honxi1/Endfield-Poser/blob/v0.4.27-applepie.dev17/solver/engine/game-session.mjs)组合身体姿态与游戏专用表演 | 已完成抓取判定时可调用 [ac_step_grab](../core/sdk/README.md#宿主已完成抓取判定时)，按[骨骼映射](adapters/ue4ss/common/ac_bones.lua)应用结果 |

新宿主先确认[坐标和时钟](../core/docs/architecture.md#两种入口)，再接入 [Grab v1](../core/docs/grab-v1.md)。同一角色每帧只推进一次身体。EFPoser 的游戏专用会话随版本一起固定，通用接入可直接从 [C 示例](../core/sdk/example.c)或[网页示例](../core/examples/playground/README.md)开始。

## 离线测试

从 AwakenCore 仓库根目录构建两部分的离线测试。

~~~sh
cmake -S poser -B build/poser -DCMAKE_BUILD_TYPE=Release
cmake --build build/poser --config Release
cd build/poser
ctest -C Release --output-on-failure
~~~

默认包含四个核心测试与鼠标事件测试。CMake 能找到 lua5.4 或 lua54 时会追加模拟宿主测试，也可通过 `-DLUA54=<解释器路径>` 指定。集成到其他项目时可设置 `POSER_BUILD_TESTS=OFF`。

见[许可和来源](NOTICE.md)。
