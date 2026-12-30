# Poser 通用宿主

[Poser Core](core/README.md) 提供 C++17 的输入、投影、抓取、姿态和连接管理。[UE4SS](adapters/ue4ss/README.md) 提供 Lua 宿主框架和独立鼠标适配头。此目录不含游戏插件安装包、特定角色配置或引擎二进制文件。

从 AwakenCore 仓库根目录构建两部分的离线测试。

~~~sh
cmake -S poser -B build/poser -DCMAKE_BUILD_TYPE=Release
cmake --build build/poser --config Release
cd build/poser
ctest -C Release --output-on-failure
~~~

默认包含四个核心测试与鼠标事件测试。CMake 能找到 lua5.4 或 lua54 时会追加模拟宿主测试，也可通过 `-DLUA54=<解释器路径>` 指定。集成到其他项目时可设置 `POSER_BUILD_TESTS=OFF`。

见[许可和来源](NOTICE.md)。
