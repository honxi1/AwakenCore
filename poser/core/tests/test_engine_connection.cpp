#include <poser/core/engine_connection.h>
#include <poser/core/pose_timeline.h>
#include <cstdio>
#include <functional>
#include <limits>
#include <stdexcept>

#define CHECK(c) do { if (!(c)) { std::fprintf(stderr, "line %d: %s\n", __LINE__, #c); return 1; } } while (0)

namespace {
struct Sample {
  std::uint64_t seq = 0;
  double sourceTime = 0, received = 0;
  float value = 0;
};
struct Pipe {
  unsigned sends=0, limit=0;
  bool startOk=true, receiveOk=true;
  std::function<void()> onRead;
  bool start(int endpoint) { return startOk && endpoint==5; }
  bool send(const std::string &tick) { ++sends; return tick=="tick"; }
  bool receive(std::string &line, unsigned ms) {
    limit=ms;
    if (onRead) onRead();
    line=sends ? "pose" : "hello";
    return receiveOk;
  }
  const char *error() const { return "transport failure"; }
};
}

int main() {
  poser::PoseTimeline<Sample,3> stream;
  const auto blend=[](Sample a,Sample b,float t,double at) {
    b.value=a.value+(b.value-a.value)*t;
    b.sourceTime=at;
    return b;
  };
  CHECK(stream.lastReceived(5)==5 && stream.sampleAt(8,4,blend).seq==0);
  CHECK(!stream.push({1,std::numeric_limits<double>::quiet_NaN(),1}));
  CHECK(stream.push({1,1,7,2}) && stream.clockOffset==6);
  CHECK(!stream.push({1,2,8,5}) && !stream.push({2,.5,8,2}));
  CHECK(stream.push({2,1.25,7.25,6}));
  CHECK(stream.sampleAt(7.625,4,blend).value==4);
  CHECK(stream.sampleAt(7.75,4,blend).value==6);
  CHECK(stream.sampleAt(30,4,blend).value==10);
  CHECK(stream.push({3,1.25,7.5,7}) && stream.count==2);
  CHECK(stream.clockOffset>6 && stream.clockOffset<6.25);
  CHECK(stream.push({4,1.5,7.6,8}) && stream.push({5,1.75,8,9}));
  CHECK(stream.count==3 && stream.frames[0].seq==3 && stream.lastReceived(0)==8);
  CHECK(!stream.push({2,1.75,8.5,0}) && !stream.alignment);
  CHECK(stream.push({1,2,9,3}) && stream.alignment==1 && stream.count==1);
  stream.clear();
  CHECK(stream.push({1,2,2.09,1},true) && stream.push({2,2.25,2.47,3},true));
  CHECK(stream.alignment==2 && stream.clockOffset==0 && stream.sampleAt(2.625,4,blend).value==2);
  CHECK(!stream.sampleAt(1,0,blend).seq);

  using Connection=poser::EngineConnection;
  constexpr poser::EngineTimeouts timeouts{4000,500,2};
  std::atomic<unsigned> epoch{0};
  std::atomic<std::uint64_t> grant{7};
  int received=0;
  auto hello=[](const std::string &s) { if (s!="hello") throw std::runtime_error("hello"); };
  auto reply=[&](const std::string &s) { if (s=="pose") ++received; };
  Pipe io;
  Connection c(epoch,timeouts);
  CHECK(c.connect(io,5,hello) && c.ready && io.limit==4000);
  CHECK(!c.connect(io,5,hello));
  CHECK(c.poll(1,0,0,7)==Connection::Step::Wait);
  CHECK(c.poll(1,0,1,0)==Connection::Step::Wait);
  CHECK(c.poll(1,0,1,7)==Connection::Step::Send);
  CHECK(!c.exchange(io,"tick",8,grant,reply) && io.sends==0);
  CHECK(c.exchange(io,"tick",7,grant,reply) && c.frames==1 && io.limit==500);
  io.onRead=[&]{ grant=8; };
  CHECK(!c.exchange(io,"tick",7,grant,reply) && received==1 && c.frames==1);
  io.onRead=[&]{ ++epoch; };
  CHECK(!c.exchange(io,"tick",8,grant,reply) && c.cancelled() && received==1);
  c.complete();
  CHECK(c.done && !c.ready && c.error.empty());

  Pipe bad;
  Connection launch(epoch,timeouts), late(epoch,timeouts), failed(epoch,timeouts);
  CHECK(!launch.connect(bad,0,hello) && !launch.ready && !launch.error.empty());
  bad.receiveOk=false;
  CHECK(!late.connect(bad,5,hello) && bad.limit==4000 && !late.ready);
  bad.receiveOk=true;
  CHECK(failed.connect(bad,5,hello));
  bad.receiveOk=false;
  CHECK(!failed.exchange(bad,"tick",8,grant,reply) && bad.limit==500);
  CHECK(!failed.ready && !failed.error.empty() && !failed.frames);
  Pipe next;
  Connection timeout(epoch,timeouts), stopped(epoch,timeouts);
  CHECK(timeout.connect(next,5,hello));
  CHECK(timeout.poll(3,1,0,8)==Connection::Step::Wait);
  CHECK(timeout.poll(3.01,1,0,8)==Connection::Step::End && !timeout.error.empty());
  next.onRead=[&]{ stopped.stop=true; };
  CHECK(!stopped.connect(next,5,hello) && !stopped.ready);

  using Result=poser::EngineHandoff::Result;
  poser::EngineHandoff change{6,2,.05};
  CHECK(change.poll(1,true,true,10)==Result::Wait);
  CHECK(change.poll(2,true,false,11)==Result::Wait);
  CHECK(change.poll(2.1,true,false,12)==Result::Wait);
  CHECK(change.poll(2.2,true,true,13)==Result::Wait);
  CHECK(change.poll(2.3,true,false,14)==Result::Wait);
  CHECK(change.poll(2.4,true,false,16)==Result::Resume);
  poser::EngineHandoff fallback{6,2,.05};
  CHECK(fallback.poll(4,true,false,-1)==Result::Wait);
  CHECK(fallback.poll(4.04,true,false,-1)==Result::Wait);
  CHECK(fallback.poll(4.06,true,false,-1)==Result::Resume);
  CHECK(fallback.poll(5,false,false,-1)==Result::Cancel);
  CHECK(fallback.poll(6,true,false,-1)==Result::Cancel);
  std::puts("Pose timeline, engine connection and handoff: PASS");
  return 0;
}
