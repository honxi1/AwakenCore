# 引擎架构与接入约定

宿主采集输入并显示角色。引擎只维护角色的身体、注意力、抓取与接触状态。给同一只手不同的位移速度，角色会跟随、补步或失衡。修改这一类反应，先定位决定它的状态与力，再改对应模块。

## 两种入口

| 项目 | 角色接口 | 场景接口 |
| --- | --- | --- |
| JavaScript | `createSolver(options)` | `createScene()` |
| Windows | `AC_Actor` | `AC_Scene` |
| 初始化 | 建立实例，第一帧确定起点 | 先发 `init`，可重复重置 |
| 计时 | 严格递增的绝对秒数 `t`，首帧推进 0 秒 | 本次经过的秒数 `dt`，允许 0 至 0.1 |
| 观察者 | 从当前髋部出发的向量，每帧传入 | 世界坐标，省略沿用，传 null 清除 |
| 拖动 | 有序事件，取与按下点的差值，变换后加到起始关节 | `move` 直接给出世界目标，`lift` 显式传入抓点偏移 |
| 结果 | 绑定点相对位移、局部旋转、表情、接触 | 世界关节位置、注意力、抓取状态、可选子步样本 |
| 生命周期 | JS 调用 `close()`，原生销毁句柄 | JS 释放函数引用，原生销毁句柄 |

长度单位为米。角色自身的左、上、前分别是 +X、+Y、+Z。对齐外部坐标时，角色接口的抓取位移默认翻转 Z。已在求解空间时使用 `reflectZ:false`。场景接口不做这层转换。两个入口各自创建身体，请按角色选择一个状态来源。管道也分两种，Node 的 tick 协议与场景服务的 init/step 协议各有自己的消息格式。

## 一次牵手怎样变成运动

1. 宿主完成命中测试，传入按下、移动和松开。角色接口的 [GrabController](../pose-solver/src/input/grab-controller.mjs) 管理事件序号、抓点所有权、长按与信号中断。场景接口的 [request](../pose-solver/src/scene/request.mjs) 先校验整批命令，再按序应用。格式错误的请求不能留下半次抓取。
2. [Body](../pose-solver/src/actor/body.mjs) 维护这个角色的时间余量、抓点与状态。每个物理步为 1/120 秒。单次最多推进 100 毫秒，恢复前台时丢弃过长的过去时间。
3. 普通牵引由 [balance](../pose-solver/src/actor/balance.mjs) 在 120 Hz 子步计算位移与冲击。手部更新慢于渲染时，按连续变化的目标间隔估算冲击衰减。明显的突变直接判断失衡。[Guidance](../pose-solver/src/behavior/guidance.mjs) 结合手的行进速度和停顿控制并肩跟随，停手时逐步停止主动追赶，手臂受力和已迈出的步子继续结算。[恢复规划](../pose-solver/src/motion/recovery.mjs) 根据鞋底净空安排哪只脚先接地。刚性提拉期间 [rigid-lift](../pose-solver/src/motion/rigid-lift.mjs) 接管支撑与悬空。两种连续移动的目标都是本次输入区间的终点，跨帧保留不足一步的时间。
4. [pose](../pose-solver/src/actor/pose.mjs) 生成骨架姿态。[sample-frame](../pose-solver/src/actor/sample-frame.mjs) 生成显示用的插值姿势。场景的 `capture:true` 另存每个物理步，因此单次可能返回零到多个样本。录制时保存子步，显示时用 `frame`，不要把最后一个样本和显示帧重复计时。
5. 角色接口由 [pose-encoder](../pose-solver/src/output/pose-encoder.mjs) 生成局部 XYZW 四元数。场景接口由 [snapshot](../pose-solver/src/scene/snapshot.mjs) 复制公开字段。调用者改动显示帧或某一份录制样本，不会改动后续轨迹。

## 模块依赖

下表的目录均相对于 [pose-solver/src](../pose-solver/src/)。同行模块也要避免循环引用。

| 模块 | 负责 | 可直接依赖的其他层 |
| --- | --- | --- |
| model | 向量、时钟、骨长、抓点定义 | 无 |
| behavior | 可见性、注意力、伸手邀请、引导意图 | model |
| motion | 步态、单脚支撑、提拉、跌倒、起身 | behavior、model、three |
| actor | 每个角色的状态推进、平衡、姿态与活动边界 | behavior、model、motion |
| input / output | 事件到身体操作、姿态到人形骨架 | input 用 model 与 three，output 用 three |
| performance | 待机、受力反馈、接触记忆、情绪、表情、手指和动作混合建议 | 无 |
| scene | 场景命令、采样、演示输入、可选表演的生命周期 | actor、behavior、model、performance |
| [research](research.md) | 离线录制、复算、评估与人工筛选后的数据导出 | scene、performance、model |
| index.mjs / protocol.mjs | 对外入口、管道数据转换 | 入口组合角色与场景，协议调用入口和 input |

[架构测试](../tests/architecture.test.mjs) 用 Node.js 24 加载公开入口，核对加载到的模块、依赖方向、循环引用和版本。新增源文件要接入实际调用路径。如果进入原生包，还要审查并更新 [打包输入清单](../tools/solver-inputs.txt)。

Research 只从独立的 JS 入口加载。运行时、两个 DLL 和桌宠均无需依赖它。场景特有的输入脚本与指标放在 [examples/research](../examples/research/)，读写文件由 [命令行工具](../tools/research.mjs) 负责。

## 表演与身体的边界

[AwakenPerformance](performance.md) 是同一个引擎包中的可选模块。宿主把身体或游戏动画的原始帧交给 [表演入口](../pose-solver/src/performance/index.mjs)，仅将返回姿势用于显示。模块不会写回碰撞、抓点或下一次物理求解。宿主保存每个角色自己的实例，切换身份时复位。一个宿主可只使用身体、只使用表演，或按身体到表演的顺序串联。

旧场景接口的 `performance:true` 只启用局部脸颊通道，与完整表演入口复用下方控制器。完整表演接管时关闭这个旧开关，让同一接触只推进一次。架构测试核对身体入口只涉及该控制器，表演入口只引入本模块文件。两个原生目标共享引擎版本、构建脚本和验证过的工具链。

[表演控制器](../pose-solver/src/performance/director.mjs) 在身体推进后读取当前支撑状态，对每个场景单独计时。它输出本次显示帧的意图和权重。当前落点位移驱动皮肤，整次最大拉距决定是否启动揉脸，持续时间影响揉脸次数。短期记忆按解剖侧别衰减，抚发会更快平复。失衡、抓取或手臂已有任务时让出动作，打断的段落不续播。

宿主保存命中的三角形及其重心坐标，用当前模型重新计算落点，并在渲染帧上叠加变形和手臂姿态。录制完整表演时，需额外记录场景请求、显示帧间隔和模型局部落点。接入示例见 [SDK](../sdk/README.md#可选的局部表演)。

## 输入、表演和回放

[交互层](interaction.md)把屏幕命中和按压轨迹转换为身体指令与表演输入。先让场景推进一次，再用该帧驱动表演。`chest` 仍是躯干抓点，保留投影、碰撞和软拖。分区命中不会自动开启对应演出。躯干保护与唇部普通命中的兼容策略见[表演协议](performance.md#接触兼容性)。

[回放工具](research.md)通过 [录制器](../pose-solver/src/research/trace.mjs) 记录输入和预期结果。同一组原始数据可由 `node tools/research.mjs demo` 生成的页面逐帧查看。复算时先确认引擎和内容版本。旧快照的表演输出可能不同，请保留原始记录，另存新版预期。两个 DLL 都可以脱离网页宿主和回放工具使用。

## 原生边界

- [cpp-core/include](../cpp-core/include/) 处理镜头、手势状态、投影和 Windows 输入。摄像头驱动与识别模型留在宿主。
- [runtime.cpp](../native/runtime.cpp) 处理角色与手势。[scene.cpp](../native/scene.cpp) 单独处理场景请求。[bridge.mjs](../native/bridge.mjs) 为每个运行环境按需建立求解器或场景。[旧场景入口](../native/scene.mjs) 仅转发，原有导入路径仍可用。
- 按顺序访问同一实例，跨线程由宿主串行调度。原生接口拒绝混用两种存活句柄。宿主负责指针有效性，在下一次调用或销毁前复制返回数据。见 [ABI 1 头文件](../sdk/awaken.h)。
- 使用普通数据对象作为输入。JS 角色接口的可选 `companion` 钩子可直接访问身体，只交给受信任的同步代码。文件、网络、录音、API 调用和渲染留在宿主。

## 回归与来源

从[根目录说明](../README.md)运行完整测试。改动身体时，先把触发问题的起始姿势、部位、位移和耗时记录成输入，检查支撑、落地和恢复是否合理，再比较不同输入频率。参考[身体回归](../pose-solver/test/body-regression.test.mjs)和[场景隔离测试](../tests/scene.test.mjs)。新增行为还需要在宿主上观察实际模型的重定向和动作衔接。

早期引擎基线为 AwakenCore `9214f0c178a35dbbc775d60c8effc9de7e1c4aa3`。表演层来自 AwakenPet 的通用反应逻辑。三维适配器带有[七段局部动作](../pose-solver/src/three-adapter/MOTION_NOTICES.md)。角色模型、设备接入和游戏适配由宿主提供。跨进程测试通过 [publish_hands.py](../examples/publish_hands.py) 构造手部观测。第三方说明与历史许可记录保留在仓库中，SDK 只打包构建清单选定的文件。对外发布前仍需单独决定授权范围并复核来源。
