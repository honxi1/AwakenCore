# Poser Core

C++17 通用宿主基础库。游戏线程、相机、骨骼访问和插件入口由接入方提供。核心库不会启动游戏、引擎进程或接管游戏对象。

[对照 EFPoser 和 UE4SS 的接入方式](../README.md#从输入到姿态) · [抓取协议](../../core/docs/grab-v1.md) · [AwakenCore SDK](../../core/sdk/README.md)

## 独立构建

从仓库根目录执行。需要 C++17 和线程支持，默认复用仓内 `core/cpp-core/third_party/nlohmann/json.hpp`。单独取出本库时用 `-DPOSER_JSON_INCLUDE_DIR=<路径>` 指向包含 nlohmann 子目录的位置。

~~~sh
cmake -S poser/core -B build/poser-core -DCMAKE_BUILD_TYPE=Release
cmake --build build/poser-core --config Release
cd build/poser-core
ctest -C Release --output-on-failure
~~~

## 接入

在包含 Core 的项目中调用一次 `add_subdirectory(poser/core)`，宿主目标通过 `target_link_libraries(my_host PRIVATE Poser::Core)` 获得静态库、公开头目录和线程依赖。新代码直接包含 `<poser/core/game_tasks.h>` 等公开头。

| 公开头 | 约定 |
| --- | --- |
| game_tasks.h | 调用方在已获授权的线程中执行 drain。停止前先取消排队中的工作 |
| runtime_lifetime.h | 只提供 RuntimeAdmission。状态实例、编辑器开关和关闭回调由宿主管理 |
| frame_cadence.h | 调用方按帧提交时间和帧号，负责串行访问 |
| actor_feature_store.h | 使用能区分角色实例代次的键，避免同模型角色共用状态 |
| pose_session.h | 按角色实例、骨架修订、数据源会话和本次授权筛选回复，控制首帧与交还进度 |
| pose_timeline.h | 缓存有序帧，对齐两种时钟，选取采样区间并限制外推 |
| engine_connection.h | 控制连接、握手等待、心跳、请求与回复、取消以及切换等待 |
| input_stream.h | 绑定输入来源与授权，排队、合并连续移动、保留按下与松开、取消丢失的抓取 |
| grab_projection.h | 将世界点投影到客户区，从按下位置建立固定拖动平面，支持深度偏移 |
| surface_picker.h | 对投影圆和线段做命中测试，按表面深度和固定标记优先级选择目标 |
| pointer_hold.h | 识别长按、往返抚摸、二次停留固定、双击解锁 |
| screen_hands.h、tracked_grab.h | 将双手的屏幕坐标或三维追踪结果转成抓取事件 |
| movement_lease.h | 保存宿主开关原值、申请控制权、失败时回滚并在结束时恢复 |
| joint_pose.h | 保存关节局部旋转和位置的基准值，混合目标，按通道判断能否恢复 |
| interaction_freeze.h | 只记录冻结归属。已有冻结可以借用，不能由这次会话释放 |
| quat_math.h、ik_two_bone.h | 沿用既有向量、四元数和 IK 接口。关节配置与坐标变换由宿主指定 |
| pose_file.h | 保留既有姿势 JSON 格式，角色和骨名映射仍由宿主处理 |

`core/src/game_tasks.cpp` 是唯一的队列实现。旧版独立脚本如仍直接编译 `src/core/game_tasks.cpp`，该文件会转入同一份实现。单个构建目标应选择链接静态库或编译旧入口其中一种。新目标统一链接静态库。

## 驱动一个关节

[模拟适配器](tests/test_pose_session.cpp)展示了完整调用顺序。每个独立控制的角色槽长期持有一个 `PoseSession`，在同一宿主线程串行使用。时间统一用单调时钟的秒数。

1. `begin` 接收带代次的角色键、骨架版本、非零来源会话和当前时间。返回 0 表示未授权。每次授权使用新关节状态，保留会话对象以延续授权编号。
2. 每帧由宿主确认角色存活、骨架有效和写入权限。用 `accepts` 核对当前角色、骨架和回复中的来源与授权号。旧协议没有角色字段时，连接器必须在接收时绑定所属授权。
3. `PoseTiming::expired` 使用最近接收时间，首包前使用授权时间。宿主准备好显示时再调用 `display`，返回值只表示是否是首个显示帧。用 `weight` 取得混合权重。
4. 先调用 `JointPose::observe` 读取基准旋转。只改旋转用 `rotate`，同时改局部位置用 `apply`。写入回调返回成功后记录本次值。角度容差使用弧度，距离容差使用宿主局部单位。
5. `revoke` 立即停止接收回复。需要渐退时，用 `releaseWeight` 混合到 `releaseComplete`。仍匹配当前角色且宿主允许时才调用 `restore`，外部已改写的通道保持原样。目标失效则丢弃关节状态。最后释放自己取得的冻结并调用 `finish`。

[基础测试](tests/test_poser_core.cpp)和模拟适配器只使用公开头与标准库。

## 接入姿态流

`PoseTimeline<Frame>` 默认保存 8 帧。帧应含有序号 `seq`、来源时间 `sourceTime` 和收到时间 `received`，时间以秒表示。单个写入者调用 `push`，跨线程通过宿主的快照机制传递。只有验证过源端回显的是宿主时间才传 `sharedClock=true`。换授权时用 `clear` 清空有效帧并推进 `alignment`。

`sampleAt(now, rate, blend)` 将采样点放在当前时间之前两个周期，必要时最多外推一个周期。传入的 `blend(a,b,t,at)` 负责按通道合成，`t` 可大于 1，`at` 是限制后的来源时间。固定点、触摸和表情各自的外推规则留给适配器。

## 接入引擎

每个工作线程独占一个 `EngineConnection` 和一份传输对象。传入的取消代次原子变量必须比连接活得久。连接不可复用，重连要创建新对象。

1. 传输对象提供 `start(endpoint)`、`send(request)`、`receive(string&, timeoutMs)` 和 `error()`。由连接器校验入口、格式和能力。握手或回复验证失败时抛出异常，工作线程负责捕获并结束连接。
2. `connect` 通过握手后才会发布 `ready`。`poll` 根据心跳和授权决定等待、发送或结束。`exchange` 在请求前和回复后检查授权和取消代次。返回失败时退出循环。
3. 设置 `stop` 可请求单连接退出，增加取消代次可停止同代连接。传输对象负责限制阻塞时间。工作线程释放传输和私有资源后调用 `complete`，其他线程在观察到 `done` 后再读错误。
4. 切换时由宿主核对角色和写入权，将旧线程与模型恢复状态传给 `EngineHandoff::poll`。遇到 `Cancel` 丢弃换接请求，遇到 `Resume` 再启动新连接。

[独立测试](tests/test_engine_connection.cpp)使用模拟传输。宿主自行提供传输实现。

## 接入输入与交互

[独立示例与测试](tests/test_input_interaction.cpp)用两个自定义关节演示投影、拾取、抓取、固定、取消和控制权恢复。所有事件都由宿主在授权线程中按时间顺序提交。Core 不打开摄像头、不轮询鼠标，也不加载 VR 驱动。

1. **投影和命中**　`poser::projection::Camera` 在一次调用内借用列主序矩阵，视空间朝向负 Z。视口以左下角为原点，客户区像素以左上角为原点。适配器负责转换坐标，按当前显示姿势提供可操作关节。`SurfacePicker` 使用像素、像素每米、向远处递增的深度和以米为单位的半径。部位名与半径由适配器提供。
2. **产生事件**　用宿主自己的关节枚举实例化 `GrabEvent<Joint>`。同一次抓取的授权号、设备编号、抓取编号、部位和鼠标标记必须一致。授权号及抓取编号使用非零值，清除全部固定点的命令可用零编号。`zone` 只引用生命周期足够长的静态字符串。时间用同一单调时钟的秒数。
3. **处理设备**　`PointerHold` 处理像素位移和停留。将动作引擎已确认的本次抚摸传入 `update`，避免停留误触发提起。`ScreenHands` 接受归一化的双手样本及以毫秒计的来源时间。`TrackedGrab` 使用世界空间米制坐标及帧号去重，缺少帧号时传 -1。输入失焦、追踪丢失或目标失效时，宿主应结束当前抓取并清空悬停和双击状态。
4. **消费输入**　`InputQueue` 是单生产者、单消费者队列，默认 64 项。不同设备先在宿主线程汇合。推送失败后生产端停止本次抓取，消费端会丢弃残余事件并取消已发出的抓取。`InputStream::pump` 向回调发送事件和 60 Hz 时钟，超过 250 毫秒未更新时取消。切换授权前调用 `cancel`，为新会话使用独立的输入流。序列化、部位白名单和引擎扩展由连接器处理。
5. **可选控制权**　`MovementLease<Backend, Count, Required>` 的第三个参数是必需开关的索引。后端提供 `valid/present/read/desired/write`，负责核实角色代次。申请失败时按逆序恢复，角色失效时跳过写回。请在允许访问宿主对象的线程上释放和销毁。
