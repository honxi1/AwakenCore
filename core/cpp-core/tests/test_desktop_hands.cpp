#ifndef NOMINMAX
#define NOMINMAX
#endif
#include "platform_win32/desktop_input.h"
#include <cstdio>
#include <limits>
#include <vector>

using namespace interaction;
using namespace interaction::desktop;
static int failed=0;
#define CHECK(x) do {if(!(x)){std::printf("FAIL %d: %s\n",__LINE__,#x);++failed;}} while(0)
static constexpr float identity[]={1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1};
static constexpr float lens[]={.75f,0,0,0, 0,1,0,0, 0,0,-100.1f/99.9f,-1, 0,0,-20.f/99.9f,0};
struct Fixture {
  Scene s;
  Vision input;
  Hands hands;
  std::vector<grab::Event> events;
  uint64_t id=0;
  Fixture() {
    s.camera={identity,lens,800,600};
    s.joints[0]=Vec3{1,0,-3};
    s.joints[1]=Vec3{-1,0,-3};
    s.joints[2]=Vec3{.4f,1,-3};
    s.grant=1;s.ms=1000;
    input.producer=1;input.flags=Vision::Left;
    input.palms[0]={.375f,.5f};
    input.palms[1]={.625f,.5f};
  }
  void tick(int ms=33,bool advance=true) {
    s.ms+=ms;s.now=s.ms*.001;
    if(advance) {input.atMs=s.ms;++input.seq;}
    hands.step(s,input,id,[&](const grab::Event &e){events.push_back(e);return true;});
  }
  void start() {
    tick();input.palms[0].curl=1;tick();
    CHECK(hands.active() && hands.hand()==0 && hands.part()==1);
  }
};
static void gestures() {
  Fixture f;
  f.tick();
  CHECK(f.hands.notice==1 && f.hands.touch==-1 && f.events.empty());
  f.tick(100,false);
  CHECK(f.hands.touch==-1);
  f.tick(20);
  CHECK(f.hands.touch==1 && f.events.empty());
  f.tick(100);
  CHECK(f.hands.touch==-1);
  f.input.palms[0].curl=.7f;
  f.tick();
  CHECK(f.hands.hand()==0 && f.hands.part()==1 && f.events.size()==1);
  f.input.palms[0].curl=.55f;
  f.input.palms[0].x+=.05f;
  f.tick();
  CHECK(f.hands.active() && f.events.size()==2);
  CHECK(!f.events.empty() && std::abs(f.events.back().target.x+.6f)<.001f);
  f.input.palms[0].curl=0;
  f.tick();
  CHECK(!f.hands.active() && f.events.size()==3 && !f.events.back().cancelled &&
        f.events.back().phase==grab::Phase::End);
  f.input.palms[0]={.55f,1.f/3.f};
  f.tick();f.tick(94);
  CHECK(f.hands.touch==2);
  f.input.palms[0].curl=1;f.tick();
  CHECK(f.hands.active() && f.hands.part()==2 && f.events.size()==4);
  f.input.palms[0].curl=0;f.tick();
  CHECK(!f.hands.active() && f.events.size()==5 && !f.events.back().cancelled);
  Fixture drift;
  drift.tick();
  drift.input.palms[0].x+=26.f/800.f;
  drift.input.palms[0].curl=.8f;
  drift.tick();
  CHECK(drift.hands.active());
  Fixture miss;
  miss.input.palms[0].x+=26.f/800.f;
  miss.tick();
  miss.input.palms[0].curl=.8f;
  miss.tick();
  CHECK(!miss.hands.active());
}
static void loss() {
  for(int mode=0;mode<11;++mode) {
    Fixture f; f.start();
    switch(mode) {
      case 0: f.input.flags=0;break;
      case 1: f.input.palms[0].loss+=2;break;
      case 2: f.input.producer++;break;
      case 3: f.input.palms[0].x=std::numeric_limits<float>::quiet_NaN();break;
      case 4: f.s.grant++;break;
      case 5: f.s.joints[1].reset();break;
      case 6: f.input.seq=0;break;
      case 7: f.input.version=3;break;
      case 8: f.input.bytes=32;break;
      case 9: f.input.palms[0].opened++;break;
      case 10: break;
    }
    if(mode==10) f.tick(1001,false);
    else if(mode==0) f.tick(1001);
    else f.tick();
    CHECK(!f.hands.active() && f.events.size()==2 && f.events.back().phase==grab::Phase::End);
    CHECK(f.events.size()==2 && f.events.back().cancelled==(mode!=9));
    f.input.flags=Vision::Left; f.input.palms[0].x=.375f;
    f.tick();
    CHECK(!f.hands.active());
  }
  Fixture f;
  f.input.palms[0].curl=1;f.tick();
  CHECK(!f.hands.active());
  f.input.flags|=Vision::Right; f.input.palms[0].curl=0;f.tick();
  f.input.palms[0].curl=f.input.palms[1].curl=1;f.tick();
  CHECK(f.hands.hand()==0 && f.events.size()==1);
  f.input.flags=Vision::Right;
  f.tick();f.tick();
  CHECK(f.hands.active() && f.hands.cursors[0].missing);
  f.tick(935);
  CHECK(!f.hands.active());
  f.input.palms[1].curl=0;f.tick();
  f.input.palms[1].curl=1;f.tick();
  CHECK(f.hands.hand()==1 && f.hands.part()==0);
}
static void projection() {
  Fixture f;
  f.s.camera.rect={.25f,.25f,.5f,.5f};
  f.input.palms[0].x=.4375f;
  f.start();
  float moved[16];
  std::copy(identity,identity+16,moved);
  moved[14]=-.2f;
  f.s.camera.view=moved;f.tick();
  CHECK(f.hands.active() && !f.events.empty() && std::abs(f.events.back().target.z+2.8f)<.001f);
  f.input.palms[0].x=.1f;
  f.tick();
  CHECK(!f.hands.active());
  Vision v;
  HeadAnchor anchor;
  CHECK(!anchor.sample(v,identity,{0,0,-2},{}));
  v.producer=8; v.flags=Vision::Head;v.headX=v.headY=.5f;v.shoulders=.4f;
  auto a=anchor.sample(v,identity,{0,0,-2},{});
  v.headX=.6f;v.headY=.4f;v.shoulders=.6f;
  auto b=anchor.sample(v,identity,{0,0,-2},{});
  CHECK(a && b && b->x>a->x && b->y>a->y && b->z>a->z);
  v.producer++;
  auto c=anchor.sample(v,identity,{0,0,-2},{});
  CHECK(c && a && Len(*c-*a)<.001f);
}
static void localAllPartsAndLift() {
  Fixture f;
  // Projection at z=-3: x -> .5 + x/8, y -> .5 - y/6.
  f.s.joints[4]=Vec3{0,-.6f,-3};     // Hips -> (.5, .6)
  f.s.joints[5]=Vec3{0,.6f,-3};      // Head -> (.5, .4)
  f.s.joints[10]=Vec3{-1.2f,-1.8f,-3}; // LeftAnkle -> (.35, .8)
  // Hips: open-palm touch, then fist grab and stationary lift after 0.6s.
  f.input.palms[0]={.5f,.6f};
  f.tick();f.tick(120);
  CHECK(f.hands.notice==4 && f.hands.touch==4);
  f.input.palms[0].curl=1;
  f.tick();
  CHECK(f.hands.active() && f.hands.part()==4 && f.hands.liftPending() && !f.hands.liftLocked());
  for(int i=0;i<18;++i) f.tick(34);
  CHECK(f.hands.liftLocked() && !f.hands.liftPending() && f.hands.liftProgress(f.s.now)==1.f);
  CHECK(!f.events.empty() && f.events.back().phase==grab::Phase::Move && f.events.back().lift);
  f.input.palms[0].curl=0;
  f.tick();
  CHECK(!f.hands.active() && !f.hands.liftPending() && !f.hands.liftLocked());
  // LeftAnkle: moving outside dwellRadius cancels lift lock before 0.6s.
  f.input.palms[0]={.35f,.8f};
  f.tick();
  f.input.palms[0].curl=1;
  f.tick();
  CHECK(f.hands.active() && f.hands.part()==10 && f.hands.liftPending());
  f.input.palms[0].x+=30.f/800.f;
  for(int i=0;i<20;++i) f.tick(34);
  CHECK(!f.hands.liftPending() && !f.hands.liftLocked() && !f.events.empty() && !f.events.back().lift);
  f.input.palms[0].curl=0;
  f.tick();
  // Head: fist grab works, but lift is never armed or locked.
  f.input.palms[0]={.5f,.4f};
  f.tick();
  f.input.palms[0].curl=1;
  f.tick();
  CHECK(f.hands.active() && f.hands.part()==5 && !f.hands.liftPending() && !f.hands.liftLocked());
  for(int i=0;i<20;++i) f.tick(34);
  CHECK(!f.hands.liftPending() && !f.hands.liftLocked() && !f.events.empty() && !f.events.back().lift);
}
static void trackedIntervals() {
  for(int i=0;i<2;++i) {
    Fixture clutch;
    clutch.input.flags=Vision::Left<<i;
    clutch.tick();
    clutch.input.palms[i].curl=1;
    clutch.tick();
    clutch.tick(150);
    CHECK(clutch.hands.active() && clutch.hands.hand()==i);
    const auto target=clutch.events.back().target;
    const auto saved=clutch.input.palms[i].x;
    clutch.input.flags|=Vision::LeftClutch<<i;
    clutch.input.palms[i].curl=.5f;
    clutch.input.palms[i].x=.9f;
    for(int n=0;n<12;++n) {
      clutch.tick(200);
      CHECK(clutch.hands.hand()==i && !clutch.events.back().stale);
      CHECK(clutch.hands.liftProgress(clutch.s.now)==.25f);
      CHECK(!clutch.hands.cursors[i].missing && Len(clutch.events.back().target-target)==0);
    }
    if(i==0) {
      clutch.input.flags=Vision::Left;
      clutch.input.palms[i].x=saved;
      clutch.input.palms[i].curl=1;
      clutch.tick();
      CHECK(clutch.hands.hand()==i && clutch.hands.liftProgress(clutch.s.now)==.25f);
      clutch.tick(225);clutch.tick(225);
      CHECK(clutch.hands.liftLocked());
    } else {
      // An unrelated palm's clutch flag must not renew this grip.
      clutch.input.flags=Vision::Right | Vision::LeftClutch;
      clutch.tick(1000);
      CHECK(clutch.hands.active() && clutch.events.back().stale);
      clutch.tick(1);
      CHECK(!clutch.hands.active() && clutch.events.back().cancelled);
    }
  }
  Fixture tap;
  tap.start();
  tap.tick(140);
  tap.input.palms[0].curl=.5f;
  tap.tick(140);
  tap.input.palms[0].curl=0;
  ++tap.input.palms[0].opened;
  tap.tick(150);
  CHECK(tap.events.back().phase==grab::Phase::End && tap.events.back().tap);
  CHECK(std::abs(tap.events.back().pressSeconds-.28)<1.e-6);
  Fixture regrip;
  regrip.start();
  regrip.input.palms[0].curl=.5f;
  regrip.tick(50);
  regrip.input.palms[0].curl=1;
  regrip.tick(50);
  regrip.input.palms[0].curl=0;
  regrip.tick(50);
  CHECK(!regrip.events.back().cancelled && !regrip.events.back().tap);
  Fixture f;
  f.start();
  f.tick(200);
  CHECK(f.hands.liftPending() && !f.hands.liftLocked());
  const float initial=f.hands.liftProgress(f.s.now);
  f.tick(250,false);
  CHECK(!f.events.back().stale && f.hands.liftProgress(f.s.now)==initial);
  f.tick(1,false);
  CHECK(f.events.back().stale && f.hands.active() && f.hands.cursors[0].missing);
  f.tick(649,false);
  CHECK(f.hands.liftProgress(f.s.now)==initial && !f.events.back().lift);
  // Reacquisition is the same grasp. The 950 ms pause adds no dwell time.
  const auto id=f.events.back().id;
  ++f.input.palms[0].loss;
  f.tick(50);
  CHECK(f.hands.active() && f.events.back().id==id && !f.events.back().stale);
  CHECK(f.hands.liftProgress(f.s.now)==initial);
  f.tick(200);f.tick(199);
  CHECK(f.hands.liftPending());
  f.tick(1);
  CHECK(f.hands.liftLocked());
  const auto target=f.events.back().target;
  f.input.palms[0].curl=.5f;
  f.input.palms[0].x=.8f;
  for(int i=0;i<5;++i) {
    f.tick(200);
    CHECK(f.hands.active() && f.events.back().stale && f.events.back().lift);
    CHECK(Len(f.events.back().target-target)==0 && f.hands.cursors[0].x==300);
  }
  f.tick(1);
  CHECK(!f.hands.active() && f.events.back().cancelled && !f.events.back().stale);
  const auto count=f.events.size();
  f.input.palms[0].curl=1;
  f.tick();
  CHECK(!f.hands.active() && count==f.events.size());

  // 140 ms capture interval + 140 ms inference. The displayed packet
  // briefly goes stale between two consecutive genuine measurements.
  Fixture slow;
  auto next=[&](int delay) {
    slow.input.atMs=slow.s.ms+delay-140;
    ++slow.input.seq;
    slow.tick(delay,false);
  };
  next(140);
  for(int i=0;i<6;++i) {
    slow.tick(120,false);
    slow.input.palms[0].curl=1;
    next(20);
    CHECK(slow.hands.active() && slow.hands.liftLocked()==(i==5));
  }

  for(int mode=0;mode<4;++mode) {
    Fixture g;
    g.start();
    g.input.palms[0].curl=.5f;
    g.tick(100);
    CHECK(g.hands.active() && g.events.back().stale);
    if(mode==0) {
      g.input.palms[0].curl=0;
      g.input.palms[0].x=.85f;
      ++g.input.palms[0].opened;
      g.tick();
    } else if(mode==1) {
      g.input.flags=0;
      ++g.input.palms[0].opened;
      g.tick();
    } else if(mode==2) {
      g.input.palms[0].x=.625f;
      g.input.palms[0].curl=1;
      g.tick();
    } else {
      auto onEvent=[&](const grab::Event &e){g.events.push_back(e);return true;};
      g.hands.reset(g.s.now,onEvent);
      g.hands.reset(g.s.now,onEvent);
    }
    CHECK(g.events.size()==3 && g.events.back().phase==grab::Phase::End);
    CHECK(g.events.back().cancelled==(mode>=2) && !g.hands.active());
  }
}

static void signals() {
  int liftable=0;
  for(int i=0;i<13;++i) {
    Fixture f;
    f.s.joints[i]=Vec3{0,0,-3};
    f.input.palms[0]={.5f,.5f};
    f.tick();f.tick(100);
    CHECK(f.hands.touch==i && f.hands.notice==i);
    f.input.palms[0].curl=1;
    f.tick();
    CHECK(f.hands.part()==i);
    f.tick(200);f.tick(200);f.tick(200);
    CHECK(f.hands.liftLocked()==(i!=5 && i!=12));
    liftable+=int(f.hands.liftLocked());
  }
  CHECK(liftable==11);
  Fixture f;
  f.tick();
  for(int i=0;i<3;++i) f.tick(200);
  CHECK(f.hands.invite==-1);
  f.tick(150);
  CHECK(f.hands.invite==1);
  f.tick(100,false);
  CHECK(f.hands.invite==1 && f.hands.touch==-1);
  f.s.joints[5]=Vec3{0,0,-3};
  f.input.palms[0].x=.5f;
  f.tick();
  CHECK(f.hands.invite==-1 && !f.hands.pet);
  f.tick(179);
  CHECK(!f.hands.pet);
  f.input.palms[0].x=.51f;
  f.tick(1);
  CHECK(f.hands.pet && *f.hands.pet>0 && *f.hands.pet<=1);
  f.input.palms[0].curl=.5f;
  f.tick(160);
  CHECK(!f.hands.pet && f.hands.cursors[0].missing && f.hands.cursors[0].visible);
  f.tick(1);
  CHECK(!f.hands.cursors[0].visible);

  for(int mode=0;mode<4;++mode) {
    Fixture w;
    int waves=0;
    for(int i=0;i<18;++i) {
      constexpr float path[]={.2f,.28f,.36f,.28f};
      const float x=path[i%4],y=mode==2 ? x : .05f;
      w.input.palms[0]={x,y,0,mode==1?1.f:0.f};
      w.tick(mode==3?250:75);
      waves+=int(w.hands.wave);
      w.tick(0,false);
      CHECK(!w.hands.wave);
    }
    CHECK(waves==(mode==0?1:0));
  }
}
#ifdef _WIN32
static void ipc() {
  const auto name=L"Local\\AwakenVisionTest."+std::to_wstring(GetCurrentProcessId());
  HANDLE lease=CreateMutexW(nullptr,FALSE,(name+L".writer").c_str());
  HANDLE lock=CreateMutexW(nullptr,FALSE,(name+L".lock").c_str());
  HANDLE mapping=CreateFileMappingW(INVALID_HANDLE_VALUE,nullptr,PAGE_READWRITE,
                                   0,sizeof(Vision),name.c_str());
  auto view=MapViewOfFile(mapping,FILE_MAP_WRITE,0,0,sizeof(Vision));
  CHECK(view && lease && lock);
  if(view && lease && lock) {
    Fixture f;
    f.start();
    Vision out{};
    f.input.atMs=GetTickCount64();
    std::memcpy(view,&f.input,sizeof(out));
    CHECK(interaction_local::readVision(out,name.c_str()));
    CHECK(out.tracked(0) && out.seq==f.input.seq && out.fresh(GetTickCount64()));
    f.input.atMs=GetTickCount64()-500;
    std::memcpy(view,&f.input,sizeof(out));
    CHECK(interaction_local::readVision(out,name.c_str()) && !out.fresh(GetTickCount64()));
    // The mapping is still alive after the writer disappears.
    CloseHandle(lease);
    lease=nullptr;
    CHECK(!interaction_local::readVision(out,name.c_str()) && !out.seq);
  }
  if(view) UnmapViewOfFile(view);
  if(mapping) CloseHandle(mapping);
  if(lease) CloseHandle(lease);
  if(lock) CloseHandle(lock);
}
// Optional subprocess smoke test fed only by an explicitly started replay.
static void replay() {
  uint64_t start=GetTickCount64(),seq=0;
  int valid=0,head=0,both=0;
  while(GetTickCount64()-start<5000 && both<10) {
    Vision v;
    if(interaction_local::readVision(v) && v.seq>seq) {
      ++valid;
      seq=v.seq;
      if(v.head()) ++head;
      if(v.tracked(0) && v.tracked(1)) ++both;
    }
    Sleep(5);
  }
  std::printf("IPC: %d unique samples, head %d, both hands %d\n",valid,head,both);
  CHECK(valid>=10 && head>=5 && both>=5);
}
#endif
int main(int argc,char**argv) {
  gestures();loss();projection();localAllPartsAndLift();
  trackedIntervals();signals();
#ifdef _WIN32
  ipc();
  if(argc>1 && std::strcmp(argv[1],"--ipc-replay")==0) replay();
#endif
  std::printf("desktop hands: %d failures\n",failed);
  return failed?1:0;
}
