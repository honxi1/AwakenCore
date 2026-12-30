# Research · 录制、回放与筛选

Research 是 AwakenCore 内的可选 JavaScript 模块。第一组实验观察牵手途中突然换方向时，角色什么时候跟上、什么时候被拉走、什么时候脱手。三段输入均为脚本合成，没有真人动捕标签。当前工具不采集桌宠或游戏中的操作，也不启动模型训练。

## 比较三种拉法

在 `core/` 目录按 [README](../README.md) 安装依赖，使用 Node.js 24 运行以下命令。

```powershell
node tools/research.mjs demo
```

打开命令输出的 `review.html`。点击「换向前」再播放，或拖动时间轴逐帧对比。页面可离线使用，显示每次输入末尾的物理骨架和同一输入包的表演权重。深绿代表角色左侧，橙圈表示当前目标。猛拉时第一步就可能脱手，叉号会短暂保留脱手那一刻的目标。预览使用侧面投影，真实关节深度保存在录制文件中。

三组在同一初始骨架上预热半秒，牵左手向前走 1.5 米，用不同速度拉回同一位置，然后松手。每段 8 秒，输入频率 60 Hz。单帧猛拉用于测试突变，不能据此推断人手速度。实验只改变回牵速度，三组共用表演随机种子。

| 查看什么 | 如何计量 |
| --- | --- |
| 换向耗时 | 从第一次反向输入到根节点沿原路返回的首个 100 毫秒窗口起点。窗口平均反向速度至少 0.09 米每秒 |
| 继续向前 | 从换向前最后一个物理步开始，握住期间根节点沿原方向多走的最远距离 |
| 手腕目标偏差 P95 | 回牵且保持抓取时，左手到目标的三维距离的第 95 百分位 |
| 松手后站定 | 主动松手后，连续 200 毫秒处于 idle、无抓取且无起身状态的首个窗口起点 |
| 脱手与跌倒 | 在主动释放前丢失左手抓取算脱手。跌倒次数取场景的累计事件数 |

窗口和阈值只用于本例。换向前必须正在牵手向前走，否则评估会报错。提前脱手或观测时长不足时，无法计算的项用 `null` 表示。张力、用力和生气均为引擎内部信号，不代表实测力或人类情绪。筛选时结合动作回放，单看速度会错过手腕偏差和恢复过程。

## 保存与导出

每次实验在 `build/research/pull-*` 下新建目录，包含三个完整录制文件、`report.json`、`review.html` 和全为待定的 `review.json`。生成内容不进入 Git。可以把同一目录里的数据一起留作回归样本。

1. 在对比页将需要的片段标为「选入」并记录原因。失败样本也可保留用于测试。整组共用训练、验证或测试中的一个用途，防止相近轨迹跨集合。
2. 点「保存筛选清单」，浏览器会下载 `selection.json`。以下命令使用本机最新一次实验目录，清单路径按实际保存位置填写。
3. 导出工具只接收人工选入并写明原因的片段，核对 SHA-256、引擎版本并再次复算。任一选中片段校验失败就取消导出。已存在的 `dataset.jsonl` 不会被覆盖。

```powershell
$run = (Get-ChildItem -Directory build/research/pull-* | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
node tools/research.mjs replay "$run\fast.json"
node tools/research.mjs export "$run" "$HOME\Downloads\selection.json"
```

也可以直接编辑本次的 `review.json`，将 `split` 设为 `train`、`validation` 或 `test`，把选中项的 `decision` 改为 `include` 并填写 `note`，然后省略导出命令的清单路径。若重复生成同一实验，需要自行确保各次使用同一用途。

JSONL 每段以一行 `take` 开头，包含实验名、版本、初始条件、种子、用途和筛选原因。随后一行 `packet` 对应一次宿主输入，保存原始时间间隔、有序命令、物理子步、显示结果及可选表演。数据保留了引擎行为和人工筛选理由，实际训练还需针对任务定义观测、动作和目标。

## 从已有场景流式导出待筛选样本

`createTransitionStream` 读取同一角色的实际请求和响应。它保留初始条件和上一帧，每次返回一个独立的 `awaken-transition/v1` 对象。下面的 `packets` 依次给出场景请求、可选标记和实际编码的视频帧号。将输出交给现有 JSONL 写入器，或在 Node.js 中用 `pipeline` 写入新文件。

```js
import {createWriteStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {createTransitionStream} from '@awaken-core/pose-solver/research';

async function* rows(scene,init,packets,episode,engine,video){
  const stream=createTransitionStream({episode,engine,init,initial:scene(init),video});
  for await(const {input,videoFrame,mark} of packets){
    const reply=scene(input);
    yield JSON.stringify(stream.step(input,reply,{videoFrame,mark}))+'\n';
  }
}
await pipeline(rows(scene,init,packets,episode,engine,video),
  createWriteStream('candidates.jsonl',{flags:'wx'}));
```

宿主已运行场景时直接传入保存的 `initial` 与每步 `reply`，避免再次推进。每次重置重新建流，指定新的 `episode`。每条记录的 `source` 为 `simulation`，`humanLabel` 为 `false`，`review` 为 `pending`。导出仅供检查轨迹。进入训练集前仍需按片段筛选、分组和复算，沿用上面的完整录制流程。

| 字段 | 含义 |
| --- | --- |
| `index`、`time`、`dt`、`physicsSteps` | 从 0 起的包号、包结束时的累计宿主秒数、输入间隔和物理步数。零时长命令保留。 |
| `init`、`input` | 复用研究录制器的场景字段白名单。命令按原顺序保存，包含动作目标和固定绳长。 |
| `before`、`after` | 两次返回的 `clock` 是物理时钟，`poseTime` 是插值姿态时间。保留状态、世界空间关节位置（米）、角度（弧度）、根位置与速度（米每秒）、抓取和固定点。 |
| `before.pose.wrists`、`after.pose.wrists` | 双腕固定与松开时可选的左右手握持动画权重，取值为 0 到 1。缺失表示未提供，不应当填成零或当成测量到的接触力。肩宽和肩高随 `init.rig` 保存。 |
| `jointVelocity`、`before.support`、`after.support` | 关节速度取两次显示姿态的差分，时间未推进则为 `null`。两侧手掌支撑和撑地权重来自姿态，未提供时为 `null`。脚踝或脚尖不高于各自初始高度加 2 厘米且未报告腾空时，`footNearFloorEstimate` 为真。该估算只适用于平地，不提供受力值。 |
| `actionMask` | 只据包前状态列出可用抓点、自由部位、当前可提拉部位、可解除固定点及部分命令条件。仅适用于包内第一条命令，视线和后续命令仍会影响执行结果。 |
| `video`、`mark` | 视频标识和从 0 起的编码帧号。允许多包对应一帧。没传 `videoFrame` 时为 `null`，不会按帧率补猜。标记供筛选时定位。 |

时间间隔的设计参考 [DeepMimic 动作格式](https://github.com/xbpeng/DeepMimic#motion-data-format)，片段、时间与速度的对应方式参考 [PHC 运动库](https://github.com/ZhengyiLuo/PHC/blob/master/phc/utils/motion_lib_base.py)。这里使用 Engine 自身的坐标和命令，未转换为上述项目的训练输入。

## 用现场输出独立核对接触

录制和回放如果恰好漏掉同一个输入，内部复算仍可能通过。研究阶段应先把未经过滤的场景请求传给独立的 `createScene()`，每包带 `capture:true`，按原顺序保存完整回复。离线调用 `replay(take,{reference})`，其中 `reference` 是这些回复组成的数组，不含初始化。也可把它作为 `datasetRows(take,{decision,split,note,reference})` 的选项，在写出第一条数据前复核。未提供数组时只检查录制内部的一致性。参考数组核对求解和显示，不包括宿主渲染和独立表演器的输出。运行中的角色只求解一次。

录制器和流式导出均保留 `palms` 的掌位、掌背方向，以及 `surfaces` 的骨段、采样编号、接触点、法线、深度、速度、接触面、扫掠与冲击。省略的可选值保持缺失。播放器左右手与被触碰的身体左右侧分别记录。只保存求解器使用的测量值，排除网格、设备标识和渲染引用。头部触摸命令也会保留 `projected`。

流式样本的 `before.palmSupport` 和 `after.palmSupport` 记录引擎报告的接触载荷。未报告时为 `null`。`weight` 是角色重力，`load` 是双手竖直合力与重力之比。`hands` 按玩家左右手记录骨段、法向力、摩擦力、竖直分力（牛顿）、滑动和累计滑移（米）。这些是模拟值。角色自身手部动画权重、脚部接地估算、抓取和固定点另列，不能用其中任何一项替代实际承重。

独立对照与故意删字段的反例见[双手接触录制测试](../pose-solver/test/research-xr.test.mjs)。

在 `core/` 运行 `node examples/research/support-feedback.mjs`，可以比较平稳托举、放低、空中撤手和着地后撤手。示例用录制前的原始场景结果作独立参照，并演示[支撑、主动移重与播放回执](support-feedback.md)的区别。

## 增加实验

参考 [牵手换向脚本](../examples/research/pull-reversal.mjs) 和 [录制测试](../pose-solver/test/research.test.mjs)。新场景可以直接调用以下接口。

- `createRecorder({scenario,engine,init,seed,performance})` 为一个角色建立一段录制。默认使用试验骨架，`init.rig` 可传实测骨长。新角色或重置身体后新建录制。固定的 32 位种子控制可选表演的随机选择。
- `step({dt,commands,...},{mark,presentation})` 接收场景 v1 输入。位置单位为米，时间单位为秒。事件顺序、零时间输入和不足一个物理步的时间都要保留。只传普通数据，勿附加用户身份、密钥或原始媒体。
- 开启 `performance` 后，每个场景包驱动一次表演。可通过 `presentation` 补充毫秒时钟、事件、接触和投影。身体显示帧与注意力由场景提供。`init.performance` 是场景原有的局部接触通道，含义不同。
- `snapshot()` 返回独立的 `awaken-research/v1` 录制。每包的 `samples` 是零到多个 120 Hz 物理步，`display.frame` 是插值显示帧，`acting` 是可选表演输出。统计物理时长时只计 `samples`。
- `replay(take)` 从初始条件重新计算身体和表演，返回首个不一致的包序号和字段路径。精确比较适合同一运行环境下的回归，跨平台浮点差异也可能触发报告。
- `summarize(take)` 汇总状态、抓取模式和事件。`datasetRows(take,review)` 在复算与筛选通过后生成数据行。当前对比页和命令行导出清单专用于这组三段牵手实验。
