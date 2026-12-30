# 支撑变化和表演回传

这一组 JavaScript 接口可单独启用。没有对话、播放器和角色模型也能运行。在 `core/` 安装求解器依赖后运行以下示例。

```powershell
node examples/research/support-feedback.mjs
```

[示例](../examples/research/support-feedback.mjs)让角色在说同一句话时经历四种支撑。双掌保持、平稳放低、接近地面后撤手时，模拟播放器确认了整句。空中撤去一手时，它只确认了「这里风景」。字数来自示例里的播放回执，设备不同可能得到不同的前缀。测试使用合成接触和水平地面。

## 只读身体

从 `@awaken-core/pose-solver/interaction` 导入 `createBodyObserver`，传入这一角色的场景初始化结果。每次成功求解后，调用一次 `observer.step(request, reply, host)`。`host.tracking.left` 和 `right` 分别表示访客的手是否仍可追踪。可见用 `true`，中断用 `false`，不知道就省略。失焦传 `host.focused = false`。

- `now` 描述当前状态。`count` 统计实际承重超过体重 4% 的手。`nearFloor` 结合初始踝点或脚趾高度和场景腾空标记估算。改变地面或重置场景时也要重建观察器。
- `motion` 在本地保留同一支撑处与骨盆各自的下降量。`relative` 为骨盆下降量减去该处的下降量，单位为米。没有共同参照点时为 `null`。只比较两个高度会误把平稳放低当成突然失力。
- `event` 合并同一段经历。`edge` 只在改变时报告，例如 `lowered`、`disturbed`、`recovered` 或 `endedNearFloor`。某次追踪中断可以和身体受扰同时发生。`source` 只说明手是否仍被追踪，无法推断访客的用意。

只需要观察时，到这里即可。下一节的角色实例已自带同一个观察器。

## 让角色尝试动作并回报结果

把初始化结果传给 `createEmbodiedPerformance(first)`。每个角色单独保留自己的 `role` 和[交互会话](interaction.md) `session`。换手、换指和下一轮说话都复用这两个实例，这样能接续上一帧的表情和姿态。下例省略交互层自己的初始化、时钟和事件收集步骤。

```js
import {createEmbodiedPerformance} from '@awaken-core/pose-solver/interaction';
const role = createEmbodiedPerformance(first);

function tick(input, previous, host) {
  session.prepare(input, previous);
  const request = role.prepare(input, host);
  const reply = solve(request);
  if (reply.error) throw new Error(reply.error);
  const beat = role.step(request, reply, host);
  if (beat.stop) player.requestStop(beat.stop);
  const layer = session.present(reply, request);
  const shown = {...layer, acted:role.present(layer.acted)};
  return {reply, shown, beat};
}
```

`host.partner` 是与场景同一坐标系下的目标位置，单位为米。`prepare` 返回的是本次唯一要送入场景的请求。同一对象也要交给 `step`。若宿主经进程传输，在发出端保留该对象即可。将 `shown` 交给最终渲染适配器。头部追踪、抓腕和固定仍由原有层掌握。若还需知道网格实际显示了什么，单独从适配器回读骨骼。

使用 `@awaken-core/pose-solver/three-adapter` 的 `createPresentation` 时，保留整层 `shown`。先调 `renderer.restore(shown)`，宿主用 `shown.acted.pose` 更新基础骨架，再调用 `renderer.apply(shown)`。只传 `shown.acted` 会缺少同帧的 `sample`、面颊和手臂信息。

界面刷新时读取 `role.feedback()` 和最近一次的 `reply` 即可。反馈返回独立拷贝。不要为查询而步进场景。`dt:0` 的命令包仍会更新接触，省略掌心或表面测量会释放相应的支撑。也不要在追踪丢失后重复旧接触。

| 接口 | 约定 |
| --- | --- |
| `begin()` | 开始新一轮并返回本地票据。与播放器一起取消上一轮。切换角色或场景时停止原播放器并调用 `close()` |
| `accept(ticket, {text, intent})` | 同一轮只接受一次。检查返回值，旧票据、失焦、支撑经历已变或超时的回答可能被拒绝 |
| `playback(ticket, {started:true})` | 输出设备已开始播放。没有对齐信息时 `speech.known` 为 `false`，不会猜测说到了哪里 |
| `playback(ticket, {count})` | 已确认的连续前缀长度。按 Unicode 码点计数，使用 `[...prefix].length`。终止时附带 `interrupted:true` 或整句长度和 `done:true` |
| `beat.stop` | 请求对应播放器停止一次。等待设备实际回执后再读前缀。尚未开播的请求可直接取消 |
| `cancel(ticket)` | 使这一轮失效。播放器也应由宿主同步取消。回执与票据一一对应 |
| `feedback()` | 取当前支撑、经历、动作尝试和已确认台词。关闭后返回 `null` |

意图示例为 `{target:'partner', goal:'closer', expression:'composed'}`。可选目标为 `partner`、`self`，愿望为 `closer`、`space`、`stay`，表达为 `composed` 或 `open`。自定义词汇可用同步的本地 `resolveIntent` 映射到已有选项。未识别的愿望保留不可执行结果。不要把文本当作命令，也不要同时交付 `action` 和 `intent`。

稳定的双手支撑才允许小幅主动移重。`beat.control.requested` 表示请求，`applied` 表示本次末个物理子步采用的方向。`attempt.result` 区分等待、不可用、已前进、达到、停止和中断。角色和支撑一起平移不能当作她主动靠近。停用这个实例后，原场景可独立运行。研究用的可选 `tune` 只允许为本次动作建议幅度及三个时间参数，求解器仍限制力矩。示例不加载任何训练权重。

### 暂停、撤手和切换动作

如果角色说话时发生支撑突变，`step` 会发出一次 `stop`。只有同一票据的播放器确认 `interrupted`，`feedback().speech` 才会附上 `stopContext`。其中 `kind` 为 `disturbed`，`affected` 和 `source` 保留请求停播那一刻的身体侧与追踪状态。`sameEvent` 表示该次突变是否仍是 `feedback().event` 描述的那一次。即使先后两次都发生在左边，也能区分它们。新台词被接收后清空这份关联。

中断回执可能晚到。以播放器确认的前缀为准，`known: false` 时不能推断具体字数。自然播完、尚未开口、手动取消和失焦都不能据此补写停播原因。

两侧先后离开可以属于同一次失稳。`event.affected` 用角色自身的左右侧，`now.count` 只数此刻承重的手。另一只手仍在贴着、因身体滑开而卸载时，不据此改写最初失稳的一侧。相反，若另一侧也确实撤开，回传会在同一个事件更新范围与追踪状态。尚未交付的回复需要重新核对，已交付的台词至多收到一次停止请求。

`step` 可以在只读模式下继续运行。角色的等待时限按场景时钟计算。首次主动移重前最多等待 0.72 秒，已开始后若连续 0.32 秒没有控制，旧请求也会退场。过时的愿望不会在下一次被托起时才生效。已有部分进展按实际结果保留。真实播放进度也按各轮分开，只有同一票据的 `playback` 返回 `true` 时才转给对话历史。

在每个需要显示的物理帧，用当前的 `acted` 计算一次 `role.present(acted)`，双眼共用其输出。重复读取同一帧不会多推进一次时间。新问题、取消、挥手和点头会让上一帧实际画出的手臂旋转在 0.16 秒内退出。抓取、固定、保护、失焦或追踪中断优先。不要把渲染结果回写到下一帧的求解输入。

整场暂停时，停止播放器并清掉宿主的接触缓存。给 `session.handle({type:'suspend', now})` 传入交互时钟的毫秒数，让表现层释放触点。在同一帧的 `host` 中传 `focused:false`，让角色作废这一轮票据。需要通过场景传输暂停时还可以发送 `['suspend']`。只取消某个动作时，其他层的状态会按各自的规则继续。

## 验证与记录

示例先用原始请求运行场景，再用独立录制器验证 `replay(take, {reference})`。原始参照在录制器筛选字段前取得，开启 `capture:true`。这一步是离线审计，不在渲染循环再求解一次。[录制指南](research.md)说明输入与承重字段。

需要对照表演时分别保留请求前的意图、`beat.control`、外力与手掌测量、`reply.frame` 以及最终显示。对话侧仅按双方支持的能力挑选必要语义，避免传递设备编号、完整骨架、播放器资源和凭据。示例不调用外部服务。

相关测试见[支撑与主动移重](../pose-solver/test/balance-intent.test.mjs)、[反馈与回执](../pose-solver/test/embodied-performance.test.mjs)和[原始回放对照](../pose-solver/test/research-xr.test.mjs)。
