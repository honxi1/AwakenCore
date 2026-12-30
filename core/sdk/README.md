# AwakenCore 0.3.0-dev.17 • Windows x64

开发预览版，ABI 1。宿主提供镜头、屏幕抓点和手掌观测，DLL 负责手势判断、全身求解与表情。每个实例独立运行。SDK 不打开摄像头，不启动子进程，也不要求安装 JavaScript 或 Python 运行环境。

## 先选入口

- **用鼠标试玩**　完整解压后双击 `bin\AwakenCorePreview.exe`。在骨架的手腕圆点按下拖动，按 `R` 重置。参见[体验手势](#体验手势)。
- **接入应用**　C 和 C++ 可用 [`example.c`](#跑通最小示例) 和 `AwakenCore.dll`。需要单独进程时，以标准输入输出与 `bin\AwakenCoreHost.exe` 交换[场景请求](#场景接口-v1)，启动后先读取 `ready`。请将程序与同版 DLL 放在一起。
- **只给已有动画叠加表演**　选择同版本的 AwakenPerformance SDK。这个独立包包含 C# 绑定，可直接接收外部姿态。运行本包的骨架预览无需另装表演包。

## 宿主已完成抓取判定时

从 dev.15 起，SDK 提供 ac_step_grab。可在 Windows 文件属性中查看 DLL 的产品版本。动态加载时请检查入口是否存在。每个角色用 ac_create 创建独立实例，首帧决定输入模式。使用 ac_step_grab 后不要在同一实例调用 ac_step 或 ac_step_camera。旧入口和原有结构布局保持不变。

每帧提交一个 AC_GrabInput，清零后设置 bytes，将缺省的 notice、touch、invite 设为 -1。空闲用 IDLE，按下用 START，持有期间每帧发 MOVE，松手用 END，失焦、关节丢失或投影失败用 CANCEL。target 是世界米制绝对目标，起始偏移由引擎扣除。lift 只用于 MOVE。宿主负责抓点选择、锁定计时、光标和进度显示。可在空白区域提供归一化坐标识别挥手。

DLL 每帧只解算一次。以返回的 held_part 判断角色是否仍接受牵引。若主动脱手，下一帧发 IDLE，等待重新按下。非法顺序返回 AC_ARGUMENT，不消耗该帧。AC_RUNTIME 后销毁并重建实例。

从 dev.16 起，`AC_GrabInput.touch = AC_HEAD` 按屏幕点触处理。直接使用场景协议时，屏幕或远射线点触可发送 `["touch","head",{"projected":true}]`，近手接触仍使用 `["touch","head"]`。旧场景库仅接受二元命令。搭配新版 JS 会话时可传入 `{projectedHeadTouch:false}` 退回旧格式和旧行为。

## 动作来源

AwakenCore 0.3.0-dev.17 通过程序化控制和关节约束实时计算牵引、补步、跌倒与起身。部分动作参数参考了 [CMU 人体动捕数据的测量结果](THIRD_PARTY_NOTICES.md#motion-reference)。

早期 Poser 联动原型和离线对照测试使用过武汉光影流明科技有限公司的 [ReflexBody skill11b](https://github.com/sola1039/HAST-SEC/tree/9803808424481dda250b60ed963168981b5dd9a3/ReflexBody)。原型中的 `poser_bridge.mjs` 负责把求解后的骨骼姿态发送给 Poser。本 SDK 不包含该桥接脚本、流明模型权重或原型录制帧，运行时也不调用 ReflexBody。

## 固定镜头下的回身

固定视角的桌宠可以在 `step` 持续传入 `restYaw`，单位为弧度，0 朝 +Z，正角朝 +X。它表示熟悉的站立朝向，和观察者是否在视野内分开计算。小角度仍由头眼追踪，朝向偏差超过约 58° 时先站稳、看向目标、转肩，再交替换脚。落脚后保留约 15° 的侧身。顶层 `turning` 在准备和转动期间为 true，宿主可推迟挥手等需要站稳的动作。

按下抓取或暂停时省略该字段即可放弃自动回身。已经抬起的脚仍会完成落脚。普通 v1 客户端省略该字段时不会触发此行为，输出格式保持原样。

## 可选的局部表演

本节介绍场景接口保留的脸颊通道。完整的 AwakenPerformance 是同版引擎中可单独加载的表演模块，另有 Windows x64 包。选择完整模块时，关闭场景的 `performance` 开关，把 `reply.frame` 和触点输入交给表演模块一次即可。

在场景的 `init` 请求中加 `"performance":true`。未开启时保留原应答格式。以下示例传入一次左脸接触，在中间继续发送无事件的 `step` 也能保持当前位移。

~~~json
{"op":"init","v":1,"trial":true,"performance":true}
{"op":"step","v":1,"dt":0.016,"commands":[["touch","head"]],"performance":{"events":[{"type":"down","zone":"cheek","side":1,"delta":[0,0,0],"previewed":true}]}}
{"op":"step","v":1,"dt":0.016,"performance":{"events":[{"type":"move","zone":"cheek","side":1,"delta":[0.064,0.005,0]}]}}
{"op":"step","v":1,"dt":0.016,"performance":{"events":[{"type":"up","zone":"cheek","side":1,"delta":[0.064,0.005,0]}]}}
~~~

- 每次最多 128 个事件。`side` 按角色自己的左侧 +1、右侧 -1 取值。`delta` 为相对按下位置的累计世界位移，单位为米。`previewed` 表示此前已察觉靠近。传 `{"type":"cancel"}` 放弃接触。宿主在失焦和输入丢失时负责取消。
- 可选 `hoverSide` 为再次靠近的脸颊侧，未靠近时为 0。`comfort` 表示缓慢抚发。`interrupt` 清除旧表演后再处理当帧事件，`blocked` 让身体或更高优先级的宿主动作接管。两者均为布尔量。
- 顶层 `performance` 为 null 或当前表演通道。面部蒙皮消耗米制 `delta`、单眼 `squint` 与双眼 `blink`，表情读取 `brow/pout/soft`。眼神 `look` 向角色左、向下为正，用 `focus` 混合。头部附加 `yaw/pitch/roll` 使用弧度。手臂读取 `reach`，揉脸读取 `rub` 和周期进度 `stroke`。所有权重取 0 到 1。宿主保留局部落点和模型适配，表演通道不改变物理骨架和 `capture` 原始子步。

## 场景接口 v1

dev.17 支持在 `step` 中一并提交空手的 `surfaces` 表面采样与 `palms` 掌心观测。`frame.support` 在承重和下落交接期间报告支撑与滑移。已有抓取事件可以照常使用。正在抓取的手应从空手采样中移除。

本开发版保留 ABI 1。Windows 运行时中每个场景独享一个求解环境。`AC_Actor` 和 `AC_Scene` 的存活句柄混用会被拒绝。调用方仍需保证指针有效，不可在销毁后复用。

普通牵引和刚性抓取都把 `move` 看成本次时间区间末端的世界坐标。连续输入按 120 Hz 子步插值。普通牵引遇到突然大幅横向或纵深跳变时，会直接判断冲击与脱手。刚性抓取沿用独立的物理限速。

每次 `step` 建议给一个目标点。普通牵引的 `frame.grip.target` 保留末端目标，`capture` 中每个子步各自记录当时的受力点。低帧率摄像头可以在没有新测量时省略 `move`，也可以重复上一坐标。松开和取消请显式发送 `release`。

### 从显示动作接手手腕

从 dev.6 起，场景 v1 的 `grab` 在抓左手或右手时可带第三个参数。普通 `["grab","leftHand"]` 仍然有效。当宿主叠加了身体求解器不知道的上肢动作时，可在按下的那一帧传入上一帧最终可见的三个关节。

~~~json
["grab","leftHand",{"shoulder":[0.18,1.45,0.00],"elbow":[0.24,1.71,0.02],"hand":[0.28,1.94,0.04]}]
~~~

三个点分别是上臂根、肘和腕的世界坐标，单位为米。肩取上臂根，避免误用锁骨内端。上臂与前臂合长应在 0.25 至 0.90 米内，每段至少占总长的 20%。无效参数使整批请求失败。仅在使用支持该扩展的 SDK 时传第三个参数。

引擎在当前肩部按两段方向和角色实际骨长重建手臂。接手成功时普通握持的 `frame.grip.handoff` 为 true。记录第一次返回的 `frame.grip.target`，后续只加光标相对按下位置的位移。首包同时移动时，用物理肩加两个按实际骨长缩放的方向求起点。不要把模型肩的高度差当作一次 `move`。已经由引擎主动递出的手沿用原来的接手方式。切换 `lift` 时照常锁存一次模型腕与物理腕的偏移。

需要逐关节位置、交互状态与录制帧的宿主使用 `ac_scene_create(AC_ABI)`、`ac_scene_step` 和 `ac_scene_destroy`。原有 7 个接口和结构布局保留。单个句柄按序调用，返回缓冲区由 DLL 持有，在下一次调用或销毁前复制。详细的长度与错误约定见 `include/awaken.h`。

也可由本机服务启动 `bin/AwakenCoreHost.exe`，保持与同目录 DLL 配套。每个进程独立维护一个场景。它通过标准管道收发 UTF-8 单行 JSON，无网络监听。启动时先发 `ready`，其中 `engine` 为 `AwakenCore`，`v` 为 1，`version` 为 SDK 版本。随后每个请求对应一条回复。关闭输入管道即可退出。输入上限 64 KiB，输出上限 1 MiB。

~~~json
{"v":1,"op":"init","trial":true}
{"v":1,"op":"step","dt":0.016666667,"commands":[["grab","leftHand"]]}
{"v":1,"op":"step","dt":0.016666667,"commands":[["move",[0.45,1.15,0.28]]],"capture":true}
{"v":1,"op":"step","dt":0.016666667,"commands":[["release",false]]}
~~~

- `init` 创建或重置角色。`trial:true` 启用观察者互动和扩展关节，可传 `rig.left`、`rig.right`，各有 `upper/fore/thigh/shin` 四段长度。使用米制，角色自身左、上、前对应 +X、+Y、+Z。骨长无法使用时回退至标准骨架。
- `step.dt` 为增量秒数，范围 0 到 0.1。按序处理最多 128 个命令，然后推进仿真。可选 `observer` 和 `view` 为镜头位置与朝向。`partner` 包含三个布尔值 `enabled/busy/take`，用于启用自主互动、标记忙碌和领取一次意图。可额外传 `pauseIdle:true` 延后下一次自主环顾或看手，仅对本次输入有效。它不重置静止计时，也不影响真实接触。
- 抓取命令为 `grab 部位`、`move 目标点`、`lift 部位 偏移向量`、`release 是否应用末次冲量`。普通抓取自然松手传 true，允许按轨迹和时长判定轻点。取消或失焦传 false，跳过末次冲量和轻点。刚性抓取两种都会释放约束。部位使用 leftHand、rightAnkle、hips 等名称。另有 `touch`、`notice`、`offer`、`cancelOffer`、`gesture`、`interact`、`suspend` 和 `demo`。服务只需传控制量，密钥、对话和原始音视频均应留在宿主侧。
- 读取 `frame.pose` 关节与表情、`frame.state` 动作阶段、`frame.grip` 抓点、`frame.stride.feet` 双足角度、`attention` 观察状态及 `clock` 仿真时间。请求 `capture:true` 时，`samples` 还会按时间顺序返回此次推进的 120 Hz 子步。回放直接使用这些快照。
- `invalid_request` 代表当前操作无效。管道损坏、输入不是完整对象或宿主进程退出时，关闭连接并重新初始化，丢弃旧抓取。不可将这条本地接口直接暴露给公网。

## 体验手势

双击 bin 目录中的 AwakenCorePreview.exe。默认用鼠标模拟手掌，先对准手腕圆点。

- 原地按住左键，抓点旁会显示进度。约 0.6 秒后出现金色「已锁定」，继续按着向上拖即可提起。头和胸只可牵引。
- 直接拖动会进入普通牵引。要改成提拉，松开后重新长按。按 R 重置，Esc 取消抓取。
- 她主动伸手时，鼠标留在原处也可以按下。正在落地时再按同一个点，保持对准，站稳后开始计时。等待最多 2 秒，移开、松手或切出窗口都会取消等待。

按 M 切换到本机手势。需要另行启动视觉助手或其他 Vision v1 输入源。预览工具只读取手势数据，无法自行打开摄像头。

## 跑通最小示例

在 x64 Native Tools Command Prompt 进入解压目录，执行以下两行。

~~~bat
cl /nologo /O2 /MT /std:c11 /Iinclude example.c lib\AwakenCore.lib /Fe:bin\example.exe
bin\example.exe
~~~

输出包含 `locked=1 released=1` 表示模拟左手握住了角色右手，原地长按变成刚性抓取，最后成功放开。把 DLL 与宿主程序放在同一目录。

## 接入一个角色

1. 对每个角色调用 ac_create(AC_ABI, NULL)。默认根部活动半径 1.5 米，放松肩线斜率 0.125。半径必须大于 0.05 米。失败返回空指针。单实例的调用与销毁须串行，建议专用更新线程。
2. 每帧填 AC_Frame。在传入的 13 个部位里，只为当前可抓部位设置 joint_mask 位。joints 填本次**屏幕所见**的世界坐标，单位米。用显示模型的关节中心，别把 AC_BONES 的索引当作 AC_Part。第一帧允许 mask 为零。
3. 直接输入调用 ac_step。视觉助手输入调用 ac_step_camera，默认读取本机 Local\AwakenCore.Vision.v1，也可传自定义宽字符名称。二选一，切源会结束前一次抓取。窗口失焦、切场景或撤销授权时传一次空视觉输入并继续更新身体。
4. AC_OK 时消费 AC_Pose。把结果应用到宿主的模型显示层。最后调用 ac_destroy，骨骼名称指针同时失效。

## 时间、投影与观测

- 仿真秒数 time_s 从零或正值开始，严格递增。建议 60 Hz，单次最多补 100 ms。now_ms 和 captured_ms 使用同一个单调毫秒时钟，后者填采集时间。共享内存模式自动使用 Windows 启动毫秒数。
- view 和 projection 按列主序，列向量，观察空间沿 −Z 看，裁剪深度为 −w 到 +w。width、height 为实际视口像素。basis 填将**已反转 Z 的求解器空间**转至宿主世界的单位四元数，XYZW。抓取位移先逆旋转再反转 Z。摄像机位置相对髋部按相同约定计算。使用自定义坐标系时先统一单位与轴向。
- AC_Vision 为 96 字节，bytes=96、version=1。producer、sequence 和 captured_ms 均非零。换设备或重启采集时更换 producer。同一设备每次新观测将 sequence 递增。重复使用同一帧时保持整包不变。填零初始化结构体，flags 仅设置有效槽位。
- 左右手按使用者自身区分。x 和 y 为镜像画面的归一化坐标，左上原点，取值 [0,1)。reach 在 [−1,1]，第一版沿初始相机平面拖动。curl ≤ 0.35 为张开，≥ 0.65 为握拳。0.5 专指冻结，离合期间需要真实观测、对应手标记及对应 CLUTCH 位。loss 和 opened 分别是跟踪中断和确认张开的累计计数。
- 手势源负责张手确认。建议持续张开 120 ms 再送出确认，确认前送冻结。张开靠近可触碰，再握拳抓住。原地持续 600 ms 可提起，头与胸口只支持软拖。一个实例同一时刻只允许一只手抓住一个点。
- 普通丢手先冻结，旧帧不能增加提起时长。超过 250 ms 无新鲜样本禁止移动，最后有效观测超过 1000 ms 时解除抓取。关闭发布器、无效数据、倒序或跨源会中断抓取。离合只在设备持续看到手时保持。重新张开再握拳可以开始下一次抓取。
- 可选头部观测填 head_x、head_y、shoulder_width，宽度用画宽的比例，范围 0.06 到 1。首次有效观测确定中性位置。朝屏幕状态已知时设置 AC_FACING_KNOWN，面向屏幕再设 AC_FACING。

## 返回值

- rotations 共 21 个局部 XYZW 四元数，按父节点在前的标准人形 T 姿势排列。用 ac_bone_name 与 ac_bone_parent 查询，根节点父索引为 −1。髋部方向在 rotations[0]。求解空间中角色自身左方为 +X，上方 +Y，前方 +Z。
- root_position 为相对初始绑定点的视觉偏移，单位米。points 为 13 个抓点相对**当前髋部**的位置，按 AC_Part 排列。不同体型的宿主应使用自身骨长和重定向后的显示位置做下一帧命中。
- floor_mode=1 时 planted_mask 表示左右脚支撑位。2 表示恢复中，可使用髋高、足部净空和俯仰。0 表示不施加贴地约束。expressions 顺序见 AC_Expression。gaze、pet、offer_part 分别给出视线、抚摸反应强度和主动伸手的部位。
- held_hand、held_part、touch、offer_part、near_part 无目标时为 −1。wave、touch 为单帧事件。state 与 focus 是诊断文本。角色可能因失衡主动脱手，应以 held_part 为准。
- AC_ARGUMENT 表示指针、相机、位置、结构版本等参数错误，AC_TIME 表示时间非法。这两类错误不会消费该帧。不可用的追踪数据按失联处理，身体仍会更新。AC_RUNTIME 表示内部求解错误，请销毁并重建实例。仅 AC_OK 会写出结果。

Copyright (c) 2026 honxi1。本说明、awaken.h 和 example.c 按 MIT 提供。SDK 内的 LICENSE 列出适用路径，许可全文见包内 licenses/AwakenCore-SDK-MIT.txt。运行库和随附工具采用 AGPL-3.0-only，SDK 内的 `SOURCE.md` 说明如何获取对应源码。[第三方声明](THIRD_PARTY_NOTICES.md)与相应许可随包提供。
