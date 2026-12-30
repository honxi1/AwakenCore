# AwakenCore 0.3.0-dev.17 • Third party notices

The following components are incorporated in the runtime. Their respective notices and permission terms accompany this package.

| Component | Use | License text |
|---|---|---|
| [QuickJS-ng v0.18.0](https://github.com/quickjs-ng/quickjs/tree/v0.18.0) | Embedded ECMAScript engine | [MIT](../licenses/sdk/quickjs-ng.txt) |
| [three.js r180](https://github.com/mrdoob/three.js/tree/r180) | Math modules and constants | [MIT](../licenses/three-0.180.0-MIT.txt) |
| [JSON for Modern C++ v3.11.3](https://github.com/nlohmann/json/tree/v3.11.3) | Internal data conversion | [MIT](../licenses/nlohmann-json-3.11.3-MIT.txt) |

The nlohmann/json single header also carries the attribution © 2013–2023 Niels Lohmann. Its release license file is reproduced unchanged.

## Motion reference

The data used in this project was obtained from [mocap.cs.cmu.edu](https://mocap.cs.cmu.edu/). The database was created with funding from NSF EIA-0196217.

The solver uses derived motion measurements for movement and recovery. Do not resell the reference data as motion files, including converted files.

The optional camera helper, camera models and browser inference runtime are outside this SDK. Their distribution terms must be assessed separately.

## Additional notices for bundled components

- QuickJS-ng includes [Unicode tables](../licenses/sdk/unicode-v3.txt). Its [file notices](../licenses/sdk/quickjs-file-notices.txt) include additional credits for the engine and portability helpers.
- The single JSON header carries [additional attributions](../licenses/sdk/json-component-notices.txt) for Hedley, Grisu2, the UTF-8 decoder and Google Abseil, including [Apache License 2.0](../licenses/sdk/Apache-2.0.txt).

## Source history and scope

Copyright (c) 2026 honxi1. The runtime, import library and tools are distributed under [AGPL-3.0-only](../licenses/Endfield-Poser-AGPL-3.0.txt). The SDK interface, example and README listed in `LICENSE` are separately available under [MIT](../licenses/AwakenCore-SDK-MIT.txt). See `SOURCE.md` in the SDK for corresponding source and build instructions.

- The solver derives from npc-runtime `06ee9ff`. The scene demo and fall reference code remain under MIT, as does the shared hand interpolation code from TrialDiag. The [original MIT notice](../licenses/npc-runtime-MIT.txt), copyright (c) 2026 npc-runtime contributors, also covers inherited code within modified files.
- Desktop input, gesture, projection and math headers have historical links to Endfield Poser (AGPL v3), including work credited to poser and poserdv. The performance director originates in AwakenPet.
