# AwakenCore Engine 许可与署名

Copyright (c) 2026 honxi1

[LICENSE](LICENSE) 列出自有实现和单独授权的材料。旧版本已授予的许可继续有效。

| 范围 | 许可及来源 |
| --- | --- |
| 求解、协议处理、交互、表演、原生运行库、内部头文件、工具、测试及其余自有材料 | [AGPL-3.0-only](licenses/Endfield-Poser-AGPL-3.0.txt)。包括原有的空间坐标契约测试和表演原生对照测试。 |
| 指定 C 接口、C# 绑定、SDK 用法、Grab v1 和表演协议、指定示例 | [MIT](licenses/AwakenCore-SDK-MIT.txt)。保留原作者及许可全文。运行库另按 AGPL-3.0-only 提供。 |
| 历史代码和动作数据 | 保留各自原许可和署名。单独使用求解器时参见[包内声明](pose-solver/NOTICE.md)。 |

## 历史来源

- 求解器经 AwakenCore 0.2.0 `9214f0c` 迁入。早期版本来自 npc-runtime 06ee9ff，按 [原 MIT 声明](licenses/npc-runtime-MIT.txt) 保留 npc-runtime contributors 的权利。[场景示例](pose-solver/src/scene/demo.mjs)和[起身参考代码](pose-solver/src/motion/fall-reference.mjs)沿用 MIT。命令行入口与其余混合来源文件保留旧版声明，自有增量采用 AGPL-3.0-only。
- [手势补间](shared/hand-tween.mjs)沿用 TrialDiag `web/hand-tween.mjs` 的 MIT。该项目与 npc-runtime 署名及许可全文一致，共用[原始声明](licenses/npc-runtime-MIT.txt)。
- cpp-core 的桌面输入、手势、抓取、投影、数学和相关测试与 Endfield Poser 有历史联系。原项目按 [AGPL v3](licenses/Endfield-Poser-AGPL-3.0.txt) 发布。名单中的公共接口许可不覆盖这些头文件。核心 DLL 使用其中七个头文件。现有自有实现与测试使用 AGPL-3.0-only，保留旧署名 poser 和 poserdv 的历史记录。
- 表演模块含由 AwakenPet 587d202 迁入的历史实现。三维适配器中的动作数据保留 [ACCAD、Ian Mason 与 Quaternius 等来源及修改记录](pose-solver/src/three-adapter/MOTION_NOTICES.md)。
- [核心 SDK 声明](sdk/THIRD_PARTY_NOTICES.md)与[表演 SDK 声明](sdk/performance/THIRD_PARTY_NOTICES.md)各随相应构建产物提供。独立安装的依赖和模型采用各自的许可。

## 动作参考与回放

跌倒、缓冲与起身参考 [CMU Graphics Lab Motion Capture Database](https://mocap.cs.cmu.edu/) 第 90、140 组样本。随源码保留派生测量和插值曲线。历史测量脚本与说明位于 npc-runtime `565c2b3` 的 `tools/cmu/measure.py` 和 `docs/fall-recovery.md`。保留数据来源和致谢。CMU 允许将数据用于产品，禁止直接转售数据或其格式转换版本。合成回放使用引擎生成的轨迹。

> The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.

2026-12-26 调整交互选择、表演输出和回放测试，并明确自有实现与 SDK 的授权范围。分发三维适配数据时请一并保留[七段动作的素材来源、帧段及修改说明](pose-solver/src/three-adapter/MOTION_NOTICES.md)。
