# AwakenPerformance 0.3.0-dev.17 · Windows x64 表演模块

AwakenPerformance 是 AwakenCore 引擎的可选模块，与身体求解器共用版本和构建工具。原生宿主可单独加载 `AwakenPerformance.dll`，无需 `AwakenCore.dll`、桌宠、Node.js、WebView 或网络服务。一个角色对应一个 `AP_Handle`。游戏把当前的身体姿势、输入和时间交给模块，收到叠加表演的姿势和表情。宿主负责模型绑定、碰撞、移动和渲染。

如果宿主在表演输出之后还混合了动作，并能从最终显示姿态接管双臂收势，可在中断帧传 `interaction.retireArms: true`。模块会保留已有的面部退场，撤销自己的手臂退场，避免手臂向旧的表演目标回弹。没有保存最终姿态的宿主请省略该布尔字段。

本包提供 DLL、C 示例和 C# 绑定。要用鼠标直接拖动骨架，请改用同版 AwakenCore SDK 的 `bin\AwakenCorePreview.exe`。

## 在解压目录试一次

用 x64 Native Tools Command Prompt 打开 SDK 根目录。

~~~bat
cl /nologo /MT /O2 /std:c11 /D_CRT_SECURE_NO_WARNINGS /Iinclude example.c lib\AwakenPerformance.lib /Fe:bin\example.exe
bin\example.exe examples\waist.json
~~~

`examples/waist.json` 提供一帧站姿和腰侧轻触。成功时输出的 `cue` 为 `touch-waist`。数据由 [基础帧示例](../../examples/performance/frame.mjs) 生成，C 示例直接读取 JSON。连续播放时保持句柄，每帧送入新姿势。后续帧可以省略已经结束的轻触，反应仍会继续。每帧都发原始身体姿势，避免将上一帧表演重复叠加。

## Unity 和 C# 接入

在 Windows x64 Unity 工程中，把 `bin/AwakenPerformance.dll` 放入 `Assets/Plugins/x86_64/`，把 `bindings/AwakenPerformance.cs` 放入 `Assets/Scripts/`。其他 C# 桌面程序把 DLL 放在可执行文件旁并编译同一份绑定源码。绑定使用系统自带的 P/Invoke 和 UTF-8 编解码。

下面的组件接收宿主已经序列化的 JSON。角色启用后保留同一实例，在动画更新流程中调用一次 `Perform`，并读取返回的姿势和权重。需要重置记忆时调用 `actor.Reset()`。

~~~csharp
using Awaken;
using UnityEngine;

public sealed class ActorPerformance : MonoBehaviour
{
    AwakenPerformance actor;
    void OnEnable() { actor = new AwakenPerformance(); }
    public string Perform(string frameJson) { return actor.Step(frameJson); }
    void OnDisable()
    {
        if (actor != null) actor.Dispose();
        actor = null;
    }
}
~~~

`Step` 复制 DLL 借用的输出后返回字符串。同一实例的调用和释放会串行执行，宿主仍需按时间顺序送帧。协议错误保留为含 `error` 的 JSON。无效编码、超长输入或非法 JSON 会抛出 `ArgumentException`，原生运行失败会关闭实例并抛出 `InvalidOperationException`。绑定示例已通过 Windows x64 .NET Framework 的 DLL 联调，Unity 播放器和 IL2CPP 环境需另行验证。

## 每个角色的生命周期

C 和 C++ 宿主引入 `include/awaken_performance.h`，链接 `lib/AwakenPerformance.lib`，将 `bin/AwakenPerformance.dll` 放在程序可加载的位置。也可以按下表的 C 函数签名使用动态加载或 P/Invoke。C# 使用 `IntPtr` 表示句柄和借用的输出指针，长度参数为 `uint`。

| 调用 | 约定 |
| --- | --- |
| `ap_create(AP_ABI)` | ABI 版本为 1。返回新句柄，不支持的版本或创建失败返回空指针 |
| `ap_step(h, utf8, bytes, &out, &out_bytes)` | 按字节输入一个 UTF-8 JSON 对象。最大 65,536 字节，无需尾部 NUL。先检查整数返回值，再读取结果 |
| `ap_destroy(h)` | 释放句柄及借用的数据。可传空指针。销毁后不得再用原句柄 |

- 同一句柄串行调用，避免并发推进或销毁。只传本 DLL 创建的有效句柄。
- 返回 0 时，`out` 指向最多 1 MiB 的 UTF-8 JSON。用 `out_bytes` 读取，在同一实例下一次调用或销毁之前复制。由 DLL 持有内存，调用方不释放。
- 无效的句柄空值、输出参数缺失、越界长度、非法 UTF-8、非法 JSON 或非对象输入返回 `AP_ARGUMENT`（−1）。执行失败返回 `AP_RUNTIME`（−2），销毁并重建该实例。负返回值会将非空的输出参数清零。
- JSON 对象有效但协议不符时，函数返回 0，结果为 `{"v":1,"error":"invalid_request"}`。复位发送 `{"v":1,"op":"reset"}`，成功返回 `{"v":1,"ok":true}`。
- `step`、时间单位和输入字段见 [表演模块协议](../../docs/performance.md)。DLL 不回调游戏函数。把结果交给宿主原有的动画更新流程即可。

## 从源码构建

使用 Python 3.13、Node.js 24、MSVC x64 和 Windows SDK。在引擎根目录执行 `python -B tools/build.py --offline --module performance`。离线构建从 `build/downloads` 读取 `qjs.tgz` 和 `esbuild.tgz`，省略 `--offline` 时会下载缺失的固定版本。脚本校验 SHA-256，生成嵌入字节码，检查 DLL 导出和依赖，解压 SDK、编译 C 示例，再对照 JS 验证双角色独立运行、复位、错误恢复与连续动作。有 .NET Framework x64 编译器时还会运行 C# 联调测试。

通过后生成 `dist/AwakenPerformance-<版本>-win-x64-sdk.zip` 及 `.zip.sha256`，压缩包内有逐文件清单 `SHA256SUMS`。也可在引擎源码目录执行 `python -B tests/native_performance.py 路径\AwakenPerformance.dll` 单独验证原生运行时。

## 第三方组件

运行时内嵌 [QuickJS-ng v0.18.0](https://github.com/quickjs-ng/quickjs/tree/v0.18.0)。SDK 中随附其 MIT 许可 `licenses/quickjs-ng.txt`、[文件级声明](../../licenses/sdk/quickjs-file-notices.txt) 和 [Unicode 许可](../../licenses/sdk/unicode-v3.txt)。[esbuild 0.25.12](https://github.com/evanw/esbuild/tree/v0.25.12) 仅用于构建。SDK 不含角色模型或动捕片段。Copyright (c) 2026 honxi1。本说明、C 接口、C# 绑定及包内协议和示例按 [MIT](../../licenses/AwakenCore-SDK-MIT.txt) 提供。运行库采用 AGPL-3.0-only，范围见 [LICENSE](../../LICENSE)。SDK 内的 `SOURCE.md` 说明如何获取对应源码。[第三方声明](THIRD_PARTY_NOTICES.md)随包提供。
