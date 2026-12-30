#include "../native/mouse_input.h"
#include <vector>
#include <cassert>
using namespace ue4ss::input;
int main(){
    constexpr float view[]={1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1};
    constexpr float lens[]={.75f,0,0,0, 0,1,0,0, 0,0,-100.1f/99.9f,-1, 0,0,-20.f/99.9f,0};
    Scene scene{};
    scene.camera={view,lens,800,600};
    scene.joints[0]=Vec3{0,0,-3};
    Mouse m;
    std::vector<Event> events;
    auto at=[&](float x,bool down){
        scene.ms+=16;scene.now=scene.ms*.001;
        m.step(scene,x,300,down,[&](Event e){events.push_back(e);return true;});
    };
    using poser::input::Phase;
    at(400,false);at(400,true);
    if(events.empty()||events.front().phase!=Phase::Start||!events.front().mouse)return 1;
    at(425,true);
    if(events.back().phase!=Phase::Move)return 2;
    at(425,false);
    if(events.back().phase!=Phase::End||events.back().cancelled||events.back().lift)return 3;
    at(400,false);at(400,true);at(-1,true);
    if(events.back().phase!=Phase::End||!events.back().cancelled||events.back().lift)return 4;
}
