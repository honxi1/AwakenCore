# AwakenCore 动作求解器

Copyright (c) 2026 honxi1 · [AGPL-3.0-only](LICENSE) · [历史 MIT、依赖、动作来源与署名](NOTICE.md)

### 可选牵行步态

场景 v1 的 step 可传入 `gait`，可取 `A`、`B`、`C`。每帧省略时按 A 处理。直接使用 Body 的宿主可设置实例的 `body.gait`。选择 B 时启用平稳单腕牵行的步幅、滚足和重心转移，C 还会联动肩髋、头和空闲手。B 和 C 的进入条件包括持续低张力、方向一致和正常步速。换档保留已开始的迈步与现有抓点。

显示端在身体朝向上叠加姿态的 `gaitYaw`，再应用原有俯仰和 `gaitRoll`，均为弧度，缺省为零。方向只用于骨盆，根运动仍使用原朝向。录制时应同时保留这两个数值。在源码仓的 `core/pose-solver/` 下运行 `node --test test/guided-walk.test.mjs` 可检查左右手、步频、切换和急拉回退。

每个角色使用独立实例。输入观察者和交互事件，输出归一化人形骨骼、根位移和表情。宿主负责骨架重定向、摄像头识别、画面投影和渲染。部署包的构建方法见[仓库说明](https://github.com/honxi1/AwakenCore/blob/main/core/README.md)。

需要叠加情绪、触碰反射或局部表演时，在同一个包中导入 `@awaken-core/pose-solver/performance`。见[表演模块接入](https://github.com/honxi1/AwakenCore/blob/main/core/docs/performance.md)。该入口也可独立接收宿主自有的人形姿态。

## 双腕固定

在 `trial:true` 下，宿主可在四肢骨长之外提供 `init.rig.shoulderWidth` 和 `init.rig.shoulderHeight`。请用统一缩放后的绑定姿势测量，单位为米。宽度取左右上臂根部的横向距离，高度取两侧上臂根部中点相对两侧大腿根部中点的垂直距离。宽度在 0.20 到 0.50 之间、高度在 0.32 到 0.54 之间时，两项一起生效。缺失或超界时保留标准肩部尺寸。

两个手腕同时刚性固定时，求解器在 0.21 秒内逐渐采用实测肩部尺寸。松开期间保留这个尺寸，避免肘部突然换位。宿主优先读取 `frame.pose.rigid.wrists.left` 和 `.right` 控制左右手指，数值 0 到 1 表示握持动画权重。该字段缺失时，沿用 `pose.grasp`。

## 手臂与身体接触

上臂以肩关节到肘关节的线段表示。肩根允许贴着躯干转动，在上臂中段至肘部检查与躯干和胸颈的间距，整段上臂避开头部。固定点、松开和落地共用这组约束。间距是各骨架轴线之间的距离，仍需在渲染时检查模型表面。

悬挂和拖拽时，求解器沿前臂延伸一段估算掌长，随前臂长度缩放，限制在 9.5 到 16 厘米之间。前臂和手掌一起避开躯干、头颈和大腿。多点固定时，腕部目标每秒最多移动 5 米，手部软拖拽每秒最多移动 3 米。快速越过身体时，`frame.anchors` 中的输入目标可能暂时领先于实际手腕。渲染应跟随求解后的 `pose`。

引擎只接收骨架尺寸。宿主在重定向后还要按具体模型检查上臂、前臂、手掌和每根手指。Vita 适配器将过大的肩部轴向扭转分配给肘关节，保持前臂和腕端位置，再按每帧的骨架姿态从绑定网格校正腋下褶皱。换用其他模型时需复核碰撞范围和蒙皮。

## 本地回归

在本目录运行 `npm ci --ignore-scripts`，然后运行 `npm test`。锁文件固定了 three 0.180.0。测试使用本地合成事件和管道数据，无需相机、游戏或 API 密钥。

## 内嵌接口

`src/index.mjs` 仅依赖标准 JavaScript 和 three。公开入口有 `createSolver`、`createScene`、`bones`、`parents`、`interactionPoints` 和 `liftPoints`。

### 世界坐标和录制

`createScene` 返回一个接收场景请求的函数。与 [SDK 场景接口 v1](https://github.com/honxi1/AwakenCore/blob/main/core/sdk/README.md) 共用命令和字段。实例第一次调用需要 `init`，每次 `step` 传入增量秒数。示例从仓库的 `pose-solver` 目录运行。

```js
import { createScene } from './src/index.mjs';

const scene = createScene();
scene({v:1, op:'init', trial:true});
const reply = scene({
  v:1, op:'step', dt:1/60, observer:[0,1.6,3],
  commands:[['grab','leftHand']], capture:true,
});
console.log(reply.frame.grip.target, reply.samples.length);
scene({v:1, op:'step', dt:1/60, commands:[['release',false]]});
```

`trial:true` 启用相机观察者和扩展接触点。观察者与移动目标都是场景中的绝对位置，单位为米。返回的显示帧与各个子步样本可独立保存、修改。格式错误返回 `{v:1,error:'invalid_request'}`，整帧跳过。用 `init` 重置，结束时释放函数引用即可。

### 连续表面接触

JavaScript 场景 v1 的 `step` 接受可选的 `surfaces`。左右键表示操作者的手，`site` 中的左右表示角色自己的身体两侧。每帧只发送正在接触的自由手。省略一只手表示该手不再施力。没有使用此字段的宿主沿用原有交互。

```js
scene({v:1,op:'step',dt:1/72,surfaces:{
  right:[{link:6,site:'leftForearm',point:[.28,1.02,.07],
    normal:[0,0,1],depth:.008,velocity:[.04,0,-.16],face:'tip'}]
}});
```

| 字段 | 约定 |
|---|---|
| `left`、`right` | 每侧最多 19 段。`link` 是该手内唯一的 0–18 整数，宿主负责在连续帧间保持稳定 |
| `site` | `head neck spine shoulders trunk chest collar belly hips`，或 `left`、`right` 加 `UpperArm Forearm Wrist Hand Thigh Calf Foot` 之一 |
| `point normal depth` | 世界坐标以米计，Y 轴朝上。法线为从角色表面朝外的单位向量。压入深度大于 0 且不超过 0.08 米 |
| `velocity face` | 可选。手相对表面的速度，单位米每秒，模长不超过 5。接触面可取 `palm back edge tip` |
| `impact swept` | 可选。每手每帧至多一次撞击，速度为正且不超过沿法线的接近速度。`swept` 标记仅在两次采样之间经过的接触。此类接触不能作为网页抓点 |

求解器按手归一化载荷，再根据接触位置计算局部受力和力矩。短促撞击只在下一个物理子步加一次速度。`reply.surfaces` 在有接触时按手返回接触段数 `count`、归一化压力 `pressure`、切向速度 `slip`、相对合力 `force` 和可选的接触面列表 `faces`。`force` 没有牛顿标定。整身迈步仍由单独的水平加速度 `push` 驱动。固定目标不随局部接触改变。此扩展未增加原生 ABI 或其他宿主的接入要求。

头部的屏幕点触或远距离射线使用 `['touch','head',{projected:true}]`，保留接触反馈和追视，避免角色朝点触时的镜头位置迈步。近手直接接触仍用 `['touch','head']`。只有头部轻触接受这个可选参数，`projected:false` 与省略一致。抓取和其他部位沿用原命令。

`createInteractionSession` 默认按拾取结果区分这两类输入，近手碰到模型时由 `view.pick` 返回 `near:true`。与不接受第三参数的旧场景实现配合时传入 `{projectedHeadTouch:false}` 恢复旧命令。直接使用底层 `new Interaction()` 时需显式传入 `{projectedHeadTouch:true}` 启用区分。

### 手掌承托、身体回传与离线复验

空手承托时，同帧传 `palms` 和 `surfaces`。`palms.left` 或 `palms.right` 包含掌上固定材料点 `point` 和单位手背方向 `back`，应取自显示防穿透之前。触点沿皮肤滑过时，固定点仍跟随玩家的手。先判定抓取，移除已接管或丢失的手，另一只手仍可承重。`frame.support.hands` 里的 `vertical` 是该手竖向分力，除以 `frame.support.weight` 得到体重占比。抓点、固定点和地面另计。

以下示例可从安装了本包的 JavaScript 项目直接运行。`createBodyObserver` 只观察一次已求解的结果。也可以换成 `createEmbodiedPerformance(first)`，它自带同一观察器，需要主动表达时先用 `role.prepare(input, host)` 取得请求，再把该请求和同一帧的结果交给 `role.step`。每个角色独立创建，重置场景时重建。

```js
import { createScene } from '@awaken-core/pose-solver/scene';
import { createBodyObserver } from '@awaken-core/pose-solver/interaction';
import { createRecorder, replay } from '@awaken-core/pose-solver/research';

const init = {v:1, op:'init', trial:true, idleSeed:42};
const solve = createScene();
const first = solve(init);
const observer = createBodyObserver(first);
const request = {v:1, op:'step', dt:1/72, commands:[], capture:true};
const reply = solve(request);
if (reply.error) throw new Error(reply.error);
const body = observer.step(request, reply, {});
console.log(body.now.count, body.event);

// 只在离线复验时重新求解。保留未经录制器筛选的原始结果。
const recorder = createRecorder({scenario:'one-step', engine:'scene-v1', init, seed:42});
recorder.step(request);
const check = replay(recorder.snapshot(), {reference:[reply]});
if (!check.ok) throw new Error(check.path);
```

`now.count` 统计当帧承重超过体重 4% 的手。`event` 会保留已经发生的经历。把反馈交给有延迟的播放或对话系统时，注明观测时间。传入 `host.tracking` 区分仍追踪和追踪中断，无法确定时省略。不能从接触消失推断用户意图。

在完整源码的 `core` 目录执行 `node examples/research/support-feedback.mjs`，可比较持续承托、平稳下降、空中失撑和落地后撤手。更多接线与逐字播放确认见源码中的 `core/docs/support-feedback.md`。这些可选接口使用 JavaScript 场景，未改变原生 ABI。

### 骨架重定向

```js
import { createSolver, bones } from './src/index.mjs';

const actor = createSolver({travelRadius:1.5, shoulderSlope:.125, reflectZ:true});
const observer = [0, .6, 1.9];
const initial = actor.step({t:0, observer});
const wave = actor.step({t:1/60, observer, desktop:{wave:true}});
const headRotation = wave.rot[bones.indexOf('head')];
actor.close();
```

- 距离单位为米，时间单位为秒。`t` 非负且严格递增，建议每秒 60 帧。内部按 120 Hz 推进，单次最多模拟 100 ms，避免恢复时突然追帧。
- 默认 `travelRadius` 为 1.5，必须大于 0.05。它限制根位移长度，水平步行预留 5 cm 摆动空间。`shoulderSlope` 为放松时肩线的垂直落差与水平跨度之比，填 0 可关闭校正。
- 求解空间中，角色的左侧为 +X，上方为 +Y，正前方为 +Z。`observer` 是从当前髋部指向观察者的三维向量，已在求解空间。未知时传 `null`。每帧都要传当前快照。
- `step` 返回 `seq`、`t`、`rot`、`root`、`expr`、`state`、`held`、`rigid`、`pet`、`offer`、`gaze` 和 `focus`。首次 `seq=0`。21 个局部旋转使用 XYZW 四元数，按 `bones` 排列，`parents` 中根节点为 -1。参考姿势为归一化 T 姿势。
- `root.pos` 是相对绑定点的视觉位移，`root.rot` 为单位四元数，髋部朝向在 `rot[0]`。可选 `feet` 提供相对髋部的脚踝位置及支撑标志，`fall` 提供倒地时的髋高、足部净空和俯仰。双脚悬空时二者都可能缺省，宿主应解除贴地约束。
- `held` 返回实际抓住的部位或 `null`。角色失衡时可能主动脱手，宿主应清理本次抓取。`rigid` 表示刚性锁定。`close()` 可重复调用，关闭后新建实例才能继续。
- 高级扩展 `companion` 仅供受信任的同进程宿主。需提供同步的 `update(body, mind)` 和 `close()`。前者直接接触可变的身体实例，普通接入请省略此选项。
- `createSolver({includePoints:true})` 额外返回 `points[13][3]`，默认省略。它与旋转取自同一个插值姿势，坐标是相对当前髋部的米制向量，沿求解空间坐标轴，髋部自身为零。顺序遵循 `interactionPoints` 和 `AC_Part`，依次为左手、右手、左肩、右肩、髋、头、左肘、右肘、左膝、右膝、左踝、右踝、胸口。

## 手势输入

`desktop` 为可选的完整快照。抓取和倒地期间优先处理身体支撑。没有交互时省略该字段或传 `null`。

| 字段 | 输入方式 |
| --- | --- |
| `notice` | 当前靠近的部位名 |
| `touch` | 轻触发生时发送一次部位名。桌面 `head` 按屏幕点触处理 |
| `looking` | 观察者是否面向屏幕，未知时传 `null` |
| `pet` | 持续抚摸头部，横向偏移范围 [-1,1]，0 表示正中央，停止时传 `null` |
| `wave` | 识别到挥手时发送一帧 `true`，可见且空闲时角色回挥 |
| `invite` | 摊手靠近腕部期间持续发送 `leftHand` 或 `rightHand`，每次靠近只伸手一次，移开后清空 |

`events` 为有序抓取事件数组。单角色一次只允许一个有效抓点。双手腕、双肩、双肘、腰、双膝和双脚踝均可提起。头和胸口可拖动，共 13 个点。准确名称见 `interactionPoints`，允许提起的 11 个名称见 `liftPoints`。

- 必填字段是 `id`、`seq`、`t`、`bone`、`phase`、`target`。`id` 是本次抓取的递增正整数，`seq` 在整个实例内递增，从 1 开始。`t` 按采集时间单调不减。`phase` 依次为 `start`、若干 `move`、`end`。
- `target` 是三维空间中的目标位置。取相对按下点的绝对位移，先按开始时的 `source_to_world` 四元数逆旋转，再按 `reflectZ` 决定是否翻转 Z，最后加到被抓关节上。使用求解空间坐标时省略四元数并设置 `reflectZ:false`。
- 由采集端判断长按时，每个 `move` 都传 `lift`。传 `false` 后本次抓取只接受显式 `true` 锁定。完全省略此字段的设备可用自动长按，需连续停留 0.6 秒且离起点不超过 4.5 cm，超过 250 ms 的空档会重新计时。
- 丢手期间继续发送 `move` 并标记 `stale:true`，保持上次目标，无新位移或锁定。超过 1 秒无有效更新会取消抓取。主动取消可用 `end.cancelled:true`，不追加释放冲量。
- `end.pressSeconds` 可指定扣除张手确认时间的实际按压秒数。短于 0.32 秒的轻点可触发点头或挥手。短暂丢手后传 `end.tap:false` 避免误触发。

## 多点固定

普通抓取仍只有一个活动指针。可以同时固定多个不同部位。调用 `solver.step` 时，`commands` 按顺序接受 `["pin",部位,目标]`、`["unpin",部位]` 和 `["unpinAll"]`。目标为求解空间中的绝对米制坐标，不做抓取的相对位移和 Z 翻转。可给 pin 传入第四项 `{"rope":0.4}` 表示 40 厘米绳长，默认 0，范围 0 至 10 米。重复固定同一部位会更新目标。返回的 `anchors` 为当前固定点快照，缺省时视为空数组。

v1 管道可先检查 `hello.capabilities` 中的 `pin`，再按下例发送。单独排队的指令先执行，然后按顺序处理 tick 的 events 与 commands。三者合计每帧最多 128 条。无效输入在推进身体之前被拒绝。DLL 场景接口 `ac_scene_step` 使用相同的 commands 数组。

```json
{"v":1,"type":"pin","bone":"leftHand","target":[0.35,2.05,0]}
{"v":1,"type":"tick","t":0,"commands":[["pin","rightHand",[-0.35,2.05,0]]]}
{"v":1,"type":"tick","t":0.0167}
{"v":1,"type":"unpin","bone":"leftHand"}
{"v":1,"type":"tick","t":0.0333}
{"v":1,"type":"tick","t":0.05,"commands":[["unpinAll"]]}
```

## Node 管道

运行 `node bin/local-solver.mjs`。每个进程一个角色，标准输入和输出按行传 UTF-8 JSON，每行最多 64 KiB。启动时输出一次 `hello`，来源为 `AwakenCore`。仅旧客户端需要 `--legacy-hello`。

```json
{"v":1,"type":"tick","t":0,"observer":[0,0.6,1.9]}
{"v":1,"type":"grab","id":1,"seq":1,"t":0.01,"phase":"start","bone":"leftHand","target":[0,0,0]}
{"v":1,"type":"tick","t":0.0167}
{"v":1,"type":"tick","t":0.0333,"events":[{"v":1,"type":"grab","id":1,"seq":2,"t":0.03,"phase":"end","bone":"leftHand","target":[0,0,0]}]}
```

仅 `tick` 输出 `pose`。单独的 `grab` 排到下一次 `tick.events` 前面，合计每帧最多 128 条。格式错误或输入行未结束时进程以非零状态退出。只在本机受信任的进程之间使用此管道。此独立目录未带入旧对话工作线程和 API 客户端。
