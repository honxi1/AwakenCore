// SPDX-FileCopyrightText: 2026 honxi1
// SPDX-License-Identifier: MIT

#ifndef AWAKEN_CORE_API_H
#define AWAKEN_CORE_API_H
#include <stdint.h>
#include <stddef.h>

#if defined(AWAKEN_BUILD)
#define AC_API __declspec(dllexport)
#else
#define AC_API __declspec(dllimport)
#endif
#ifdef __cplusplus
extern "C" {
#endif

#define AC_ABI 1u
#define AC_SDK_VERSION "0.3.0-dev.15"
#define AC_SCENE_MAX_BYTES 65536u
#define AC_SCENE_MAX_REPLY_BYTES 1048576u
#define AC_BONES 21
#define AC_PARTS 13
enum AC_Result { AC_OK=0, AC_ARGUMENT=-1, AC_TIME=-2, AC_RUNTIME=-3 };
enum AC_Part {
    AC_LEFT_HAND=0, AC_RIGHT_HAND, AC_LEFT_SHOULDER, AC_RIGHT_SHOULDER, AC_HIPS,
    AC_HEAD, AC_LEFT_ELBOW, AC_RIGHT_ELBOW, AC_LEFT_KNEE, AC_RIGHT_KNEE,
    AC_LEFT_ANKLE, AC_RIGHT_ANKLE, AC_CHEST
};
enum AC_Flags { AC_HEAD_TRACKED=1, AC_LEFT=2, AC_RIGHT=4, AC_FACING_KNOWN=8, AC_FACING=16,
                AC_LEFT_CLUTCH=32, AC_RIGHT_CLUTCH=64 };
enum AC_Expression { AC_BLINK, AC_SURPRISED, AC_SAD, AC_AA, AC_IH, AC_OU, AC_OH };

#pragma pack(push, 8)
typedef struct AC_Actor AC_Actor;
typedef struct AC_Config {
    float travel_radius; /* metres, default 1.5 */
    float shoulder_slope; /* default 0.125 */
} AC_Config;

typedef struct AC_Palm {
    float x, y, reach, curl; /* mirrored [0,1), depth [-1,1], curl 0=open .5=pause 1=fist */
    uint32_t loss, opened; /* epochs for tracking loss and confirmed open */
} AC_Palm;
typedef struct AC_Vision {
    uint32_t bytes, version; /* 96, 1 */
    uint64_t producer, sequence, captured_ms; /* nonzero, identical packet for repeated sequence */
    uint32_t flags;
    float head_x, head_y, shoulder_width;
    AC_Palm palms[2]; /* left, right */
} AC_Vision;

typedef struct AC_Frame {
    double time_s; /* simulation seconds, strictly increasing */
    uint64_t now_ms; /* same clock as captured_ms for direct input */
    float width, height;
    float view[16], projection[16]; /* column-major, camera looks along -Z */
    float basis[4]; /* normalized XYZW */
    uint32_t joint_mask; /* 1u << AC_Part */
    float joints[AC_PARTS][3]; /* current displayed joint centres, world metres */
} AC_Frame;

typedef struct AC_Cursor {
    float x, y; /* pixels from top left */
    int32_t visible, closed, missing, near_part;
} AC_Cursor;
typedef struct AC_Pose {
    float rotations[AC_BONES][4]; /* local XYZW */
    float root_position[3], root_rotation[4];
    float expressions[7], gaze[2];
    AC_Cursor hands[2];
    int32_t held_part, held_hand; /* -1 when free */
    int32_t rigid, touch, wave;
    float lift_progress, pet;
    char state[48], focus[48];
    float points[AC_PARTS][3]; /* reference body, relative to current hips */
    int32_t offer_part; /* hand offered by the actor, or -1 */
    int32_t floor_mode; /* 0 free, 1 stance, 2 recovery */
    uint32_t planted_mask; /* bit 0 left, bit 1 right, mode 1 only */
    float hip_height, clearance[2], pitch[2]; /* metres, metres, radians, mode 2 only */
} AC_Pose;
/* Host-resolved input. Zero-initialize, set bytes, and use -1 for absent
   notice/touch/invite. Exactly one sample per frame, including idle frames.
   Targets are absolute world metres. Keep the same part until end/cancel.
   Use a separate actor from ac_step/ac_step_camera. */
enum AC_GrabPhase { AC_GRAB_IDLE=0, AC_GRAB_START, AC_GRAB_MOVE, AC_GRAB_END, AC_GRAB_CANCEL };
typedef struct AC_GrabInput {
    uint32_t bytes;
    int32_t phase, part, lift;
    float target[3];
    int32_t notice, touch, invite, pet_active;
    float pet;
    /* Optional normalized open cursor away from joints, for waving only. */
    int32_t free_cursor;
    float x, y;
} AC_GrabInput;
#pragma pack(pop)

/* One actor per independent session. All operations on a handle must be serialized. */
AC_API AC_Actor* ac_create(uint32_t abi, const AC_Config* config); /* NULL config = defaults */
AC_API void ac_destroy(AC_Actor* actor);
AC_API const char* ac_bone_name(const AC_Actor* actor, int32_t index);
AC_API int32_t ac_bone_parent(const AC_Actor* actor, int32_t index); /* root = -1 */
AC_API const char* ac_part_name(int32_t index);
AC_API int32_t ac_step(AC_Actor* actor, const AC_Frame* frame, const AC_Vision* vision,
                       AC_Pose* pose); /* NULL vision = explicitly disconnected */
AC_API int32_t ac_step_camera(AC_Actor* actor, const AC_Frame* frame,
                              const wchar_t* mapping, AC_Pose* pose); /* NULL = default */

/* Does not perform picking, projection of joints, or lift detection.
   Check held_part after every step. Cursor display belongs to the host. */
AC_API int32_t ac_step_grab(AC_Actor* actor, const AC_Frame* frame,
                            const AC_GrabInput* input, AC_Pose* pose);

/* Standalone studio sessions do not share state with actors or other scenes.
   Serialize calls on a handle. Use AC_ABI when creating a new scene.
   Pass a single UTF-8 JSON object, without a terminator or line ending.
   On AC_OK the DLL owns the returned bytes until the next step or destroy.
   Byte counts exclude the trailing NUL. Input limit is AC_SCENE_MAX_BYTES.
   A response may include captured substeps, up to AC_SCENE_MAX_REPLY_BYTES.
   A protocol error is a JSON reply. AC_ARGUMENT rejects a malformed envelope.
   After AC_RUNTIME destroy the handle and create a new scene. */
typedef struct AC_Scene AC_Scene;
AC_API AC_Scene* ac_scene_create(uint32_t abi);
AC_API int32_t ac_scene_step(AC_Scene* scene, const char* utf8, uint32_t bytes,
                             const char** response, uint32_t* response_bytes);
AC_API void ac_scene_destroy(AC_Scene* scene);
#ifdef __cplusplus
}
#endif
#endif
