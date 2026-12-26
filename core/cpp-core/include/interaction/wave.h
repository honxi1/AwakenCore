#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>

namespace interaction::desktop {
// Four alternating strokes through a common horizontal band. Only call
// sample() on distinct open-palm measurements clear of the avatar.
class Wave {
  struct Point { float x, y; uint64_t ms; };
  std::array<Point,128> path_{};
  int count_=0;
  uint64_t next_=0;

  bool complete() const {
    if(count_<9) return false;
    constexpr float width=.10f;
    int lo=0,hi=0,dir=0,n=0;
    int turns[5]{};
    for(int i=1;i<count_;++i) {
      if(!dir) {
        if(path_[i].x<path_[lo].x) lo=i;
        if(path_[i].x>path_[hi].x) hi=i;
        if(path_[hi].x-path_[lo].x<width) continue;
        dir=hi>lo ? 1 : -1;
        turns[n++]=(std::min)(lo,hi);
        turns[n++]=i;
      } else {
        const float advance=dir*(path_[i].x-path_[turns[(n-1)%5]].x);
        if(advance>0) turns[(n-1)%5]=i;
        else if(advance<=-width) {
          turns[n%5]=i;
          ++n;
          dir=-dir;
        }
      }
    }
    if(n<5 || turns[(n-1)%5]!=count_-1) return false;
    float left=0,right=1,xMin=1,xMax=0,yMin=1,yMax=0;
    for(int i=n-4;i<n;++i) {
      const int first=turns[(i-1)%5], last=turns[i%5];
      const Point a=path_[first], b=path_[last];
      if(b.ms-a.ms<90 || b.ms-a.ms>600) return false;
      left=(std::max)(left,(std::min)(a.x,b.x));
      right=(std::min)(right,(std::max)(a.x,b.x));
      bool crossed=false;
      for(int k=first;k<=last;++k) {
        const auto &p=path_[k];
        const float fraction=(p.x-a.x)/(b.x-a.x);
        crossed|=fraction>.1f && fraction<.9f;
        xMin=(std::min)(xMin,p.x);
        xMax=(std::max)(xMax,p.x);
        yMin=(std::min)(yMin,p.y);
        yMax=(std::max)(yMax,p.y);
      }
      if(!crossed) return false;
    }
    const float overlap=right-left;
    return overlap>=(std::max)(.055f,(xMax-xMin)*.35f) &&
           yMax-yMin<=(std::min)(.115f,overlap*.95f);
  }
public:
  void interrupt() { count_=0; }
  bool sample(float x,float y,uint64_t ms) {
    if(ms<next_ || !(x>=0 && x<=1 && y>=0 && y<=1)) {
      interrupt();
      return false;
    }
    if(count_) {
      const auto &last=path_[count_-1];
      if(ms==last.ms) return false;
      if(ms<last.ms || ms-last.ms>240 ||
         std::hypot(x-last.x,y-last.y)>(std::min)(.16f,.03f+.0025f*float(ms-last.ms)))
        interrupt();
    }
    int expired=count_==int(path_.size())?1:0;
    while(expired<count_ && ms-path_[expired].ms>1900) ++expired;
    if(expired) {
      std::move(path_.begin()+expired,path_.begin()+count_,path_.begin());
      count_-=expired;
    }
    path_[count_++]={x,y,ms};
    if(!complete()) return false;
    next_=ms+2500;
    interrupt();
    return true;
  }
};
} // namespace interaction::desktop
