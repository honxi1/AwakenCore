# Poser 来源与许可

Copyright (c) 2026 honxi1，历史署名 poser、poserdv。自有代码以 [AGPL-3.0-only](../LICENSE) 提供，保留原有署名和第三方许可。SDK 部分接口的 MIT 许可不扩展到宿主实现。

- Poser Core 从原 Poser 的通用模块抽取，保留姿态、输入、连接及其单元测试。dev.17 调整独立构建路径，复用仓内 nlohmann/json，见 [MIT 许可](../core/licenses/nlohmann-json-3.11.3-MIT.txt)。
- UE4SS 部分来自 honxi1 的通用宿主代码。dev.17 分离逻辑骨骼和宿主属性，新增模拟宿主与鼠标回归。UE4SS 运行环境和游戏均由使用者另行提供。
- 保留[引擎历史来源声明](../core/NOTICE.md)和既有许可。
