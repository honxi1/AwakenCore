#pragma once
#include "interaction/grab_projection.h"
#include "interaction/grab_event.h"
#include "interaction/observer.h"
#include "interaction/wave.h"
#include <algorithm>
#include <cstddef>
#include <cstring>
#include <optional>

namespace interaction::desktop {
inline constexpr uint64_t freshMs = 250;
inline constexpr uint64_t holdGapMs = 1000;
inline constexpr uint64_t idleGapMs = 160;
// Local webcam snapshots. Screen coordinates refer to a mirrored image with
// a top-left origin. Only the producer knows how to open a physical camera.
struct Palm {
  float x=0,y=0,reach=0,curl=0;
  uint32_t loss=0,opened=0;
};
struct Vision {
  enum : uint32_t {
    Head=1, Left=2, Right=4, FacingKnown=8, Facing=16,
    LeftClutch=32, RightClutch=64
  };
  uint32_t bytes=96,version=1;
  uint64_t producer=0,seq=0,atMs=0;
  uint32_t flags=0;
  float headX=0,headY=0,shoulders=0;
  Palm palms[2]{};

  bool readable(uint64_t now) const {
    return bytes==sizeof(*this) && version==1 && producer && seq && !(flags&~127u) &&
      atMs && now>=atMs && now-atMs<=holdGapMs;
  }
  bool fresh(uint64_t now) const { return readable(now) && now-atMs<=freshMs; }
  bool tracked(int i) const {
    if(i<0 || i>1) return false;
    const auto &p=palms[i];
    return (flags&(Left<<i)) && p.x>=0 && p.x<1 && p.y>=0 && p.y<1 &&
      p.curl>=0 && p.curl<=1 && std::abs(p.reach)<=1;
  }
  bool head() const {
    return (flags&Head) && headX>=0 && headX<=1 && headY>=0 && headY<=1 &&
      shoulders>=.06f && shoulders<=1;
  }
  bool clutched(int i) const {
    return tracked(i) && (flags&(LeftClutch<<i)) && palms[i].curl==.5f;
  }
};
static_assert(sizeof(Vision)==96 && offsetof(Vision,palms)==48 && sizeof(Palm)==24);

// Head displacement is relative to the neutral desk position, not an eye ray.
// The game camera still determines the side the user is standing on.
struct HeadAnchor {
  uint64_t producer=0;
  float x=0,y=0,width=0;
  std::optional<Vec3> sample(const Vision &v,const float *view,Vec3 hips,Quat basis) {
    if(!v.head() || !view) return {};
    if(producer!=v.producer) {
      producer=v.producer;x=v.headX;y=v.headY;width=v.shoulders;
    }
    const float dx=std::clamp((v.headX-x)*.40f/width,-.40f,.40f);
    const float dy=std::clamp((y-v.headY)*.26f/width,-.24f,.24f);
    const float forward=std::clamp((1.f-width/v.shoulders)*.8f,-.40f,.40f);
    Vec3 shift{};
    for(int k=0;k<3;++k) {
      const Vec3 axis{view[k],view[k+4],view[k+8]};
      shift=shift+axis*(k==0?dx:k==1?dy:-forward);
    }
    return observer::fromView(view,hips-shift,basis);
  }
};
struct Scene {
  grab::Camera camera;
  // The ordering agrees with Part and is independent of the user's left/right.
  std::optional<Vec3> joints[grab::HandleCount(true)];
  Quat basis{};
  uint64_t grant=0;
  double now=0;
  uint64_t ms=0;
};
struct Cursor {
  bool visible=false,closed=false;
  float x=0,y=0;
  int nearPart=-1;
  bool missing=false;
};
class Hands {
  struct Gate {
    uint32_t loss=0,opened=0;
    bool armed=false,closed=false,touched=false;
    bool occluded=false,fist=false;
    int hover=-1;
    uint64_t since=0,observed=0;
    float x=0,y=0;
  };
  Gate gates_[2]{};
  Wave waves_[2]{};
  Vision previous_{};
  uint64_t grant_=0,ms_=0;
  double last_=0;
  grab::Drag drag_{};
  grab::Event event_{};
  int held_=-1;
  float depth_=0;
  static constexpr uint64_t dwellMs=600;
  bool liftPending_=false,liftLocked_=false;
  uint64_t dwell_=0;
  uint64_t pressed_=0,paused_=0;
  float liftX_=0,liftY_=0;

  static float cameraDepth(const grab::Camera &c,Vec3 joint) {
    const auto *v=c.view;
    return -(v[2]*joint.x+v[6]*joint.y+v[10]*joint.z+v[14]);
  }
  void clearSignals() {
    notice=touch=invite=-1;
    wave=false;
    pet.reset();
  }
  void forgetGrip() {
    held_=-1;
    liftPending_=liftLocked_=false;
    dwell_=0;
  }
  template<class Sink> void finish(double now,bool cancel,Sink &sink) {
    if(!active()) return;
    event_.at=std::isfinite(now)?now:last_;
    event_.phase=grab::Phase::End;
    event_.cancelled=cancel;
    if(!cancel) {
      const auto until=paused_?paused_:previous_.atMs;
      event_.pressSeconds=double(until-pressed_)*.001;
      if(paused_ && previous_.atMs-paused_>freshMs) event_.tap=false;
    }
    event_.stale=false;
    event_.lift=false;
    forgetGrip();
    sink(event_);
  }
  template<class Sink> void sendMove(double now,bool stale,Sink &sink) {
    event_.at=now;
    event_.phase=grab::Phase::Move;
    event_.stale=stale;
    event_.lift=liftLocked_;
    if(!sink(event_)) forgetGrip();
  }
public:
  Cursor cursors[2]{};
  int notice=-1,touch=-1;
  // touch and wave are edges. pet and invite persist while hovering.
  int invite=-1;
  bool wave=false;
  std::optional<float> pet;
  int hand() const {return held_;}
  bool active() const {return held_>=0;}
  int part() const {return active()?int(event_.part):-1;}
  bool liftPending() const {return liftPending_;}
  bool liftLocked() const {return liftLocked_;}
  float liftProgress(double) const { return float(dwell_)/dwellMs; }
  // Project an interpolated camera cursor without changing measurement or dwell history.
  bool renderTarget(const Scene& s,float x,float y,Vec3& result) const {
    if(!active()) return false;
    auto plane=drag_;
    return grab::move(plane,s.camera,x,y,result,depth_-cameraDepth(s.camera,plane.origin))
      && Len(result-plane.origin)<=5.f && Len(result-event_.target)<=.75f;
  }

  // Reset on loss of window focus, writer lease, host grant or user cancel.
  template<class Sink> void reset(double now,Sink &&sink) {
    finish(now,true,sink);
    *this={};
  }

  template<class Sink> void step(const Scene &s,const Vision &v,uint64_t &nextId,Sink &&sink) {
    const auto &c=s.camera;
    grab::detail::Projection projection;
    if(!s.grant || !v.readable(s.ms) || !std::isfinite(s.now) || !projection.prepare(c)) {
      reset(s.now,sink);
      return;
    }
    if(previous_.producer!=v.producer || grant_!=s.grant) reset(s.now,sink);
    if((previous_.seq && (s.ms<ms_ || s.now<last_)) || v.seq<previous_.seq ||
       v.atMs<previous_.atMs || (v.seq==previous_.seq && std::memcmp(&v,&previous_,sizeof(Vision)))) {
      reset(s.now,sink);
      return;
    }
    const bool distinct=v.seq!=previous_.seq;
    const bool adjacent=v.seq==previous_.seq+1;
    const bool interrupted=previous_.atMs && v.atMs-previous_.atMs>freshMs;
    previous_=v;
    grant_=s.grant;
    ms_=s.ms;
    last_=s.now;
    touch=-1;
    wave=false;

    // Only genuine measurements renew ownership. Delayed render frames,
    // neutral predictions (.5) and activity of the other hand never do.
    if(active() && (!s.joints[part()] || s.ms-gates_[held_].observed>holdGapMs)) {
      reset(s.now,sink);
      return;
    }
    if(!v.fresh(s.ms)) {
      clearSignals();
      for(int i=0;i<2;++i) {
        waves_[i].interrupt();
        if(held_==i) cursors[i].missing=true;
        else {cursors[i]={};cursors[i].missing=true;}
      }
      if(active()) sendMove(s.now,true,sink);
      return;
    }
    if(!distinct) {
      if(active()) sendMove(s.now,event_.stale,sink);
      return;
    }

    clearSignals();
    const float radius=std::clamp(c.height/1080.f*38.f,21.f,75.f);
    float nearest=radius*2.4f,bestGrip=nearest;
    int pick=-1;
    bool release=false,lost=false;
    uint64_t confirmedMs=0;
    for(int i=0;i<2;++i) {
      auto &g=gates_[i];
      auto &cur=cursors[i];
      const auto &p=v.palms[i];
      const bool owner=held_==i;
      const bool tracked=v.tracked(i);
      const bool malformed=!tracked && (v.flags&(Vision::Left<<i));
      if(v.clutched(i)) {
        // A verified clutch is live input, but must leave both the
        // target and the dwell timer at their last measured values.
        if(owner) {
          release=p.opened!=g.opened;
          event_.tap=false;
        }
        g.observed=v.atMs;
        g.occluded=true;
        g.fist=false;
        cur.missing=false;
        waves_[i].interrupt();
        continue;
      }
      if(!tracked || p.curl==.5f) {
        waves_[i].interrupt();
        if(owner) {
          if(!tracked || interrupted) event_.tap=false;
          if(!paused_) paused_=v.atMs;
          if(malformed) lost=true;
          // The producer can confirm a deliberate spread even if its
          // tracking confidence is too low to move the cursor.
          else if(p.opened!=g.opened) release=true;
          cur.missing=true;
          g.occluded=true;
        } else if(tracked && cur.visible && g.observed && s.ms-g.observed<=idleGapMs) {
          cur.missing=true;
          g.occluded=true;
        } else {
          g={};
          cur={};
        }
        continue;
      }

      const bool changed=g.observed && g.loss!=p.loss;
      // The previous image can age past 250 ms on a slow camera even
      // when every actual capture is available and consecutive.
      const bool gap=g.occluded || interrupted || changed || (cur.missing && !adjacent);
      if(gap) {
        waves_[i].interrupt();
        if(owner) {
          // At most one missing episode can be bridged. A distant fist
          // after an interruption cannot inherit this grip.
          if((changed && p.loss!=uint32_t(g.loss+1)) ||
             (p.opened==g.opened && p.curl>.35f && std::hypot(p.x-g.x,p.y-g.y)>.12f))
            lost=true;
        } else g={};
      }

      // The publisher confirms an open palm for 120 ms before releasing.
      // The opening epoch also captures a release skipped by the renderer.
      const bool reopened=g.observed && p.opened!=g.opened;
      const bool open=p.curl<=.35f;
      const bool fist=p.curl>=.65f;
      const bool edge=g.armed && !reopened && fist;
      if(owner) {
        release=reopened || open;
        if(changed || interrupted || (gap && !release)) event_.tap=false;
        if(!release) paused_=0;
        if(!gap && fist && g.fist && v.atMs-g.observed<=freshMs)
          confirmedMs=v.atMs-g.observed;
      }
      if(reopened || open) {g.armed=open;g.closed=false;}
      if(fist) {g.armed=false;g.closed=true;}
      g.loss=p.loss;g.opened=p.opened;g.observed=v.atMs;
      g.fist=fist;g.occluded=false;
      g.x=p.x;g.y=p.y;
      cur={true,g.closed,p.x*c.width,p.y*c.height,-1};
      if(!projection.covers(cur.x,cur.y)) {
        if(owner) lost=true;
        waves_[i].interrupt();
        g={};cur={};continue;
      }
      float distance=radius*2.4f,dx=0;
      int hit=-1;
      for(int j=0;j<grab::HandleCount(true);++j) if(s.joints[j]) {
        double x,y;
        if(!projection.pixel(c,*s.joints[j],x,y) || !projection.covers(x,y)) continue;
        const float d=float(std::hypot(x-cur.x,y-cur.y));
        if(d<distance) {distance=d;hit=j;dx=cur.x-float(x);}
      }
      if(hit>=0 && distance<nearest) {nearest=distance;notice=hit;}
      if(hit<0 || distance>radius*(g.hover==hit?1.35f:1.f)) hit=-1;
      cur.nearPart=hit;
      if(g.hover!=hit) {g.hover=hit;g.since=0;g.touched=false;}
      if(active() || !open || hit<0) g.since=0;
      else {
        if(!g.since) g.since=v.atMs;
        const auto elapsed=v.atMs-g.since;
        if(!g.touched && elapsed>=90 && touch<0) {touch=hit;g.touched=true;}
        if(hit==int(grab::Part::Head) && elapsed>=180 && !pet)
          pet=std::clamp(dx/radius,-1.f,1.f);
        if(hit<=int(grab::Part::RightHand) && elapsed>=750 && invite<0)
          invite=hit;
      }
      if(!active() && open && hit<0) wave|=waves_[i].sample(p.x,p.y,v.atMs);
      else waves_[i].interrupt();
      if(edge && hit>=0 && distance<bestGrip) {bestGrip=distance;pick=i;}
    }
    if(active()) {
      clearSignals();
      for(auto &g:gates_) if(g.hover>=0) g.touched=true;
      if(lost) return finish(s.now,true,sink);
      if(release) return finish(s.now,false,sink);
      if(v.clutched(held_)) return sendMove(s.now,false,sink);
      const auto &h=cursors[held_];
      if(h.missing) return sendMove(s.now,true,sink);
      Vec3 next;
      const float depth=depth_-cameraDepth(c,drag_.origin);
      if(!grab::move(drag_,c,h.x,h.y,next,depth) || Len(next-drag_.origin)>5.f ||
          Len(next-event_.target)>.75f) return finish(s.now,true,sink);
      if(liftPending_) {
        const float dwellRadius=std::clamp(c.height*.029f,16.f,38.f);
        if(std::hypot(h.x-liftX_,h.y-liftY_)>dwellRadius) {
          liftPending_=false;dwell_=0;
        } else {
          dwell_=(std::min)(dwellMs,dwell_+confirmedMs);
          if(dwell_==dwellMs) {liftPending_=false;liftLocked_=true;}
        }
      }
      event_.target=next;
      return sendMove(s.now,false,sink);
    }
    if(pick<0) return;
    const auto &h=cursors[pick];
    const auto start=*s.joints[h.nearPart];
    if(!std::isfinite(QuatLen(s.basis)) || QuatLen(s.basis)<1.e-6 ||
       !grab::begin(drag_,c,start,h.x,h.y)) return;
    if(++nextId==0) ++nextId;
    event_={s.grant,nextId,grab::Part(h.nearPart),grab::Phase::Start,start,NormQ(s.basis),s.now};
    depth_=cameraDepth(c,start);
    if(sink(event_)) {
      held_=pick;
      pressed_=v.atMs;
      paused_=0;
      clearSignals();
      liftPending_=grab::Liftable(event_.part);
      liftLocked_=false;
      dwell_=0;
      liftX_=h.x;liftY_=h.y;
    }
  }
};
} // namespace interaction::desktop
