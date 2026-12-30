#pragma once
#include "../../../core/include/poser/core/screen_hands.h"
#include <optional>

namespace ue4ss::input {
// Keep this slot order aligned with the host point map. No UE objects cross this boundary.
enum class Joint { LeftHand, RightHand, LeftShoulder, RightShoulder, Hips, Head,
    LeftElbow, RightElbow, LeftKnee, RightKnee, LeftAnkle, RightAnkle, Chest, Count };
using Event = poser::input::GrabEvent<Joint>;
struct Scene {
    poser::projection::Camera camera;
    std::optional<Vec3> joints[int(Joint::Count)];
    Quat basis;
    uint64_t grant = 1, ms = 0;
    double now = 0;
};

class Mouse {
    struct Sample {
        struct Palm { float x=0,y=0,curl=0,reach=0; uint32_t opened=0,loss=0; };
        Palm palms[2]{};
        uint64_t producer=1,seq=0,atMs=0;
        bool fresh(uint64_t now) const { return atMs && atMs==now; }
        bool tracked(int index) const { return index==0; }
    } sample_;
    poser::input::ScreenHands<Event> hands_;
    uint64_t nextId_=0;
public:
    void cancel(double now) {
        hands_.reset(now,[](const Event&){ return true; });
    }
    int nearPart() const { return hands_.cursors[0].nearPart; }
    int notice() const { return hands_.notice; }
    int touch() const { return hands_.touch; }
    float progress(double now) const { return hands_.liftProgress(now); }
    int part() const { return hands_.part(); }
    template<class Sink>
    bool step(const Scene& scene,float x,float y,bool down,Sink&& sink) {
        auto emit=[&](Event e) {
            e.mouse=true;
            // The legacy mouse contract clears lift on both release and cancel.
            if(e.phase==poser::input::Phase::End) e.lift=false;
            return sink(e);
        };
        const auto& c=scene.camera;
        if(!(x>=0 && y>=0 && x<c.width && y<c.height)) {
            hands_.reset(scene.now,emit);
            return false;
        }
        auto& p=sample_.palms[0];
        if(!down && p.curl==1) ++p.opened;
        p.x=std::min(x/c.width,.99999f);
        p.y=std::min(y/c.height,.99999f);
        p.curl=down?1.f:0.f;
        ++sample_.seq;
        sample_.atMs=scene.ms;
        hands_.step(scene,sample_,nextId_,emit,1,false,[](int j){ return j!=int(Joint::Chest); },
        [](Joint j){ return j!=Joint::Head && j!=Joint::Chest; });
        return hands_.cursors[0].visible && (!down || hands_.active());
    }
};
} // namespace ue4ss::input
