#define AWAKEN_BUILD
#include "awaken.h"
#include "handle.h"
#include "grab_fields.h"
#include "vm.h"
#include "platform_win32/desktop_input.h"
#include <nlohmann/json.hpp>
#include <array>
#include <cmath>
#include <cstring>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <type_traits>
#include <utility>

using namespace interaction;
using json = nlohmann::json;
static_assert(AC_PARTS==grab::HandleCount(true));
static_assert(sizeof(AC_Frame)==328 && sizeof(AC_Cursor)==24 && sizeof(AC_Pose)==760);
static_assert(sizeof(AC_Vision)==sizeof(desktop::Vision) && sizeof(AC_Palm)==sizeof(desktop::Palm));
static_assert(offsetof(AC_Vision,palms)==offsetof(desktop::Vision,palms));
static_assert(std::is_trivially_copyable_v<desktop::Vision>);

struct AC_Actor {
    static constexpr auto kind = HandleKind::actor;
    const HandleKind tag = kind;
    std::unique_ptr<ac_vm, decltype(&vm_close)> vm{nullptr,vm_close};
    desktop::Hands hands;
    desktop::HeadAnchor head;
    desktop::Vision camera{};
    std::wstring channel;
    Vec3 dragOrigin{},displayTarget{};
    float displayX=0,displayY=0;
    std::array<std::string,AC_BONES> names;
    std::array<int,AC_BONES> parents;
    uint64_t id=0, sequence=0;
    double last=-1;
    bool failed=false, hostInput=false;
    int hostPart=-1;
    double hostStart=0;
    Quat hostBasis{};
    desktop::Wave hostWave;
};

AC_Actor* ac_create(uint32_t abi, const AC_Config* config) {
    if(abi!=AC_ABI) return nullptr;
    const AC_Config c=config ? *config : AC_Config{1.5f,.125f};
    if(!(c.travel_radius>.05 && std::isfinite(c.travel_radius) && std::isfinite(c.shoulder_slope))) return nullptr;
    try {
        auto a=std::make_unique<AC_Actor>();
        a->vm.reset(vm_open(c.travel_radius,c.shoulder_slope));
        if(!a->vm) return nullptr;
        const auto meta=json::parse(vm_layout(a->vm.get()));
        if(meta.at("bones").size()!=AC_BONES || meta.at("parents").size()!=AC_BONES) return nullptr;
        meta.at("bones").get_to(a->names);
        meta.at("parents").get_to(a->parents);
        return a.release();
    } catch(...) {return nullptr;}
}
void ac_destroy(AC_Actor* actor) { if(validHandle(actor)) delete actor; }
const char* ac_bone_name(const AC_Actor* a,int32_t i) {
    return validHandle(a) && i>=0 && i<AC_BONES ? a->names[i].c_str() : nullptr;
}
int32_t ac_bone_parent(const AC_Actor* a,int32_t i) {
    return validHandle(a) && i>=0 && i<AC_BONES ? a->parents[i] : -1;
}
const char* ac_part_name(int32_t i) {
    return i>=0 && i<AC_PARTS ? grab::Name(grab::Part(i)) : nullptr;
}

namespace {
json part(int i) {return i<0 ? json(nullptr) : json(ac_part_name(i));}
json xyz(Vec3 v) { return json::array({v.x,v.y,v.z}); }

template<size_t N> void vectorOut(float (&out)[N],const json& arr) {
    if(arr.size()!=N) throw std::runtime_error("vector size");
    for(size_t i=0;i<N;i++) {
        out[i]=arr.at(i).get<float>();
        if(!std::isfinite(out[i])) throw std::runtime_error("vector value");
    }
}
template<size_t N> void textOut(char (&out)[N],const json& v) {
    const auto& s=v.get_ref<const std::string&>();
    if(s.size()>=N) throw std::runtime_error("text size");
    std::memcpy(out,s.c_str(),s.size()+1);
}

bool sceneFrom(const AC_Frame& frame,desktop::Scene& s) {
    s.now=frame.time_s;
    s.grant=1;
    s.camera={frame.view,frame.projection,frame.width,frame.height};
    s.basis={frame.basis[0],frame.basis[1],frame.basis[2],frame.basis[3]};
    if((frame.joint_mask>>AC_PARTS) || !(std::abs(QuatLen(s.basis)-1)<.001f) ||
       !grab::detail::Projection{}.prepare(s.camera)) return false;
    s.basis=NormQ(s.basis);
    for(int i=0;i<AC_PARTS;i++) if(frame.joint_mask&(1u<<i)) {
        const auto& p=frame.joints[i];
        for(auto x:p) if(!std::isfinite(x)) return false;
        s.joints[i]=Vec3{p[0],p[1],p[2]};
    }
    return true;
}

json advance(AC_Actor& a,const json& input) {
    const auto *response=vm_tick(a.vm.get(),input.dump().c_str());
    if(!response) throw std::runtime_error("motion step");
    return json::parse(response);
}

void cameraTarget(AC_Actor& a,const desktop::Scene& s,const desktop::Vision& v,json& events) {
    if(events.empty()) return;
    auto& event=events.back();
    auto& h=a.hands;
    if(h.active()) {
        const int i=h.hand();
        const bool start=event.at("phase")=="start";
        const bool freeze=h.cursors[i].missing || v.clutched(i) || !v.fresh(s.ms);
        json sample=nullptr;
        if(!freeze) {
            const auto& p=v.palms[i];
            sample={{"x",p.x},{"y",p.y},{"curl",p.curl}};
        }
        if(start) {
            a.displayTarget=a.dragOrigin;
            a.displayX=h.cursors[i].x;
            a.displayY=h.cursors[i].y;
        }
        const auto pixel=advance(a,{{"cursor",{{"sample",sample},{"start",start},
                                        {"now",s.now*1000},{"at",v.atMs}}}});
        if(!start && !freeze && !pixel.is_null()) {
            const float x=pixel.at(0).get<float>()*s.camera.width;
            const float y=pixel.at(1).get<float>()*s.camera.height;
            Vec3 next;
            if(h.renderTarget(s,x,y,next)) {
                a.displayTarget=next;
                a.displayX=x;
                a.displayY=y;
            }
        }
    }
    // On release or a gap, keep the rendered target. Never snap to an unsmoothed sample.
    event["target"]=xyz(a.displayTarget-a.dragOrigin);
}

void solve(AC_Actor& a,const desktop::Scene& s,const desktop::Vision& v,bool switched,AC_Pose& out,const AC_GrabInput* host) {
    auto& h=a.hands;
    json events=json::array();
    auto send=[&](const grab::Event& e) {
        const auto& q=e.basis;
        if(e.phase==grab::Phase::Start) a.dragOrigin=e.target;
        const char* phase=e.phase==grab::Phase::Start?"start":e.phase==grab::Phase::Move?"move":"end";
        json event={{"v",1},{"type","grab"},{"point",{0,0,0}},{"id",e.id},{"seq",++a.sequence},{"phase",phase},{"bone",grab::Name(e.part)},
            {"target",xyz(e.target-a.dragOrigin)},{"source_to_world",{q.x,q.y,q.z,q.w}},
            {"t",s.now},{"cancelled",e.cancelled}};
        grab::appendGrabFields(event,e);
        events.push_back(std::move(event));
        return true;
    };
    json desktop;
    if(host) {
        if(host->phase!=AC_GRAB_IDLE) {
            grab::Event e{};
            if(host->phase==AC_GRAB_START) {
                ++a.id;
                a.hostStart=s.now;
                a.hostBasis=s.basis;
            }
            e.id=a.id;
            e.part=grab::Part(host->part);
            e.phase=host->phase==AC_GRAB_START ? grab::Phase::Start :
                    host->phase==AC_GRAB_MOVE ? grab::Phase::Move : grab::Phase::End;
            e.target={host->target[0],host->target[1],host->target[2]};
            e.basis=a.hostBasis;
            e.lift=host->lift!=0;
            e.cancelled=host->phase==AC_GRAB_CANCEL;
            if(e.phase==grab::Phase::End) e.pressSeconds=s.now-a.hostStart;
            send(e);
        }
        if(host->free_cursor) out.wave=a.hostWave.sample(host->x,host->y,s.ms);
        else a.hostWave.interrupt();
        desktop={{"notice",part(host->notice)},{"touch",part(host->touch)},
                 {"invite",part(host->invite)},{"wave",bool(out.wave)}};
        if(host->pet_active) desktop["pet"]=host->pet;
    } else {
        if(switched) {
            h.reset(s.now,send);
            a.head={};
        }
        h.step(s,v,a.id,send);
        if(!a.channel.empty()) cameraTarget(a,s,v,events);
        desktop={{"notice",part(h.notice)},{"touch",part(h.touch)},
                      {"invite",part(h.invite)},{"wave",h.wave}};
        if(h.pet) desktop["pet"]=*h.pet;
        if(v.fresh(s.ms) && (v.flags & desktop::Vision::FacingKnown))
            desktop["looking"]=bool(v.flags & desktop::Vision::Facing);
    }
    json observerPos=nullptr;
    if(!v.readable(s.ms)) a.head={};
    if(s.joints[AC_HIPS]) {
        std::optional<Vec3> eye;
        if(v.fresh(s.ms)) eye=a.head.sample(v,s.camera.view,*s.joints[AC_HIPS],s.basis);
        if(!eye) eye=observer::fromView(s.camera.view,*s.joints[AC_HIPS],s.basis);
        if(eye && Len(*eye)<1e4f) observerPos=xyz(*eye);
    }
    const json input={{"t",s.now},{"events",std::move(events)},{"observer",observerPos},
                      {"desktop",std::move(desktop)}};
    const auto r=advance(a,input);
    const auto& rot=r.at("rot");
    if(rot.size()!=AC_BONES) throw std::runtime_error("bone count");
    for(int i=0;i<AC_BONES;i++) vectorOut(out.rotations[i],rot.at(i));
    vectorOut(out.root_position,r.at("root").at("pos"));
    vectorOut(out.root_rotation,r.at("root").at("rot"));
    vectorOut(out.gaze,r.at("gaze"));
    const char* expr[]={"blink","surprised","sad","aa","ih","ou","oh"};
    for(int i=0;i<7;i++) out.expressions[i]=r.at("expr").at(expr[i]).get<float>();
    textOut(out.state,r.at("state"));
    textOut(out.focus,r.at("focus"));
    out.rigid=r.at("rigid").get<bool>();
    out.pet=r.at("pet").get<float>();
    const auto& points=r.at("points");
    if(points.size()!=AC_PARTS) throw std::runtime_error("point count");
    for(int i=0;i<AC_PARTS;++i) vectorOut(out.points[i],points.at(i));
    out.offer_part=r.at("offer")=="leftHand"?AC_LEFT_HAND:
                   r.at("offer")=="rightHand"?AC_RIGHT_HAND:-1;
    if(r.contains("planted")) {
        out.floor_mode=1;
        out.planted_mask=r.at("planted").get<uint32_t>();
    } else if(r.contains("fall")) {
        const auto& fall=r.at("fall");
        out.floor_mode=2;
        out.hip_height=fall.at("hip").get<float>();
        vectorOut(out.clearance,fall.at("lift"));
        vectorOut(out.pitch,fall.at("pitch"));
    }
    if(host) {
        const bool active=host->phase==AC_GRAB_START || host->phase==AC_GRAB_MOVE;
        a.hostPart=active && r.at("held")==part(host->part) ? host->part : -1;
        out.held_part=a.hostPart;
        out.held_hand=-1;
        out.touch=host->touch;
        out.hands[0].near_part=out.hands[1].near_part=-1;
        return;
    }
    // The body may have rejected a grab or fallen out of it. Do not let
    // the input state machine retain ownership after the solver released.
    if(h.active() && r.at("held")!=part(h.part())) h.reset(s.now,[](auto const&){return true;});
    out.held_part=h.part();
    out.held_hand=h.hand();
    out.touch=h.touch;
    out.wave=h.wave;
    out.lift_progress=h.liftProgress(s.now);
    for(int i=0;i<2;i++) {
        const auto& c=h.cursors[i];
        out.hands[i]={c.x,c.y,c.visible,c.closed,c.missing,c.nearPart};
        if(h.hand()==i && !a.channel.empty()) {
            out.hands[i].x=a.displayX;
            out.hands[i].y=a.displayY;
        }
    }
}

bool validGrab(const AC_Actor& a,const AC_GrabInput& g) {
    auto optionalPart=[](int p){return p>=-1 && p<AC_PARTS;};
    if(g.bytes!=sizeof(g) || !optionalPart(g.notice) || !optionalPart(g.touch) ||
       g.invite < -1 || g.invite>AC_RIGHT_HAND || (g.pet_active!=0 && g.pet_active!=1) ||
       !std::isfinite(g.pet) || std::abs(g.pet)>1 ||
       (g.lift && (g.lift!=1 || g.phase!=AC_GRAB_MOVE))) return false;
    if(g.free_cursor && (g.free_cursor!=1 || g.phase!=AC_GRAB_IDLE ||
       !(g.x>=0 && g.x<1 && g.y>=0 && g.y<1))) return false;
    if(g.phase==AC_GRAB_IDLE) return a.hostPart<0;
    if(g.phase<AC_GRAB_START || g.phase>AC_GRAB_CANCEL || g.part<0 || g.part>=AC_PARTS ||
       (g.lift && !grab::Liftable(grab::Part(g.part)))) return false;
    for(float x:g.target) if(!std::isfinite(x)) return false;
    if(g.phase!=AC_GRAB_START && !std::isfinite(Len(Vec3{g.target[0],g.target[1],g.target[2]}-a.dragOrigin)))
        return false;
    return g.phase==AC_GRAB_START ? a.hostPart<0 : a.hostPart==g.part;
}

int step(AC_Actor* actor,const AC_Frame* input,const AC_Vision* direct,
         bool camera,const wchar_t* name,AC_Pose* pose,const AC_GrabInput* host=nullptr) {
    if(!validHandle(actor) || !input || !pose) return AC_ARGUMENT;
    if(actor->failed) return AC_RUNTIME;
    if(!std::isfinite(input->time_s) || input->time_s<=actor->last || input->time_s<0) return AC_TIME;
    if(actor->last>=0 && actor->hostInput!=(host!=nullptr)) return AC_ARGUMENT;
    if(host && !validGrab(*actor,*host)) return AC_ARGUMENT;
    desktop::Scene scene{};
    if(!sceneFrom(*input,scene)) return AC_ARGUMENT;
    try {
        desktop::Vision sample{};
        if(camera && !name) name=interaction_local::defaultVisionName;
        if(camera && !*name) return AC_ARGUMENT;
        const bool switched=camera ? actor->channel!=name : !actor->channel.empty();
        scene.ms=input->now_ms;
        if(camera) {
            if(switched) {
                actor->camera={};
                actor->channel=name;
            }
            interaction_local::readVision(actor->camera,name);
            scene.ms=GetTickCount64();
            sample=actor->camera;
        } else if(direct) {
            if(direct->bytes!=sizeof(*direct) || direct->version!=1) return AC_ARGUMENT;
            std::memcpy(&sample,direct,sizeof sample);
        }
        if(!camera) {
            actor->channel.clear();
            actor->camera={};
        }
        AC_Pose output{};
        solve(*actor,scene,sample,switched,output,host);
        actor->hostInput=host!=nullptr;
        actor->last=scene.now;
        *pose=output;
        return AC_OK;
    } catch(...) {
        actor->failed=true; // partial tick cannot safely be retried
        return AC_RUNTIME;
    }
}
}

int32_t ac_step(AC_Actor* a,const AC_Frame* f,const AC_Vision* v,AC_Pose* p) {
    return step(a,f,v,false,nullptr,p);
}
int32_t ac_step_camera(AC_Actor* a,const AC_Frame* f,const wchar_t* name,AC_Pose* p) {
    return step(a,f,nullptr,true,name,p);
}

int32_t ac_step_grab(AC_Actor* a,const AC_Frame* f,const AC_GrabInput* input,AC_Pose* p) {
    if(!input) return AC_ARGUMENT;
    return step(a,f,nullptr,false,nullptr,p,input);
}
