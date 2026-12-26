#include "../../native/grab_fields.h"
#include <cstdio>
#include <string_view>

int main() {
  using namespace interaction::grab;
  using Json=nlohmann::json;
  int failures=0;
  auto check=[&](bool ok,int line) {if(!ok){std::printf("FAIL line %d\n",line);++failures;}};
#define EXPECT(x) check((x),__LINE__)
  constexpr std::string_view names[]={"leftHand","rightHand","leftShoulder","rightShoulder",
    "hips","head","leftElbow","rightElbow","leftKnee","rightKnee","leftAnkle","rightAnkle","chest"};
  static_assert(sizeof(names)/sizeof(*names)==HandleCount(true));
  for(int i=0;i<HandleCount(true);++i) {
    const Part part=Part(i);
    EXPECT(Name(part)==names[i] && Supports(part,false)==(i<5));
    EXPECT(Liftable(part)==(part!=Part::Head && part!=Part::Chest));
  }
  Queue queue;
  Event e{4,173,Part::RightHand,Phase::Start,{},{},32};
  auto fields=[&]() {
    Event received;
    EXPECT(queue.push(e) && queue.pop(received));
    Json msg=Json::object();
    appendGrabFields(msg,received);
    return msg;
  };
  EXPECT(fields().empty());
  e.phase=Phase::Move;
  for(bool stale:{false,true}) for(bool lift:{false,true}) {
    e.stale=stale;
    e.lift=lift;
    const auto msg=fields();
    EXPECT(msg.size()==2 && msg.at("lift")==lift && msg.at("stale")==stale);
  }
  e.phase=Phase::End;
  EXPECT(fields().empty());
  e.pressSeconds=.28;
  e.tap=false;
  const auto end=fields();
  EXPECT(end.size()==2 && end.at("pressSeconds")==.28 && end.at("tap")==false);
  e.cancelled=true;
  EXPECT(fields().empty());
  for(int i=0;i<64;++i) EXPECT(queue.push(e));
  EXPECT(!queue.push(e) && queue.discardLost() && !queue.pop(e) && !queue.discardLost());
  std::printf("Grab stream: %d failures\n",failures);
  return failures?1:0;
}
