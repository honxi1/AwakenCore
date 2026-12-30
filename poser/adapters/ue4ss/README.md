# UE4SS 人形适配框架

这里提供面向 [UE4SS](https://github.com/UE4SS-RE/RE-UE4SS) 的通用模块与离线测试。接入一个具体游戏时，宿主需要提供自己的角色配置、桥接和骨名映射。当前支持人形逻辑骨架，不承诺任意游戏即装即用。

[比较宿主接入方式](../../README.md#从输入到姿态) · [获取 AwakenCore dev.17 SDK](https://github.com/honxi1/AwakenCore/releases/tag/v0.3.0-dev.17) · [C 接口示例](../../../core/sdk/example.c)

## 入口与接口

把 common 加入宿主的 Lua 模块路径。调用 `require("ac_session").start(dir)` 前准备下列模块。dir 指向脚本目录，运行时桥接文件位于相邻的 Runtime 下。

| 模块 | 宿主提供的内容 |
| --- | --- |
| UEHelpers | UE4SS 游戏实例与游戏线程接口 |
| ac_profile | name、bridge、range、releaseRange、classes、aiLibrary、gearClass、faceRoot，及 health、outfit、defaultTarget、npcClass、isEnemy、label、gear、faceTag、appearance、pauseAI、resumeAI。可选 isGearOwner。距离使用米 |
| ac_bones | 默认提供 25 个逻辑节点。可在加载会话前覆盖 name 函数映射实际骨名。顺序为父节点在前。两段额外脊柱、第二颈椎及双脚趾可缺省 |
| ac_link | open、close、preview、frame。由宿主实现传输和 SDK 调用，保持一帧一次求解 |

[ac_rig.lua](common/ac_rig.lua) 把相机及骨骼换算到相对坐标。frame 输入含视场角、相机位置、三个轴和 13 个交互点，共 52 个数，另传标志位。返回的 Lua 表按 1 起始索引，7–9 为根位移，10–93 为 21 个局部四元数 XYZW，94–96 为鼠标按下、最近抓点和窗口内标志。具体读写见 [ac_session.lua](common/ac_session.lua)。C++ 侧可使用 [mouse_input.h](native/mouse_input.h) 产出抓取事件，部位顺序须与 ac_bones.points 对齐。宿主已解析抓取时使用 [ac_step_grab](../../../core/sdk/README.md)。

## 离线复验

在 tests 目录执行 `lua5.4 host.lua`。脚本构造合成骨架，检查会话加载、失效对象、可选骨、姿态读写与必需骨缺失。C++ 测试见[构建入口](../../README.md)。测试不连接游戏，未覆盖具体游戏的物理、布料、动画及在线环境。
