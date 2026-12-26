#pragma once
#include "math/quat_math.h"
#include <array>
#include <atomic>
#include <cstdint>

namespace interaction::grab {
// Keep the original five public slots. All other slots are local extensions.
enum class Part {
  LeftHand, RightHand, LeftShoulder, RightShoulder, Hips,
  Head, LeftElbow, RightElbow, LeftKnee, RightKnee, LeftAnkle, RightAnkle, Chest
};
inline constexpr int HandleCount(bool local) {
  return int(local ? Part::Chest : Part::Hips)+1;
}
inline constexpr bool Supports(Part part,bool local) {
  return int(part)>=0 && int(part)<HandleCount(local);
}
inline constexpr bool Liftable(Part part) {
  return Supports(part,true) && part!=Part::Head && part!=Part::Chest;
}
inline const char *Name(Part part) {
  switch (part) {
    case Part::LeftHand: return "leftHand";
    case Part::RightHand: return "rightHand";
    case Part::LeftShoulder: return "leftShoulder";
    case Part::RightShoulder: return "rightShoulder";
    case Part::Hips: return "hips";
    case Part::Chest: return "chest";
    case Part::Head: return "head";
    case Part::LeftElbow: return "leftElbow";
    case Part::RightElbow: return "rightElbow";
    case Part::LeftKnee: return "leftKnee";
    case Part::RightKnee: return "rightKnee";
    case Part::LeftAnkle: return "leftAnkle";
    case Part::RightAnkle: return "rightAnkle";
  }
  return "";
}
enum class Phase { Start, Move, End };
struct Event {
  uint64_t grant = 0, id = 0;
  Part part = Part::Hips;
  Phase phase = Phase::Start;
  Vec3 target{};
  Quat basis{};
  double at = 0;
  bool cancelled = false;
  bool lift = false;
  bool stale = false;
  // On a normal release, exclude the camera's open confirmation interval.
  double pressSeconds = -1;
  bool tap = true;
};
// Single producer and consumer. Preserve short
// clicks between network ticks. Overflow cancels rather than leaving a grip.
class Queue {
  static constexpr unsigned size = 64;
  std::array<Event,size> events_{};
  std::atomic<unsigned> head_{0}, tail_{0};
  std::atomic<bool> lost_{false};
public:
  bool push(const Event &event) {
    const auto tail = tail_.load(std::memory_order_relaxed);
    if (tail-head_.load(std::memory_order_acquire) >= size) {
      lost_.store(true);
      return false;
    }
    events_[tail % size] = event;
    tail_.store(tail+1,std::memory_order_release);
    return true;
  }
  bool pop(Event &event) {
    const auto head = head_.load(std::memory_order_relaxed);
    if (head==tail_.load(std::memory_order_acquire)) return false;
    event = events_[head % size];
    head_.store(head+1,std::memory_order_release);
    return true;
  }
  bool discardLost() {
    if (!lost_.exchange(false)) return false;
    head_.store(tail_.load(std::memory_order_acquire),std::memory_order_release);
    return true;
  }
};
} // namespace interaction::grab
