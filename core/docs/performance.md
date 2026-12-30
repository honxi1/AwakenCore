# AwakenCore · AwakenPerformance

AwakenPerformance 是 AwakenCore 的可选表演模块，随引擎一起维护和发版。输入当前骨架和交互数据，输出这一帧的显示姿态、表情、手指与局部动作建议。可以接在引擎的身体求解之后，也可以直接读取游戏已有的动画姿态。通过 JavaScript 子路径或 [Windows x64 DLL](../sdk/performance/README.md) 单独调用时，无需加载身体求解器、桌宠、Vita、Three.js 或网络服务。

使用包名导入时，入口为 `@awaken-core/pose-solver/performance`。在引擎目录运行下面的示例时使用相对路径。原生 SDK 使用相同的协议，内含示例输入和 C、C# 接入文件。

## 先让一个角色动起来

| 使用环境 | 第一次运行 |
| --- | --- |
| Windows C 或 C++ | 解压 SDK，按 [原生接口说明](../sdk/performance/README.md) 编译 `example.c` 并传入 `examples/waist.json` |
| Windows x64 C# 或 Unity 项目 | 使用 SDK 的 `bindings/AwakenPerformance.cs` 和 `bin/AwakenPerformance.dll`。按角色保存一个实例 |
| JavaScript | 在源码目录用 Node.js 24 运行 `node examples/performance/standalone.mjs`，无需安装依赖。浏览器可直接导入 `pose-solver/src/performance/index.mjs` |

三个入口使用同一份第 1 版 JSON 数据约定。下面的 JS 示例读取[静态站姿](../examples/performance/frame.mjs)，第一帧碰腰，随后观察手肘收拢与表情变化。原生 SDK 只需要传同样的请求对象。

~~~js
import {createPerformance} from './pose-solver/src/performance/index.mjs';
import {standingFrame} from './examples/performance/frame.mjs';

const perform = createPerformance();
for (let i = 0; i < 90; ++i) {
  const frame = standingFrame(i / 60);
  const interaction = i === 0 ? {tap: {part: 'hips', zone: 'waist', since: 0}} : {};
  const shown = perform({v: 1, op: 'step', dt: 1 / 60, frame, interaction});
  if (shown.error) throw new Error(shown.error);
  if (shown.cue || i === 15) console.log(shown.cue, shown.pose.leftElbow, shown.weights);
}
~~~

## 接入动画循环

1. 先让游戏动画或身体求解器算完本帧姿势。读取当帧世界关节位置，转换至下表的约定。若使用 AwakenCore 的场景接口，可以直接用它的 `reply.frame`，从 `reply` 另取注意力和转身信号。把脸颊接触交给本库时，关闭 Core 的可选表演通道，避免同一接触被求值两次。
2. 传一次 `step`。在同一个角色上保持同一实例，同一帧以内复用返回值。切角色、回放跳转或重新开始时先传 `{"v":1,"op":"reset"}`。单个角色一次处理一处主要接触。
3. 将 `pose` 的目标位置按原骨长解到模型，叠加表情与手指，再按需采样宿主动作。把受力、碰撞、角色根节点移动留给游戏或身体求解器。下一帧重新从原始动画读取基线，避免叠加漂移。

### 接触兼容性

普通接触保留碰撞、保护与躲避。躯干接触可触发 `touch-cover`，表演结果不再附带局部位移。宿主在本帧缺省时应清除上一帧的偏移。唇部保留命中，不产生独立动作。闭眼、微笑、脸红仍可由其他互动产生。

v1 的 `interaction.touchStyle` 可省略，也接受 `cover` 或 `warm`。腰侧和身后的按住判定在前两种情况下等待 120 毫秒，在 `warm` 下等待 320 毫秒。该字段不解锁额外动作。旧录像可以读取，复算值按当前实现产生。

### 输入

| 字段 | 含义 |
| --- | --- |
| `v`、`op`、`dt` | `1`、`"step"`、帧间隔秒数，范围 0 至 0.1。暂停恢复时限制首帧间隔 |
| `frame.time`、`frame.state` | 单调不减的秒数、身体阶段。常见值有 idle、hold、walk、settle、locked、suspended、landing、stumble、brace、lying、rise、wave、nod、offer |
| `frame.pose` | 必填 yaw 和 17 个三维关节。hips、spine、chest、neck、head，加左右各 Shoulder、Elbow、Hand、Hip、Knee、Ankle，使用 leftHand 这类名称。可再传双侧 Toe、headYaw、headPitch、roll、gaze 与支撑信息 |
| 坐标 | 米、弧度。地面高度为 0，+Y 向上，零朝向的角色面向 +Z，角色自身左侧是 +X。yaw 从 +Z 朝 +X 增大。身体、触点与抓取目标统一坐标系。示例按约 1.6 米的人形调校，特殊体型需检查支撑和距离阈值 |
| `frame.velocity`、`steps`、`tension` | 身体速度三维向量、累计步数、牵引张力。省略时按零处理 |
| `frame.grip`、`frame.recovery` | 抓取时提供 part 和三维 target，按需给出 wrist、rigid 和 guidance.mode（together 或 pulled）。刚性状态下 `pose.rigid` 还需含 target，可附 airborne。失衡恢复期间传 recovery 对象，恢复结束后清空 |
| `interaction` | 轻触传 tap，按住传 press，松手后清空。两者含 part、zone、since，since 用开始时的毫秒值，持续期间保持相同。按住可附 moved、grabbed、locked、side。side 为角色左 +1、右 −1。now 缺省按 frame.time × 1000 计算。轻触可只发一帧，或保留同一个 tap 快照直到下一次接触 |
| `contact` | 拉脸的可选输入。`events` 接受 down、move、up、cancel。前三种附 `zone:"cheek"`、side、从按下点起算的三维位移 delta，单位米。可附 hoverSide、comfort、interrupt、blocked。无新事件时继续发送 step，揉脸和收手会随时间推进 |
| `scene` | 可选的 turning、lift、offer、attention。转身和身体失衡优先。attention.visible、attention.event、attention.partner.activity 可用于判定接近、受惊和自主动作 |
| `view`、`events`、`commands` | 屏幕交互可选。view 给出每米像素 scale、方位 bearing、三维 right/up 与 `points.head` 等二维投影。可选的 `view.eyeCenter` 是双眼直视时的中点投影，与光标使用同一套像素坐标，提供后优先于头部标记。不要逐帧追踪已经转动的瞳孔。interaction 可附 hover、cursor、surface.zone。events 提供 move、down、up、leave、cancel、suspend 事件，commands 可带 `["grab","leftHand"]`、`["release",false]` 等身体动作记录。无投影时跳过相关观察 |

示例接触部位包括 `head/cheek`、`head/hair`、`hips/waist`、`leftHand/fingers`。宿主将射线命中、控制器或触摸输入转成部位和时间。传入普通数据，保留网格、材质、对象句柄和回调在宿主侧。协议错误返回 `{"v":1,"error":"invalid_request"}`。

VR 等空间输入可在 v1 的 `interaction.touches` 传入每只手当前的轻触。省略或传空数组表示两手都已离开。最多两项，`hand` 分别为 `left` 和 `right`，与主指针 `press` 独立。一个手腕被牵住时，空出的手仍可触碰头发。只传可用于显示的接触数据，抓取和固定仍使用原来的场景指令。

- `source` 为 `thumb`、`index`、`middle`、`ring`、`little` 或 `palm`。`part/zone` 可用 `head/hair`、`head/forehead`、`head/cheek`、`head/chin`、`chest/collar`、`chest/chest`、`hips/belly`、`hips/waist`、`hips/back`，以及带 `left` 或 `right` 前缀的 `Hand/palm`、`Shoulder/shoulder`、`Elbow/upperArm`、`Elbow/forearm`、`Knee/thigh` 和 `Knee/shin`。例如左小腿使用 `leftKnee/shin`。
- `head/cheek` 可传 `side`。角色左脸为 `1`，右脸为 `-1`，与使用哪只手无关。省略时由接触点与头部朝向估算。跨左右脸时重设 `since`。头部、躯干正面和掌面轻触不会创建抓取指令，牵手仍由手腕输入发起。
- `since` 是接触开始的毫秒时间，与 `now` 同一时钟。`point` 是角色表面的世界坐标（米），`normal` 是朝外单位法向，`velocity` 是手的世界速度（米/秒）。三者均为三维数组。`depth` 是非负接触深度（米，最大 0.25）。新接触或换指时速度归零。
- 同时抚摸头部时取较强的回应。左右手独立淡出。抬手、追踪中断或失焦时清除对应采样，整场暂停用 `suspend`。

### 输出

| 字段 | 使用方式 |
| --- | --- |
| `pose` | 本帧完整显示姿势，含目光和眨眼。回写骨骼时保留模型长度与游戏根位置 |
| `weights` | 稀疏的眉、眼、嘴通道。BRW、EYE、MTH 前缀分别对应眉、眼、嘴，例如 BRW_Angry、EYE_Joy、MTH_Down。映射到宿主自己的表情通道，每帧从当前基线叠加，给眨眼和口型保留空间 |
| `fingers` | 手指相对于本帧初始弯曲量的倍率，例如 leftIndex。缺项为 1 |
| `cue`、`status` | cue 是本帧触发的事件标识，后续帧可为 null。status 提供 active、guarded、pet、wary、anger、effort 及抗议经过秒数 protest。可选的 pauseIdle 表示正在进行自主动作或处于收势后的 3 秒内 |
| `portrait` | 头颈、眼神和表情已经写入输出。fx 另给宿主局部皮肤位移、揉脸侧别、伸手量和行程。手臂贴合到哪个点、网格怎样变形由模型适配器处理 |
| `accent` | 可选的上半身动作提示，含 name、side、weight、time 和归一化 progress。可用自己的片段按 progress 采样，或直接跳过。支持 stretch、look、inspect、shrug、startle、hip、swing。伸展中轻触指尖时，time 和 progress 可以短暂停留。收到一次 `touch-fingertips` 后仍以该帧实际给出的进度采样，避免从头重播。不得覆盖支撑点与被抓住的手 |

## 开发和来源

在引擎根目录运行 `node --test "pose-solver/test/performance-*.test.mjs"` 验证表演模块。运行 `python -B tools/build.py --module performance --offline` 可在已有缓存时只构建表演目标。原生构建与验收见 [Windows SDK](../sdk/performance/README.md)。该模块的 JS 只从自身目录导入，未打包角色模型或外部动捕片段。

表演逻辑从 AwakenPet `587d202` 提取，经由暂存版本 `ff32b5f` 并入引擎。脸颊控制器源于本仓库的 `7642571`，旧场景通道和完整表演入口共用同一份实现。本文档由 honxi1 于 2026 年按 MIT 提供，范围见 [LICENSE](../LICENSE)。原生包所用第三方组件沿用各自许可。
