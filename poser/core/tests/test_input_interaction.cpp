#include <poser/core/input_stream.h>
#include <poser/core/grab_projection.h>
#include <poser/core/movement_lease.h>
#include <poser/core/pointer_hold.h>
#include <poser/core/screen_hands.h>
#include <poser/core/surface_picker.h>
#include <poser/core/tracked_grab.h>
#include <cstdio>
#include <optional>
#include <vector>

#define CHECK(c) do { if (!(c)) { std::fprintf(stderr,"line %d: %s\n",__LINE__,#c); return 1; } } while (0)

namespace {
using namespace poser::input;
enum class Joint { A, B };
using Event=GrabEvent<Joint>;
struct Backend {
  bool alive=true, available=true, fail=false;
  bool values[2]{true,false};
  int writes=0;
  bool valid() const { return alive; }
  bool present(std::size_t i) const { return !i || available; }
  bool desired(std::size_t i) const { return i==1; }
  bool read(std::size_t i,bool &value) const { value=values[i]; return true; }
  bool write(std::size_t i,bool value) {
    values[i]=value;
    ++writes;
    return !(fail && i==1 && value);
  }
};
struct Scene {
  poser::projection::Camera camera;
  std::optional<Vec3> joints[2]{};
  Quat basis{};
  std::uint64_t grant=1,ms=1000;
  double now=1;
};
struct Vision {
  struct Palm { float x=.5f,y=.5f,reach=0,curl=0; unsigned loss=0,opened=0; };
  Palm palms[2]{};
  unsigned producer=1,seq=1,atMs=1000;
  bool fresh(std::uint64_t now) const { return now>=atMs && now-atMs<=250; }
  bool tracked(int i) const { return i==0; }
};
}

int main() {
  InputQueue<Event,4> queue;
  InputStream<Event> stream;
  std::vector<Event> sent;
  std::uint64_t lastSeq=0;
  auto sink=[&](Event e) { sent.push_back(e);return true; };
  auto emit=[&](Event e,std::uint64_t seq,double) { return seq==++lastSeq && sink(e); };
  auto pump=[&](double now,std::uint64_t grant=1) {
    return stream.pump(queue,grant,now,true,[](Joint){return true;},emit,[](double){return true;});
  };
  Event e{1,1,Joint::A,Phase::Start,{},{},1};
  e.device=8;
  CHECK(queue.push(e) && pump(1));
  e.phase=Phase::End;
  e.device=9;
  CHECK(queue.push(e) && pump(1.01) && sent.size()==1);
  e.device=8;
  e.phase=Phase::Move;
  e.anchor=Anchor::Pin;
  CHECK(queue.push(e));
  e.target.x=2;
  CHECK(queue.push(e) && pump(1.02));
  CHECK(sent.size()==3 && sent[1].target.x==0 && sent[2].target.x==2);
  for(int i=0;i<4;++i) CHECK(queue.push(e));
  CHECK(!queue.push(e) && pump(1.04) && sent.size()==4 && sent.back().cancelled);
  CHECK(pump(1.06) && sent.size()==4);
  e.phase=Phase::Start;
  CHECK(queue.push(e) && pump(1.08) && pump(1.10,2) && sent.size()==5);
  e.grant=2;
  CHECK(queue.push(e) && pump(1.12,2) && pump(1.4,2) && sent.back().cancelled);
  CHECK(sent.size()==7 && pump(1.6,2) && sent.size()==7);

  PointerHold hold;
  hold.begin(true,1,0,0,0,true);
  for(int i=1;i<12;++i) CHECK(!hold.update(1+.1*i,i%2?6.f:0.f,0,0));
  CHECK(!hold.pending && !hold.locked);
  hold.begin(true,3,0,0,0,true);
  CHECK(hold.update(3.61,0,0,0) && hold.update(4.4,0,0,0) && hold.pinned);
  PinClicks<Joint> clicks;
  CHECK(hold.release(clicks,2,Joint::A,4.5,false)==Anchor::Pin);
  hold.begin(true,5,0,0,0,true,true);
  CHECK(hold.release(clicks,2,Joint::A,5,false)==Anchor::Pin);
  CHECK(hold.release(clicks,2,Joint::A,5.2,false)==Anchor::Unpin);

  using namespace poser::picking;
  Point a{360,300,100,3,true}, b{440,300,100,3,true};
  SurfacePicker picker(400,300,1,0);
  picker.segment(0,1,a,b,"link",.04f);
  CHECK(picker.hit().index==1);
  picker.consider(2,"above",{400,300,100,2,true},.05f,true);
  CHECK(picker.hit().index==2);
  picker.pin(3,"fixed",{400,300,100,4,true});
  CHECK(picker.hit().index==3);

  constexpr float view[]={1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1};
  constexpr float lens[]={.75f,0,0,0, 0,1,0,0, 0,0,-100.1f/99.9f,-1, 0,0,-20.f/99.9f,0};
  Scene s;
  s.camera={view,lens,800,600};
  s.joints[0]=Vec3{0,0,-3};
  poser::projection::Drag plane;
  Vec3 target;
  CHECK(begin(plane,s.camera,*s.joints[0],400,300));
  CHECK(move(plane,s.camera,500,300,target) && std::abs(target.x-1)<.001f);
  CHECK(!move(plane,s.camera,-1,300,target) && std::abs(target.x-1)<.001f);

  Vision v;
  ScreenHands<Event> hands;
  std::uint64_t id=0;
  auto step=[&] {
    hands.step(s,v,id,sink,11,true,[](int){return true;},[](Joint){return true;});
  };
  step();
  ++v.seq; v.palms[0].curl=1; step();
  CHECK(hands.active() && sent.back().device==11);
  s.camera.view=nullptr; step();
  CHECK(!hands.active() && sent.back().cancelled && sent.back().phase==Phase::End);

  TrackedGrab<Event,Joint::A,Joint::B> grip;
  TrackedFrame frame;
  frame.grant=3; frame.now=5; frame.valid[0]=true;
  frame.flags[1]=TrackedFrame::Valid|TrackedFrame::Pressed|TrackedFrame::Down;
  grip.update(frame,1,22,id,sink);
  CHECK(grip.active() && grip.hand()==1 && sent.back().device==22);
  frame.mouseBusy=true;
  grip.update(frame,1,22,id,sink);
  CHECK(!grip.active() && sent.back().cancelled);
  frame.mouseBusy=false;
  grip.update(frame,1,22,id,sink);
  CHECK(!grip.active());

  poser::MovementLease<Backend,2,1> lease;
  auto &m=lease.backend;
  m.available=false;
  CHECK(!lease.acquire() && !m.writes);
  m.available=true; m.fail=true;
  CHECK(!lease.acquire() && m.values[0] && !m.values[1]);
  m.fail=false;
  CHECK(lease.acquire() && !m.values[0] && m.values[1]);
  CHECK(lease.release() && m.values[0] && !m.values[1]);
  CHECK(lease.acquire());
  const auto before=m.writes;
  m.alive=false;
  CHECK(!lease.maintain() && lease.release() && m.writes==before);
  std::puts("Core input, picking, hand tracking and movement lease: PASS");
  return 0;
}
