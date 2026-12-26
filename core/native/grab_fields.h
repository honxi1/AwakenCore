#pragma once
#include "interaction/grab_event.h"
#include <nlohmann/json.hpp>

namespace interaction::grab {
inline void appendGrabFields(nlohmann::json& event,const Event& e) {
    if(e.phase==Phase::Move) {
        event["lift"]=e.lift;
        event["stale"]=e.stale;
    }
    if(e.phase==Phase::End && !e.cancelled) {
        if(e.pressSeconds>=0) event["pressSeconds"]=e.pressSeconds;
        if(!e.tap) event["tap"]=false;
    }
}
} // namespace interaction::grab
