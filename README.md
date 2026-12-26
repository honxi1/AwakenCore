# AwakenCore

人形角色的身体求解、抓取交互与表演引擎。宿主提供指针、视角和角色姿态，AwakenCore 返回可用于显示的骨架、表情与接触状态。

本仓目前是私有候选快照，包含 [core](core/README.md)、两个 Windows SDK 的构建源码和合成回放工具。版本为 `0.3.0-dev.15`，沿用场景协议 v1 和 ABI 1。默认步态为 A。

## 运行第一个示例

使用 Node.js 24，在仓库根目录执行以下命令。站姿示例只需源码。

```sh
node core/examples/performance/standalone.mjs
```

进入 `core/` 后安装锁定的依赖。以下命令分别演示牵手、生成三组转向回放，并运行引擎测试。

```sh
cd core
npm ci --prefix pose-solver --ignore-scripts
node examples/compare-pull.mjs
node tools/research.mjs demo
node --test "pose-solver/test/*.test.mjs" "tests/*.test.mjs"
```

| 想做什么 | 入口 |
| --- | --- |
| 接入身体求解，提交抓取和放手事件 | [SDK](core/sdk/README.md) · [Grab v1](core/docs/grab-v1.md) |
| 使用自己的游戏动画，只叠加表演 | [表演协议](core/docs/performance.md) · [C 与 C#](core/sdk/performance/README.md) |
| 判断命中、拖动、固定和轻抚 | [交互接口](core/docs/interaction.md) |
| 比较同一输入的逐帧结果 | [合成轨迹与回放](core/docs/research.md) |
| 构建 Windows x64 SDK | [构建与测试](core/README.md#验证与构建) |

## 兼容性与使用范围

本快照保留 13 个交互点和 19 个轻抚分区。躯干保留普通接触与保护动作，唇部保留几何命中。旧版输入可读取，表演结果可能不同。请用本次源码构建的 SDK 做同版对照，并校验随包的 SHA-256。

## 许可

Copyright (c) 2026 honxi1。本仓库的自有引擎实现、工具、测试及说明（含本页）采用 [AGPL-3.0-only](LICENSE)。指定的 SDK 接口、协议文档和示例可按 MIT 单独使用。运行库采用 AGPL-3.0-only。历史授权、第三方依赖及动作数据各自保留原条款。详见[适用范围](core/LICENSE)、[来源与署名](core/NOTICE.md)和[求解器包声明](core/pose-solver/NOTICE.md)。
