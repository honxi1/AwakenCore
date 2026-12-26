#include "math/quat_math.h"
#include "interaction/observer.h"
#include <cstdio>
#include <limits>

static bool near(Vec3 a, Vec3 b) { return Len(a-b)<2e-5f; }

int main() {
  int failures=0;
#define CHECK(...) do { if(!(__VA_ARGS__)){ std::printf("FAIL %d: %s\n",__LINE__,#__VA_ARGS__); ++failures; } } while(0)
  constexpr Vec3 x{1,0,0},y{0,1,0},z{0,0,1};
  constexpr float quarter=1.57079632679f;
  const float nan=std::numeric_limits<float>::quiet_NaN();
  CHECK(near(Norm({}),{}));
  CHECK(near(Norm({nan,1,2}),{}));
  CHECK(near(Norm({3e30f,4e30f,0}),{.6f,.8f,0}));
  CHECK(near(Norm({3e-30f,0,4e-30f}),{.6f,0,.8f}));
  CHECK(near(NormQ({0,0,0,0})*x,x));
  CHECK(near(NormQ({nan,0,0,1})*y,y));
  CHECK(near(Quat::AxisAngle({},quarter)*z,z));
  CHECK(near(Quat::AxisAngle(x,nan)*y,y));
  CHECK(near(Quat{0,0,5e30f,5e30f}*x,y));
  const Quat rz=Quat::AxisAngle(z*7,quarter);
  const Quat rx=Quat::AxisAngle(x,quarter);
  CHECK(near(rz*x,y));
  CHECK(near(rx*y,z));
  CHECK(near((rx*rz)*x,z));
  CHECK(near((rz*rx)*x,y));
  CHECK(near(Conj(rx*rz)*z,x));
  const Vec3 v{-3,.5f,7};
  for(int i=-25;i<=25;++i) {
    const auto q=Quat::AxisAngle({1,-2,float(i)},.13f*i);
    CHECK(std::abs(QuatLen(q)-1)<1e-6);
    CHECK(near(Conj(q)*(q*v),v));
    CHECK(std::abs(Len(q*v)-Len(v))<2e-5f);
    const auto offset=interaction::observer::fromWorldOffset(q*v,q);
    CHECK(offset && near(*offset,{-3,.5f,-7}));
  }
  std::printf("Quaternion math: %d failures\n",failures);
  return failures?1:0;
}
