# 让游戏和测试宿主共享交互

在 `core/` 目录按 [README](../README.md) 安装 pose-solver 的依赖后，运行 `node examples/interaction.mjs`。这个[最小宿主](../examples/interaction.mjs)用正交相机和肩部碰撞区演示轻抚、转为抓取、松开，以及用独立实例复算。它不需要桌宠或模型文件。

要让角色区分平稳放低和突然失去支撑，并记住一句话实际说到了哪里，可选用[支撑变化和表演回传](support-feedback.md)。

## 模块和分工

| 接入点 | 负责内容 |
| --- | --- |
| `@awaken-core/pose-solver/interaction` | 指针判定、抚摸和拖拽切换、长按锁定、多点固定、手势交接、脸颊接触、邀请和避让 |
| `@awaken-core/pose-solver/scene` | 身体受力、支撑、注意力、步态、悬挂、落地、恢复和自主活动 |
| `@awaken-core/pose-solver/performance` | 根据场景和接触生成显示姿态、视线、表情、手指、局部动作与心情 |
| `@awaken-core/pose-solver/three-adapter` | 可选的网格拾取、脸颊形变和揉脸、手臂连续性、动作混合、表情和脸红 |

Windows 两个 SDK 分别提供场景和表演 ABI。指针控制器和 Three.js 适配器是引擎仓库里的 JS 模块。原生宿主可用自己的投影、碰撞体和渲染器传入已解析的命令和接触数据。坐标与网格命中由游戏提供，系统窗口、托盘、对话和画布录制由各自宿主管理。

## 逐帧接入

1. 每个角色创建独立的 `createScene()` 和 `createInteractionSession(body,view,options)`。场景初始化使用 `{v:1,op:'init',trial:true,idleSeed:42,hoverReach:false,rig}`。`idleSeed` 为可选无符号 32 位整数，提供后启用休闲行为。网页试玩额外设置 `stationaryIdle:true`，保留环顾、伸展等动作，关闭随机下蹲和散步。推动、牵引和受力后的平衡调整仍然生效。其他宿主省略该选项时行为不变。由交互控制器处理伸手邀请时关闭场景的旧悬停入口。
2. `body` 持有最近一帧的场景状态，并提供 `queue(...command)`。`view` 提供每米像素数 `scale`、相机基向量 `right/up`、弧度偏航 `bearing`、取点 `point`、投影 `project/projectPoint` 和可选的 `pick`、`eyeCenter`、`walkRoom`。左右剩余空间用米表示。眼睛中心传入表演协议时为两个有限数构成的数组。缺少网格时仍可使用关节判定。
3. 将鼠标或触笔转换为 `session.handle({type,x,y,now,shiftKey})`。时间戳使用同一单调时钟，单位为毫秒。事件类型为 `down/move/up/leave/cancel/suspend`。滚轮拖动深度调用 `session.depth(metres,forward)`。失去捕获时发送取消，防止未释放的抓取延续。
4. 调用 `session.tick(now)`，收取命令并组装 `input`，再调用 `session.prepare(input,lastScene)`。控制器会补充场景命令、静止朝向与 `partner` 数据。帧间隔 `dt` 用秒，范围为 0 至 0.1。高频输入应合并连续移动，单帧命令上限为 128。
5. 将 `input` 传给场景，再调用 `session.present(result,input,canRetireArms)` 得到 `layer`。渲染使用 `layer.acted.pose`，物理状态保留 `result.frame`。使用 Three.js 时，先调用 `renderer.restore(layer)`，更新原始骨架后再调用 `renderer.apply(layer)`，换角色时调用 `renderer.clear()`。实例由 `await createPresentation(avatar)` 创建。
6. 回放保存初始参数、场景输入和 `layer.details`，使用新场景及 `createResponse({seed:173})` 复算。对应的原生表演请求可先发 `{"v":1,"op":"reset","seed":173}` 固定随机序列，避免跌倒后拍灰等随机选择干扰比对。回放无需携带网格、纹理或实时回调。

## 行为选项

### 空间触摸与推动

近距离控制器握键或实测裸手捏合抓取可在命中中同时传 `near: true` 和 `directGrip: true`，仅用于肩、上臂、前臂、腰侧、背部与腿部。部位配对见[双手触摸](performance.md)。手腕仍走原有的牵引与提起流程。

场景 v1 的 `step` 可选传 `push: [ax, 0, az]`。这是本次时间步的世界坐标水平加速度，单位为米每二次方秒，合量上限 9.5。省略时没有外加推力，速度按地面阻尼衰减。竖直分量非零、数值无效或超限会使整次请求失败。抓取、固定、提起、恢复及演示期间不叠加推力。重放时按时间步保存 `push`，不要从表演层的 `touches` 反推。

### 双腕固定的坐标

使用交互控制器时，`anchorDisplayPos(anchor,frame)` 返回宿主标记的世界坐标。`anchor.target` 是求解器坐标。首次锁定后，控制器只记录一次两者的差值。拖动用鼠标相对位移，避免将移动过的模型位置再写回固定点。

直接发送场景指令时，单独调用 `pin` 指定第二腕仍使用求解器坐标。如果第二腕也按第一腕的显示坐标校准，在 `grab` 后对第二腕发送 `lift` 并沿用第一腕的 `frame.pose.rigid.offset`，再发 `move` 和 `pin`。目标值取模型腕点减去这份偏移。两腕都用硬固定时，任一腕解除后另一腕保留校准。最后一处松开后，下一次抓取重新测量。

### 触摸与悬停

`options` 可以动态更新。悬停邀请使用 `invite` 和 `hoverMs`，自主邀请使用 `proactive`。开启 `fear` 暂停自动邀请，`aversion` 控制被持续追赶时的表情。摄像机缩放、指针离开或取消会清除追赶采样。长按判定使用指针时间，避让的持续时间按场景时钟计算。

`presentationInput` 只在按住腰侧或身后时携带 v1 的 `warm` 时序提示，给普通拖动留下 320 毫秒判定时间。直接调用时省略该字段或传 `cover`，这两处等待 120 毫秒。普通轻点要求按下到松开不足 320 毫秒，已移动或锁定的按压不算轻点。取消和失焦后，沿用原按下时间的过期采样不会再次触发保护。新的按下事件或新时间戳可开始下一次接触。

19 个轻抚分区的距离和速度阈值由 `strokeProfiles` 提供，头发、额头与脸颊另有判定。躯干抓点照常参与软拖、投影和碰撞。轻点或静止按住时允许保护，划过时不输出局部偏移。唇部保留命中，普通下巴和脸颊反馈独立。见[接触兼容性](performance.md#接触兼容性)与[动作署名](../pose-solver/src/three-adapter/MOTION_NOTICES.md)。

### 张开手掌承重

场景 v1 的 `step` 可选传入 `palms`。每一侧都要有同帧 `surfaces` 样本。`palms.left` 或 `palms.right` 只包含世界坐标 `point` 和手背朝向 `back`。位置以米为单位，方向为单位向量，Y 轴向上。位置取掌心固定的材料点，不随本帧最深接触点变化。采样在手指弯曲和显示防穿透之前完成。没有该字段的宿主仍可只发 `surfaces`。丢失追踪、离开表面或按下抓取键时，省略对应手。

沿用同一条接触链处理手背、手掌、斜面和两侧夹持。每只手只有一份力预算。从站立发起托举时，大面积接触至少持续 48 毫秒并向上移动 14 毫米后才进入承重求解。指尖掠过、瞬时拍击和远距离指向不分配承重。身体按接触时的骨段位置分配力和力矩。法向反力只抗压。静摩擦的上限为法向力的 0.86 倍，滑动时降到 0.61 倍，滑过的距离不保留为回弹量。参数用于当前虚拟角色和碰撞壳，不能据此换算用户施力。

`frame.support` 在支撑和下落交接时出现。`weight` 是模型重力，单位为牛顿。`load` 是两手竖直合力除以模型重力，向上加速时可以大于 1。`hands` 按手区分所接触的 `site`、法向力 `normal`、切向力大小 `friction`、有符号竖直分量 `vertical`、滑动标记 `sliding` 和累计滑移 `slip`（米）。关节让位时还有 `base` 和 `joint`，供显示层沿当前骨段放置手掌。撤手后当前帧就不再回报该手。不要将 `frame.support` 写回抓取或固定指令。既有握键、扳机和固定点优先。

### 双手交接

每帧先决定哪只手在抓取，再提交空手接触。`palms` 的左右键指玩家的手，`site` 指角色受力部位，两者分开判断。扳机接管时从 `palms` 和 `surfaces` 移除正在抓的手，仍贴住的另一只手可以继续承重。抓取期间或写入固定点的当帧，若旧宿主同时报告两个掌心，求解器无法区分占用方，该帧暂停双掌支撑。固定点不再更新后，两只手都可以重新参与承重。`frame.support.load` 只统计空手支撑，抓点、固定点和地面的反力另计。

张手托举和悬空抓取共享同一个身体。释放后若仍有其他支撑，或角色正从先前托举短暂下落，重新贴实的手掌可接过重量，无需再向上走 14 毫米。仍要求真实、持续的宽面接触。撤手当帧即卸力，重接原骨段时只从当前接触位置计算压缩量，横向弹力、旧速度和上一帧的载荷均不沿用。重新接触其他部位不会牵动旧支点。

开掌、侧夹和翻腕都按手分配受力，每只手的多个接触点共享一份力。两个阻尼器先在同一时刻采样速度，再一起施力。肩与髋处的阻尼考虑躯干质量和转动惯量。运动轨迹的复验应同时核对手掌载荷、抓点目标、双脚高度和松手后的回落。

单独托起小腿时，膝盖仍可弯曲。另一条腿也被托住，或对侧膝踝被抓住或固定时，承重的小腿参与稳定身体。对侧大腿为手掌让位时限制膝盖外展，避免把骨盆推离较低的支点。

回归用例见 [承重与摩擦](../pose-solver/test/contact-support.test.mjs) 和 [WebXR 接触采样](../examples/playground/test-xr-surface.mjs)。

### 按同一角色的经历观察支撑

`createBodyObserver(initial)` 由交互入口导出。每次初始化角色时，以实际初始化回复创建一个观察器。每包在场景求解后调用一次 `observer.step(input,reply,{tracking,focused})`。无需再次调用求解器。`tracking.left` 和 `tracking.right` 可分别为真、假或缺失，表示玩家对应手的追踪有效、中断或未知。失焦、挂起会清空在途经历。换角色或重置时重新创建。

- `event` 属于一次连续的支撑经历，`edge` 仅在变化当包出现。`supported` 表示出现承重，`lowered` 表示手与身体一起下降，`endedNearFloor` 表示靠近地面后接触结束。`disturbed` 需要看到载荷变化和相对下沉，或失去支撑后下落。确认稳定后 `edge` 返回 `recovered`，更新同一条经历。`event.affected` 取角色身体左右侧，无法从部位确定时为 `null`。`event.source` 仅代表追踪证据，不能说明玩家动机。
- `now` 分开给出近地估计、腾空、是否趋稳、当前承重手数、角色受力侧、抓取和固定数。近地估计假定初始站姿在平地上。`motion` 供本地控制和实验，保留短窗口内的骨盆下降、共同支点下降、二者之差（米）和承重比。缺少共同支点时差值为 `null`。窗口和阈值是模拟参数，不表示人类感知或心理状态。
- 观察器只读取实际结果。保护和碰撞仍由身体逐步执行。旧宿主无需创建观察器。可用[合成输入](../examples/research/support-cases.mjs)和[四种帧率的对照](../pose-solver/test/body-observer.test.mjs)复验。
