# 让游戏和测试宿主共享交互

在 `core/` 目录按 [README](../README.md) 安装 pose-solver 的依赖后，运行 `node examples/interaction.mjs`。这个[最小宿主](../examples/interaction.mjs)用正交相机和肩部碰撞区演示轻抚、转为抓取、松开，以及用独立实例复算。它不需要桌宠或模型文件。

## 模块和分工

| 接入点 | 负责内容 |
| --- | --- |
| `@awaken-core/pose-solver/interaction` | 指针判定、抚摸和拖拽切换、长按锁定、多点固定、手势交接、脸颊接触、邀请和避让 |
| `@awaken-core/pose-solver/scene` | 身体受力、支撑、注意力、步态、悬挂、落地、恢复和自主活动 |
| `@awaken-core/pose-solver/performance` | 根据场景和接触生成显示姿态、视线、表情、手指、局部动作与心情 |
| `@awaken-core/pose-solver/three-adapter` | 可选的网格拾取、脸颊形变和揉脸、手臂连续性、动作混合、表情和脸红 |

Windows 两个 SDK 分别提供场景和表演 ABI。指针控制器和 Three.js 适配器是引擎仓库里的 JS 模块。原生宿主可用自己的投影、碰撞体和渲染器传入已解析的命令和接触数据。坐标与网格命中由游戏提供，系统窗口、托盘、对话和画布录制由各自宿主管理。

## 逐帧接入

1. 每个角色创建独立的 `createScene()` 和 `createInteractionSession(body,view,options)`。场景初始化使用 `{v:1,op:'init',trial:true,idleSeed:42,hoverReach:false,rig}`。`idleSeed` 为可选无符号 32 位整数，提供后启用休闲行为。由交互控制器处理伸手邀请时关闭场景的旧悬停入口。
2. `body` 持有最近一帧的场景状态，并提供 `queue(...command)`。`view` 提供每米像素数 `scale`、相机基向量 `right/up`、弧度偏航 `bearing`、取点 `point`、投影 `project/projectPoint` 和可选的 `pick`、`eyeCenter`、`walkRoom`。左右剩余空间用米表示。眼睛中心传入表演协议时为两个有限数构成的数组。缺少网格时仍可使用关节判定。
3. 将鼠标或触笔转换为 `session.handle({type,x,y,now,shiftKey})`。时间戳使用同一单调时钟，单位为毫秒。事件类型为 `down/move/up/leave/cancel/suspend`。滚轮拖动深度调用 `session.depth(metres,forward)`。失去捕获时发送取消，防止未释放的抓取延续。
4. 调用 `session.tick(now)`，收取命令并组装 `input`，再调用 `session.prepare(input,lastScene)`。控制器会补充场景命令、静止朝向与 `partner` 数据。帧间隔 `dt` 用秒，范围为 0 至 0.1。高频输入应合并连续移动，单帧命令上限为 128。
5. 将 `input` 传给场景，再调用 `session.present(result,input,canRetireArms)` 得到 `layer`。渲染使用 `layer.acted.pose`，物理状态保留 `result.frame`。使用 Three.js 时，先调用 `renderer.restore(layer)`，更新原始骨架后再调用 `renderer.apply(layer)`，换角色时调用 `renderer.clear()`。实例由 `await createPresentation(avatar)` 创建。
6. 回放保存初始参数、场景输入和 `layer.details`，使用新场景及 `createResponse({seed:173})` 复算。对应的原生表演请求可先发 `{"v":1,"op":"reset","seed":173}` 固定随机序列，避免跌倒后拍灰等随机选择干扰比对。回放无需携带网格、纹理或实时回调。

## 行为选项

### 双腕固定的坐标

使用交互控制器时，`anchorDisplayPos(anchor,frame)` 返回宿主标记的世界坐标。`anchor.target` 是求解器坐标。首次锁定后，控制器只记录一次两者的差值。拖动用鼠标相对位移，避免将移动过的模型位置再写回固定点。

直接发送场景指令时，单独调用 `pin` 指定第二腕仍使用求解器坐标。如果第二腕也按第一腕的显示坐标校准，在 `grab` 后对第二腕发送 `lift` 并沿用第一腕的 `frame.pose.rigid.offset`，再发 `move` 和 `pin`。目标值取模型腕点减去这份偏移。两腕都用硬固定时，任一腕解除后另一腕保留校准。最后一处松开后，下一次抓取重新测量。

### 触摸与悬停

`options` 可以动态更新。悬停邀请使用 `invite` 和 `hoverMs`，自主邀请使用 `proactive`。开启 `fear` 暂停自动邀请，`aversion` 控制被持续追赶时的表情。摄像机缩放、指针离开或取消会清除追赶采样。长按判定使用指针时间，避让的持续时间按场景时钟计算。

`presentationInput` 只在按住腰侧或身后时携带 v1 的 `warm` 时序提示，给普通拖动留下 320 毫秒判定时间。直接调用时省略该字段或传 `cover`，这两处等待 120 毫秒。普通轻点要求按下到松开不足 320 毫秒，已移动或锁定的按压不算轻点。取消和失焦后，沿用原按下时间的过期采样不会再次触发保护。新的按下事件或新时间戳可开始下一次接触。

19 个轻抚分区的距离和速度阈值由 `strokeProfiles` 提供，头发、额头与脸颊另有判定。躯干抓点照常参与软拖、投影和碰撞。轻点或静止按住时允许保护，划过时不输出局部偏移。唇部保留命中，普通下巴和脸颊反馈独立。见[接触兼容性](performance.md#接触兼容性)与[动作署名](../pose-solver/src/three-adapter/MOTION_NOTICES.md)。
