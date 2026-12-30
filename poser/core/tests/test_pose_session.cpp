// No game, transport, window or external motion engine.
#include <poser/core/pose_session.h>
#include <poser/core/joint_pose.h>
#include <poser/core/interaction_freeze.h>
#include <cstdio>

#define CHECK(c) do { if (!(c)) { std::fprintf(stderr, "line %d: %s\n", __LINE__, #c); return 1; } } while (0)

namespace {
constexpr poser::PoseTiming timing{.5,.3};
constexpr poser::JointTolerance tolerance{.0035f,.001f};
const Quat rest = Quat::FromEulerDeg({5,10,0});
const Quat target = Quat::FromEulerDeg({15,50,0});
const Vec3 origin{1,2,3}, offset{0,1,0};

struct Adapter {
  std::string key = "model#1";
  int rig = 7;
  bool frozen = false, writable = true;
  Quat rotation = rest;
  Vec3 position = origin;
  int writes = 0, reads = 0;
  poser::PoseSession session{timing};
  poser::JointPose joint;
  interaction_freeze::Lease freeze;

  std::uint64_t begin() {
    const auto grant = session.begin(key,rig,12,0);
    if (grant) freeze.begin(frozen,[] { return true; });
    return grant;
  }
  bool edit(std::uint64_t grant, double now) {
    if (!session.accepts(key,rig,12,grant) || !writable) return false;
    ++reads;
    session.display(now);
    joint.observe(rotation,tolerance);
    return joint.apply(target,position,origin+offset,session.weight(),tolerance,
        [&](Vec3 p, Quat q) { ++writes; position=p; rotation=q; return true; });
  }
  void finish() {
    if (session.matches(key,rig) && writable) {
      joint.restore(tolerance,
          [&] { return position; }, [&](Vec3 p) { ++writes; position=p; },
          [&] { return rotation; }, [&](Quat q) { ++writes; rotation=q; });
      if (freeze.shouldRelease(true,frozen)) frozen=false;
    }
    joint = {};
    freeze = {};
    session.finish();
  }
};

bool near(float a, float b) { return std::abs(a-b) < .0001f; }
}

int main() {
  Adapter a;
  CHECK(!a.edit(0,0));
  CHECK(!a.session.begin("",7,12,0) && !a.session.begin(a.key,7,0,0));
  const auto first = a.begin();
  CHECK(first && a.frozen && !a.begin());
  CHECK(!a.session.accepts(a.key,7,13,first));
  CHECK(!a.session.displayed() && a.edit(first,.2));
  CHECK(a.session.displayed() && a.session.weight()==0);
  CHECK(a.edit(first,.35) && near(a.session.weight(),.5f));
  CHECK(Quat::Angle(a.rotation,Quat::Slerp(rest,target,.5f)) < .002f);
  CHECK(Len(a.position-(origin+offset*.5f)) < .0001f);
  CHECK(a.edit(first,.6) && Quat::Angle(a.rotation,target) < .002f);
  CHECK(a.session.revoke(.7) && !a.session.revoke(.8));
  CHECK(!a.edit(first,.8) && !a.session.display(.8));
  CHECK(near(a.session.releaseWeight(.85),.5f));
  CHECK(!a.session.releaseComplete(.99) && a.session.releaseComplete(1.01));
  a.finish();
  CHECK(!a.frozen && a.writes==5 && a.reads==3);
  CHECK(Len(a.position-origin)==0 && Quat::Angle(a.rotation,rest) < .002f);
  CHECK(!a.session.active() && !a.session.displayed() && !a.edit(first,1));

  a.frozen = true; // editor already holds the freeze
  const auto second = a.begin();
  CHECK(second && second!=first && !a.edit(first,0));
  CHECK(a.edit(second,0) && a.edit(second,.15));
  CHECK(a.session.revoke(.2) && near(a.session.releaseWeight(.35),.25f));
  a.rotation = {}; // other writer takes rotation only
  a.finish();
  CHECK(a.frozen && a.rotation.w==1 && Len(a.position-origin)==0);

  for (bool switchActor : {false,true}) {
    Adapter b;
    const auto grant = b.begin();
    CHECK(b.edit(grant,0) && b.edit(grant,.4));
    if (switchActor) b.key="model#2"; else ++b.rig;
    CHECK(!b.edit(grant,.5));
    b.finish();
    CHECK(b.reads==2 && b.writes==2 && b.frozen);
    const auto fresh = b.begin();
    CHECK(!b.edit(grant,0) && b.edit(fresh,0));
    b.writable = false;
    CHECK(!b.edit(fresh,.2) && b.writes==3);
  }

  Adapter c;
  const auto grant = c.begin();
  CHECK(!timing.expired(c.session.grantedAt(),.499) && timing.expired(c.session.grantedAt(),.5));
  CHECK(c.session.revoke(.5) && c.session.releaseComplete(.5) && !c.edit(grant,.6));
  c.finish();
  CHECK(!c.frozen && c.writes==0);

  // A game update becomes the new reference. A later position edit survives.
  const auto active = c.begin();
  CHECK(c.edit(active,0) && c.edit(active,.4));
  c.rotation = {};
  CHECK(c.edit(active,.5));
  c.position = {9,8,7};
  c.finish();
  CHECK(c.rotation.w==1 && c.position.x==9);

  poser::JointPose partial;
  partial.observe(rest,tolerance);
  CHECK(!partial.rotate(target,1,[](Quat) { return false; }));
  CHECK(!partial.ownsRotation());
  Quat value;
  CHECK(partial.rotate(target,1,[&](Quat q) { value=q; return true; }));
  CHECK(!partial.ownsPosition() && Quat::Angle(value,target)<.002f);
  int posReads = 0;
  auto restore = [&] {
    partial.restore(tolerance,[&] { ++posReads; return Vec3{}; },[](Vec3) {},
                    [&] { return value; },[&](Quat q) { value=q; });
  };
  restore();
  CHECK(!partial.ownsRotation() && Quat::Angle(value,rest)<.002f);
  value = target;
  restore();
  CHECK(!posReads && Quat::Angle(value,target)<.002f);
  std::puts("Pose session and single-joint adapter: PASS");
  return 0;
}
