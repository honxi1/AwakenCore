// SPDX-FileCopyrightText: 2026 honxi1
// SPDX-License-Identifier: AGPL-3.0-only

#pragma once
// Mirrored in Poser tests/ and AwakenCore cpp-core/tests/.
// Keep the fixtures identical. Each repository runs against its own headers.
#include "interaction/observer.h"
#include <cmath>
#include <cstdio>
#include <initializer_list>
#include <limits>

namespace spatial_contract {
namespace projection = interaction::grab;
namespace observer = interaction::observer;

inline int run() {
  int errors=0, checks=0;
  auto check=[&](bool ok,int line,const char* expression) {
    ++checks;
    if(!ok) {
      ++errors;
      std::printf("Spatial contract line %d: %s\n",line,expression);
    }
  };
#define SPATIAL_CHECK(...) check(bool((__VA_ARGS__)),__LINE__,#__VA_ARGS__)
  auto close=[](Vec3 a,Vec3 b) { return Len(a-b)<2e-5f; };
  const Vec3 x{1,0,0},y{0,1,0},z{0,0,1};
  constexpr float quarter=1.57079632679f;
  const auto yaw=Quat::AxisAngle(y,quarter);
  const auto pitch=Quat::AxisAngle(x,quarter);
  SPATIAL_CHECK(close(yaw*z,x));
  SPATIAL_CHECK(close((yaw*pitch)*y,x));
  SPATIAL_CHECK(close((pitch*yaw)*y,z));
  for(int i=-12;i<=12;++i) {
    const auto q=Quat::AxisAngle({1,-2,3},i*.25f);
    const Vec3 point{.25f,-1.5f,3};
    const auto world=q*point;
    SPATIAL_CHECK(std::abs(QuatLen(q)-1)<1e-6);
    SPATIAL_CHECK(std::abs(Len(world)-Len(point))<2e-5f);
    SPATIAL_CHECK(close(Conj(q)*world,point));
    const auto local=observer::fromWorldOffset(world,q);
    SPATIAL_CHECK(local && close(*local,{.25f,-1.5f,-3}));
  }

  // Camera at (8192,64,-4096). View handedness must not change its origin.
  const Vec3 hips{8190,63,-4095.5f};
  for(float sign:{-1.f,1.f}) {
    const float view[]={1,0,0,0, 0,1,0,0, 0,0,sign,0, -8192,-64,4096*sign,1};
    const auto offset=observer::fromView(view,hips,yaw);
    SPATIAL_CHECK(offset && close(*offset,{.5f,1,-2}));
  }
  const float nan=std::numeric_limits<float>::quiet_NaN();
  const float singular[16]={1,0,0,0, 0,0,0,0, 0,0,1,0, 0,0,0,1};
  SPATIAL_CHECK(!observer::fromView(singular,hips,yaw));
  SPATIAL_CHECK(!observer::fromWorldOffset({},yaw));
  SPATIAL_CHECK(!observer::fromWorldOffset(x,{0,0,0,0}));
  SPATIAL_CHECK(!observer::fromWorldOffset({nan,1,2},yaw));

  // Same relative pointer path at two resolutions, with an off-centre press.
  const float view[]={1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1};
  const float lens[]={.75f,0,0,0, 0,1,0,0, 0,0,-1.002f,-1, 0,0,-.2002f,0};
  for(float scale:{1.f,2.f}) {
    const projection::Camera camera{view,lens,800*scale,600*scale};
    float u=0,v=0;
    SPATIAL_CHECK(!projection::project(camera,z,u,v));
    SPATIAL_CHECK(projection::project(camera,{.5f,.25f,-3},u,v));
    SPATIAL_CHECK(std::abs(u-450*scale)<.001f && std::abs(v-275*scale)<.001f);
    projection::Drag drag{};
    SPATIAL_CHECK(projection::begin(drag,camera,{0,0,-3},409*scale,295*scale));
    Vec3 target{};
    for(float depth:{0.f,1.f,1.f,-1.f,0.f}) {
      const float distance=3+depth;
      const Vec3 expected{distance*.2f,distance*.1f,-distance};
      SPATIAL_CHECK(projection::move(drag,camera,469*scale,265*scale,target,depth));
      SPATIAL_CHECK(close(target,expected) && close(drag.last,expected));
      SPATIAL_CHECK(!projection::move(drag,camera,-1,265*scale,target,depth));
      SPATIAL_CHECK(!projection::move(drag,camera,469*scale,265*scale,target,nan));
      SPATIAL_CHECK(close(target,expected) && close(drag.last,expected));
    }
  }
#undef SPATIAL_CHECK
  std::printf("Spatial contract: %d checks, %d failures\n",checks,errors);
  return errors;
}
} // namespace spatial_contract
