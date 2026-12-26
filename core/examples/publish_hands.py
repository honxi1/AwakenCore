"""Publish browser hand positions to the AwakenCore Vision v1 mapping."""
import argparse
import ctypes
from ctypes import wintypes
import json
import math
from contextlib import ExitStack
from time import time_ns
import secrets
import struct
import sys

NAME = r"Local\AwakenCore.Vision.v1"
PACKET = struct.Struct("<IIQQQIfff4fII4fII")
HEAD, LEFT, RIGHT = 1, 2, 4
LEFT_CLUTCH, RIGHT_CLUTCH = 32, 64
CLUTCH_KEYS = {"alt": 0x12, "shift": 0x10, "ctrl": 0x11, "space": 0x20, "off": 0}


def _create_key_checker():
    if sys.platform != "win32":
        return lambda _vk: False
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    user32.GetAsyncKeyState.argtypes = (ctypes.c_int,)
    user32.GetAsyncKeyState.restype = ctypes.c_short
    return lambda vk: bool(vk and (user32.GetAsyncKeyState(vk) & 0x8000))


_is_key_down = _create_key_checker()


def _clamp_coord(v):
    return max(0.0, min(0.9999, float(v)))


def _clamp_curl(v):
    c = max(0.0, min(1.0, float(v)))
    # 0.5 is reserved on the wire for paused / bridged frames.
    if abs(c - 0.5) < 1e-7:
        return 0.5000001
    return c


class _HandSlot:
    def __init__(self):
        self.loss_epoch = 0
        self.open_epoch = 0
        self.reset_clutch()
        self.clear()

    def reset_clutch(self):
        self.offset_x = 0.0
        self.offset_y = 0.0
        self.clutch_anchor = None
        self.absent_since = None

    def clear(self):
        self.last = None
        self.sample_at = -10**9
        self.observed_at = -10**9
        self.closed = False
        self.opening_at = None


class GameHandBridge:
    def __init__(
        self,
        open_th=0.35,
        close_th=0.65,
        open_confirm_ms=120,
        drop_bridge_ms=1000,
        free_bridge_ms=160,
        offset_reset_ms=4000,
    ):
        self.open_th = open_th
        self.close_th = close_th
        self.open_confirm_ms = open_confirm_ms
        self.drop_bridge_ms = min(1000, drop_bridge_ms)
        self.free_bridge_ms = free_bridge_ms
        self.offset_reset_ms = offset_reset_ms
        self.producer = secrets.randbits(64) or 1
        self.seq = 0
        self.slots = (_HandSlot(), _HandSlot())

    def reset_offsets(self):
        for slot in self.slots:
            slot.reset_clutch()

    def _paused(self, slot):
        lx, ly, lreach, _ = slot.last
        return True, (lx, ly, lreach, 0.5, slot.loss_epoch, slot.open_epoch)

    def _step_slot(self, slot, h, at, clutch=False):
        slot.clutched = False
        no_arm = isinstance(h, dict) and bool(h.get("noArm"))
        valid = (
            isinstance(h, dict)
            and not no_arm
            and all(
                isinstance(h.get(k), (int, float))
                and not isinstance(h.get(k), bool)
                and math.isfinite(h.get(k))
                for k in ("x", "y", "curl")
            )
        )
        # Only camera observations can refresh a hold. The clutch key, a
        # missing-hand packet and a frozen preview are not observations.
        gap = at - slot.observed_at
        limit = self.drop_bridge_ms if slot.closed else self.free_bridge_ms
        if slot.last is not None and not 0 <= gap <= min(limit, self.offset_reset_ms):
            slot.loss_epoch = (slot.loss_epoch + 1) & 0xFFFFFFFF
            slot.absent_since = slot.observed_at
            slot.clutch_anchor = None
            slot.clear()
        if not valid and slot.absent_since is None:
            slot.absent_since = at
        if slot.absent_since is not None and at - slot.absent_since >= self.offset_reset_ms:
            slot.reset_clutch()
        if not 0 <= at - slot.sample_at <= 250:
            slot.opening_at = None
        slot.sample_at = at

        if not valid:
            if no_arm and h.get("spread") is True and slot.closed:
                if slot.opening_at is None:
                    slot.opening_at = at
                elif at - slot.opening_at >= self.open_confirm_ms:
                    slot.open_epoch = (slot.open_epoch + 1) & 0xFFFFFFFF
                    slot.clear()
                    slot.clutch_anchor = None
                    slot.absent_since = at
            else:
                slot.opening_at = None
            if slot.last is not None:
                return self._paused(slot)
            return False, (0.0, 0.0, 0.0, 0.0, slot.loss_epoch, slot.open_epoch)

        if clutch and slot.last is not None:
            slot.clutch_anchor = slot.last[:2]
            slot.clutched = True
            slot.observed_at = at
            slot.opening_at = None
            slot.absent_since = None
            return self._paused(slot)

        rx = _clamp_coord(h["x"])
        ry = _clamp_coord(h["y"])
        if slot.clutch_anchor is not None:
            ax, ay = slot.clutch_anchor
            slot.offset_x = ax - rx
            slot.offset_y = ay - ry
            slot.clutch_anchor = None

        x = _clamp_coord(rx + slot.offset_x)
        y = _clamp_coord(ry + slot.offset_y)
        curl = _clamp_curl(h["curl"])
        # A partially extended hand is not a spread palm. A legacy source
        # that has no spread information can still rely on curl alone.
        if curl <= self.open_th and h.get("spread") is False:
            curl = _clamp_curl(0.5)
        slot.observed_at = at
        slot.absent_since = None

        if slot.closed and curl <= self.open_th:
            if slot.opening_at is None or at < slot.opening_at:
                slot.opening_at = at
            if at - slot.opening_at < self.open_confirm_ms and slot.last is not None:
                return self._paused(slot)
            slot.open_epoch = (slot.open_epoch + 1) & 0xFFFFFFFF
            slot.closed = False
            slot.opening_at = None
            slot.last = (x, y, 0.0, curl)
            return True, (x, y, 0.0, curl, slot.loss_epoch, slot.open_epoch)

        slot.opening_at = None
        if curl >= self.close_th:
            slot.closed = True
        slot.last = (x, y, 0.0, curl)
        return True, (x, y, 0.0, curl, slot.loss_epoch, slot.open_epoch)

    def step(self, hands, at, head=None, clutch=False):
        if not isinstance(hands, (list, tuple)) or len(hands) != 2:
            hands = (None, None)
        flags = 0
        hx, hy, span = 0.0, 0.0, 0.0
        if isinstance(head, dict):
            x, y, size = head.get("x"), head.get("y"), head.get("size")
            if (
                all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in (x, y, size))
                and 0.0 <= x <= 1.0
                and 0.0 <= y <= 1.0
                and 0.06 <= size <= 1.0
            ):
                flags |= HEAD
                hx, hy, span = float(x), float(y), float(size)

        values = []
        for slot, h, bit, clutch_bit in zip(self.slots, hands, (LEFT, RIGHT), (LEFT_CLUTCH, RIGHT_CLUTCH)):
            valid, hand_vals = self._step_slot(slot, h, at, clutch=clutch)
            if valid:
                flags |= bit
                if slot.clutched:
                    flags |= clutch_bit
            values.extend(hand_vals)

        self.seq += 1
        return PACKET.pack(
            PACKET.size,
            1,
            self.producer,
            self.seq,
            int(at),
            flags,
            hx,
            hy,
            span,
            *values,
        )


class Publisher:
    """Single-writer page-file mapping, scoped to the interactive session."""

    def __init__(self, name=NAME):
        if not name.startswith("Local\\") or not name[6:] or "\\" in name[6:] or "\0" in name:
            raise ValueError("Expected a Local\\ mapping name")
        dll = ctypes.WinDLL("kernel32", use_last_error=True)
        handle, word, address = wintypes.HANDLE, wintypes.DWORD, wintypes.LPVOID

        def api(symbol, result, *args):
            signature = ctypes.WINFUNCTYPE(result, *args, use_last_error=True)
            return signature((symbol, dll))

        def checked(value):
            if not value:
                raise ctypes.WinError(ctypes.get_last_error())
            return value

        mutex = api("CreateMutexW", handle, address, wintypes.BOOL, wintypes.LPCWSTR)
        create = api("CreateFileMappingW", handle, handle, address, word, word, word, wintypes.LPCWSTR)
        view = api("MapViewOfFile", address, handle, word, word, word, ctypes.c_size_t)
        unmap = api("UnmapViewOfFile", wintypes.BOOL, address)
        close = api("CloseHandle", wintypes.BOOL, handle)
        self._wait = api("WaitForSingleObject", word, handle, word)
        self._unlock = api("ReleaseMutex", wintypes.BOOL, handle)
        self.now = api("GetTickCount64", ctypes.c_uint64)
        # Release the lease last, including on partial initialization failure.
        with ExitStack() as resources:
            ctypes.set_last_error(0)
            lease = checked(mutex(None, False, name + ".writer"))
            existing = ctypes.get_last_error() == 183  # ERROR_ALREADY_EXISTS
            resources.callback(close, lease)
            if existing:
                raise RuntimeError("A Vision publisher already owns the mapping")
            self._guard = checked(mutex(None, False, name + ".lock"))
            resources.callback(close, self._guard)
            page_readwrite, file_map_write = 4, 2
            page = checked(create(handle(-1), None, page_readwrite, 0, PACKET.size, name))
            resources.callback(close, page)
            self._dest = checked(view(page, file_map_write, 0, 0, PACKET.size))
            resources.callback(unmap, self._dest)
            self._resources = resources.pop_all()

    def write(self, packet):
        if not self._dest:
            raise RuntimeError("Vision publisher is closed")
        if not isinstance(packet, bytes) or len(packet) != PACKET.size:
            raise ValueError("Expected a 96-byte vision packet")
        # Drop a busy frame rather than queueing motion behind a slow reader.
        status = self._wait(self._guard, 0)
        if status == 258:  # WAIT_TIMEOUT
            return False
        if status not in (0, 0x80):  # WAIT_OBJECT_0, WAIT_ABANDONED
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            ctypes.memmove(self._dest, packet, PACKET.size)
        finally:
            if not self._unlock(self._guard):
                raise ctypes.WinError(ctypes.get_last_error())
        return True

    def close(self):
        self._dest = None
        self._resources.close()


def capture_tick(msg, now, wall_ms):
    """Translate browser capture time to the receiver's uptime timebase."""
    captured = msg.get("capturedAt", wall_ms)
    if type(captured) is not int:
        return None
    age = wall_ms - captured
    return now - age if 0 <= age <= 250 and age < now else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--name", default=NAME, help="Windows shared memory mapping name")
    args = parser.parse_args()
    if sys.platform != "win32":
        parser.error("Windows is required")

    try:
        pub = Publisher(args.name)
    except Exception as exc:
        print(f"ERROR:{exc}", file=sys.stderr, flush=True)
        sys.exit(2)

    bridge = GameHandBridge()
    previous = 0
    clutch_vk = CLUTCH_KEYS["alt"]
    try:
        pub.write(bridge.step([None, None], pub.now()))
        print("READY", flush=True)
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            if not isinstance(msg, dict):
                continue
            if "clutchKey" in msg:
                clutch_vk = CLUTCH_KEYS.get(str(msg["clutchKey"]).lower(), CLUTCH_KEYS["alt"])
            if msg.get("resetHands"):
                bridge = GameHandBridge()
                previous = pub.now()
                pub.write(bridge.step([None, None], previous))
            if msg.get("resetOffset"):
                bridge.reset_offsets()
            if "hands" in msg or "head" in msg:
                tick = capture_tick(msg, pub.now(), time_ns() // 1_000_000)
                if tick is None or tick <= previous:
                    continue
                previous = tick
                pub.write(
                    bridge.step(
                        msg.get("hands"),
                        tick,
                        msg.get("head"),
                        clutch=_is_key_down(clutch_vk),
                    )
                )
    except (KeyboardInterrupt, BrokenPipeError):
        pass
    finally:
        try:
            pub.write(GameHandBridge().step([None, None], pub.now()))
        except Exception:
            pass
        pub.close()


if __name__ == "__main__":
    main()
