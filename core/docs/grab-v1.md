# Grab v1

Poser sends one stream per actor. The JSON session accepts packets before a tick
or inside its events array. Preserve order, including a pin and another move in
the same tick. The native solver can omit the envelope on internal events.

- Envelope `v=1`, `type="grab"`. Use positive safe integers for `seq` and
  `id`. Sequence increases across devices. Match a press by mouse flag, id
  and bone. Time `t` is in seconds. Phases are start, move and end.
- Bone order follows interactionPoints. The first five are public, the next
  seven are local, and chest is the final Engine extension. Head and chest
  cannot be lifted or pinned by a grab.
- `target` is an absolute sample in metres. Subtract the press sample before
  applying the inverse start quaternion `source_to_world` (xyzw), then reflect
  Z by default. Native samples may already be relative to a zero start.
  Poser sends `point=[0,0,0]`.
- Engine mouse starts and moves carry explicit boolean `lift`. False disables
  automatic dwell. Legacy streams may omit it. `touchOnly` on start suppresses
  physical pulling. The game adapter handles surface `zone`, `depth` intent
  and stroke feedback using its projected pointer.
- `anchor=pin` on move or end transfers the live solver target to a pin.
  On start it binds an existing pin. Later samples use displacement from
  that binding. End with `unpin` releases it. End with `unpinAll` accepts
  id zero and clears all pins. Independent pin commands remain supported.
- A cancelled end drops the press without creating or moving a pin.
  Camera `stale` moves freeze the target. Optional end fields `pressSeconds`
  and `tap` describe effective hold duration and tap eligibility.

Run `node --test test/poser-wire.test.mjs` in pose-solver. For both endpoints
stage Poser integrations/awaken/*.mjs next to a copy of src/, test/ and
node_modules/ and set CHECK_POSER=1 for the same command.

Copyright (c) 2026 honxi1. This specification is licensed under the [MIT License](../licenses/AwakenCore-SDK-MIT.txt). The implementation has separate terms.
