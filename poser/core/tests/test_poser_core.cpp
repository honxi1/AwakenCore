// Build with only Poser Core's public headers and the JSON dependency.
#include <poser/core/actor_feature_store.h>
#include <poser/core/frame_cadence.h>
#include <poser/core/game_tasks.h>
#include <poser/core/ik_two_bone.h>
#include <poser/core/interaction_freeze.h>
#include <poser/core/pose_file.h>
#include <poser/core/quat_math.h>
#include <poser/core/runtime_lifetime.h>
#include <cstdio>

#define CHECK(c) do { if (!(c)) { std::fprintf(stderr, "line %d: %s\n", __LINE__, #c); return 1; } } while (0)

int main() {
  RuntimeAdmission admission;
  CHECK(admission.enter());
  CHECK(admission.close() && !admission.enter() && admission.active() == 1);
  admission.leave();
  CHECK(admission.closing() && !admission.active());

  poser::FrameCadence clock;
  CHECK(clock.gameDue(1));
  clock.stepped(1.0, 1);
  CHECK(!clock.gameDue(1) && clock.gameDue(2));
  CHECK(!clock.fallbackDue(1.1, 1.0) && clock.fallbackDue(1.3, 1.0));

  poser::ActorFeatureStore<int> actors;
  poser::ActorBinding owner;
  owner.bind("a");
  actors.select("a") = 7;
  CHECK(actors.select("b") == 0 && !owner.release("b"));
  CHECK(owner.owns("a") && actors.select("a") == 7);
  CHECK(owner.release("a") && !owner.release("a"));

  int captures = 0;
  auto capture = [&] { ++captures; return true; };
  interaction_freeze::Lease borrowed, acquired;
  bool frozen = true;
  CHECK(borrowed.begin(frozen, capture) && !borrowed.shouldRelease(true, frozen));
  frozen = false;
  CHECK(acquired.begin(frozen, capture) && frozen && captures == 1);
  CHECK(!acquired.shouldRelease(false, frozen) && acquired.shouldRelease(true, frozen));
  acquired.unfreezing();
  CHECK(!acquired.shouldRelease(true, frozen) && !acquired.begin(frozen, capture));

  poser::GameTasks tasks;
  int ran = 0;
  auto abandoned = tasks.submit([&] { ++ran; });
  CHECK(tasks.cancel(abandoned));
  auto job = tasks.submit([&] { ++ran; });
  tasks.drain();
  CHECK(tasks.wait(job, std::chrono::milliseconds(0)) == poser::GameTasks::State::Completed);
  CHECK(ran == 1);
  tasks.close();
  CHECK(tasks.submit([] {})->state == poser::GameTasks::State::Cancelled);

  Vec3 root{}, elbow{.5f,0,0}, wrist{1,0,0}, target{.7f,.6f,0};
  SolveTwoBone(root, elbow, wrist, target, {0,0,1}, true);
  CHECK(Len(wrist-target) < .001f);
  PoseDoc pose;
  pose.bones.push_back({"wrist", wrist, {0,0,0,1}});
  auto copy = PoseFromJson(PoseToJson(pose));
  CHECK(copy.bones.size() == 1 && copy.bones[0].name == "wrist");
  CHECK(Len(copy.bones[0].pos-wrist) < .001f);
  std::puts("Poser Core: PASS");
  return 0;
}
