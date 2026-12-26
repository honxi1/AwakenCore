# AwakenCore Engine 许可与署名

Copyright (c) 2026 honxi1

以 [LICENSE](LICENSE) 的路径清单为准。指定接口、示例和两份测试沿用原有授权。

| 范围 | 授权及来源 |
| --- | --- |
| C 接口、C# 绑定、Grab v1 和表演协议、SDK 用法、指定示例 | [MIT](licenses/AwakenCore-SDK-MIT.txt)。复制时保留作者及许可全文。 |
| 空间坐标契约测试和表演模块原生对照测试 | [AGPL-3.0-only](licenses/Endfield-Poser-AGPL-3.0.txt)。坐标用例与 Poser 的同名文件同步。测试依赖的实现另行核对。 |
| 求解器、原生实现、构建工具、未列出的示例、库和运行程序 | 自有且未另行授权的部分保留权利。内部包 pose-solver 的 UNLICENSED 标记不改变已授权文件的条款。 |

## 历史来源

- 求解器经 AwakenCore 0.2.0 `9214f0c` 迁入。早期版本来自 npc-runtime 06ee9ff，按 [原 MIT 声明](licenses/npc-runtime-MIT.txt) 保留 npc-runtime contributors 的权利。现版有重构和增量。
- cpp-core 的桌面输入、手势、抓取、投影、数学和相关测试与 Endfield Poser 有历史联系。原项目按 [AGPL v3](licenses/Endfield-Poser-AGPL-3.0.txt) 发布。名单中的公共接口许可不覆盖这些头文件。核心 DLL 使用其中七个头文件。权利人已确认自有部分的来源，包括旧署名 poser 和 poserdv。它们当前按 [LICENSE](LICENSE) 所列范围处理。
- 表演模块含由 AwakenPet 587d202 迁入的历史实现。三维适配器中的动作数据保留 [ACCAD、Ian Mason 与 Quaternius 等来源及修改记录](pose-solver/src/three-adapter/MOTION_NOTICES.md)。
- [核心 SDK 声明](sdk/THIRD_PARTY_NOTICES.md)与[表演 SDK 声明](sdk/performance/THIRD_PARTY_NOTICES.md)各随相应构建产物提供。独立安装的依赖和模型采用各自的许可。

## 动作参考与回放

跌倒、缓冲与起身参考 [CMU Graphics Lab Motion Capture Database](https://mocap.cs.cmu.edu/) 第 90、140 组样本。随源码保留派生测量和插值曲线。历史测量脚本与说明位于 npc-runtime `565c2b3` 的 `tools/cmu/measure.py` 和 `docs/fall-recovery.md`。合成回放使用引擎生成的轨迹。

> The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.

本次快照于 2026-12-26 调整交互选择、表演输出和回放测试。授权范围未扩大。分发三维适配数据时请一并保留[七段动作的素材来源、帧段及修改说明](pose-solver/src/three-adapter/MOTION_NOTICES.md)。
