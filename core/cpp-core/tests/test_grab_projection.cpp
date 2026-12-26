#include "interaction/grab_projection.h"
#include "spatial_contract.h"
#include <cstdio>
#include <limits>

namespace grab = interaction::grab;
static int failures;
#define CHECK(test) do { if (!(test)) { ++failures; std::printf("FAIL line %d: %s\n",__LINE__,#test); } } while (0)
static bool nearPoint(Vec3 a,Vec3 b) { return Len(a-b)<.00005f; }
static constexpr float identity[16] = {
  1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1
};
// 90 degree vertical FOV, near .1 m, far 100 m.
static constexpr float perspective[16] = {
  .75f,0,0,0, 0,1,0,0, 0,0,-100.1f/99.9f,-1, 0,0,-20.f/99.9f,0
};
static constexpr grab::Camera front{identity,perspective,800,600};

static void fivePoints() {
  // Left/right hand, left/right shoulder, hips.
  const Vec3 joints[]={{-.6f,.9f,-2.5f},{.6f,.9f,-3.5f},
                       {-.2f,1.4f,-3},{.2f,1.4f,-3.1f},{0,.85f,-3}};
  for (auto joint : joints) {
    float x=0,y=0;
    CHECK(grab::project(front,joint,x,y));
    CHECK(std::abs(x-(400-300*joint.x/joint.z))<.0001f);
    CHECK(std::abs(y-(300+300*joint.y/joint.z))<.0001f);
    grab::Drag drag;
    Vec3 target;
    CHECK(grab::begin(drag,front,joint,x+9,y-5));
    CHECK(grab::move(drag,front,x+9,y-5,target));
    CHECK(nearPoint(target,joint));
    const Vec3 expected = joint+Vec3{-.2f*joint.z,-.1f*joint.z,0};
    CHECK(grab::move(drag,front,x+69,y-35,target));
    CHECK(nearPoint(target,expected));
    // Repeated solver steps and a moving joint do not move the target.
    for (int i=0; i<20; ++i) {
      joint.x+=.1f;
      CHECK(grab::move(drag,front,x+69,y-35,target));
      CHECK(nearPoint(target,expected) && nearPoint(drag.last,expected));
    }
  }
}

static void affineNoise() {
  float view[16]={1,0,0,1e-6f, 0,1,0,-1e-6f, 0,0,-1,1e-6f, 1378,-311,-541,1};
  const grab::Camera camera{view,perspective,800,600};
  const Vec3 joint{-1378,311,-538};
  float x=0,y=0;
  for (float w : {1.f-1e-6f,1.f+1e-6f}) {
    view[15]=w;
    CHECK(grab::project(camera,joint,x,y));
    CHECK(x==400 && y==300);
    CHECK(grab::project(camera,{-1378,311,-441.1f},x,y)); // just inside the far plane
    CHECK(!grab::project(camera,{-1378,311,-440},x,y));
  }
  view[15]=1.0001f;
  CHECK(!grab::project(camera,joint,x,y));
  view[15]=1;
  view[11]=-.01f;
  CHECK(!grab::project(camera,joint,x,y));
  view[11]=0;
  view[0]=0;
  view[12]=0; // singular, even though the point maps to the center
  CHECK(!grab::project(camera,joint,x,y));
}

static void closeDragFarFromOrigin() {
  const float view[16]={1,0,0,0, 0,1,0,0, 0,0,1,0, -9000,0,0,1};
  float proj[16];
  std::copy_n(perspective,16,proj);
  proj[0]=1.5f*9/16;
  proj[5]=1.5f;
  const grab::Camera camera{view,proj,3840,2160};
  grab::Drag drag;
  Vec3 target;
  CHECK(grab::begin(drag,camera,{9000,0,-1},1920,1080));
  for (int px=1;px<=200;++px) {
    CHECK(grab::move(drag,camera,float(1920+px),1080,target));
    CHECK(std::abs(double(target.x)-9000-px/1620.)<.0005 && target.y==0 && target.z==-1);
  }
}

static void worldPlane() {
  // Camera at (1,2,3) facing +X. A depth update must follow that axis.
  const float side[16]={0,0,-1,0, 0,1,0,0, 1,0,0,0, -3,-2,1,1};
  grab::Camera camera{side,perspective,800,600};
  grab::Drag drag;
  Vec3 target;
  CHECK(grab::begin(drag,camera,{4,2,3},400,300));
  CHECK(grab::move(drag,camera,500,300,target));
  CHECK(nearPoint(target,{4,2,4}));
  for (int i=0; i<2; ++i) {
    CHECK(grab::move(drag,camera,500,300,target,3));
    CHECK(nearPoint(target,{7,2,5})); // absolute, not integrated
  }
  CHECK(grab::move(drag,camera,400,300,target,-1));
  CHECK(nearPoint(target,{3,2,3}));
  // Rotate and translate the camera. The original plane remains x=4.
  const float angled[16]={.6f,0,-.8f,0, 0,1,0,0, .8f,0,.6f,0, 0,0,0,1};
  camera.view=angled;
  CHECK(grab::move(drag,camera,400,300,target));
  CHECK(nearPoint(target,{4,0,-3}));
  CHECK(grab::move(drag,camera,400,300,target,2));
  CHECK(nearPoint(target,{6,0,-4.5f}));
  CHECK(!grab::move(drag,front,400,300,target)); // ray parallel to x=4
  CHECK(nearPoint(target,{6,0,-4.5f}) && nearPoint(drag.last,target));
}

static void orthographic() {
  const float ortho[16]={.25f,0,0,0, 0,1.f/3,0,0, 0,0,-.1f,0, -.25f,0,-1,1};
  const grab::Camera camera{identity,ortho,800,600};
  float x=0,y=0;
  CHECK(!grab::project(camera,{0,0,1},x,y));
  CHECK(grab::project(camera,{1,0,-3},x,y));
  CHECK(x==400 && y==300);
  grab::Drag drag;
  Vec3 target;
  CHECK(grab::begin(drag,camera,{1,0,-3},408,300));
  CHECK(grab::move(drag,camera,508,200,target,1));
  CHECK(nearPoint(target,{2,1,-4}));
}

static void viewport() {
  // Camera yaw +90 degrees. An asymmetric inset puts the top edge 450 px
  // below the client origin, although the bottom edge is only 150 px up.
  // World to camera: right = -Z, up = +Y, forward = +X.
  const float view[16]={0,0,-1,0, 0,1,0,0, -1,0,0,0, -541,-311,-1378,1};
  grab::Camera camera{view,perspective,1600,1200,{.125f,.125f,.5f,.5f}};
  const Vec3 center{-1375,311,-541}, offset{-1375,311.5f,-542};
  float x=0,y=0;
  CHECK(grab::project(camera,center,x,y) && x==600 && y==750);
  CHECK(grab::project(camera,offset,x,y) && x==700 && y==700);
  grab::Drag drag;
  Vec3 target;
  CHECK(grab::begin(drag,camera,center,608,744));
  CHECK(grab::move(drag,camera,708,694,target) && nearPoint(target,offset));

  // Captured drags can continue through a letterbox bar. Neither an off-view
  // marker nor an off-view mouse-down can acquire a new grab there.
  CHECK(grab::move(drag,camera,1108,694,target));
  CHECK(nearPoint(target,{-1375,311.5f,-546}));
  CHECK(!grab::project(camera,target,x,y));
  CHECK(!grab::begin(drag,camera,target,999,700));
  CHECK(!grab::begin(drag,camera,center,1000,750));
  CHECK(!grab::begin(drag,camera,center,600,449));
  CHECK(grab::move(drag,camera,608,394,target));
  CHECK(nearPoint(target,{-1375,314.5f,-541}));
  CHECK(!grab::move(drag,camera,7,394,target)); // corrected X is outside the client
  CHECK(!grab::move(drag,camera,1600,394,target));
  CHECK(nearPoint(drag.last,target));

  // Resizing the client scales the viewport independently on each axis.
  camera.width=800;
  camera.height=900;
  CHECK(grab::project(camera,offset,x,y) && x==350 && y==525);
  CHECK(grab::move(drag,camera,x+8,y-6,target) && nearPoint(target,offset));
}

static void invalidInput() {
  const float nan = (std::numeric_limits<float>::quiet_NaN)();
  const float inf = (std::numeric_limits<float>::infinity)();
  float x=42,y=43;
  const Vec3 outside[]={{0,0,0},{0,0,1},{0,0,-.01f},{0,0,-101},{5,0,-1},{0,-5,-1},{nan,0,-2},{0,0,-inf}};
  for (Vec3 point : outside) CHECK(!grab::project(front,point,x,y));
  grab::Drag drag;
  const Vec3 joint{0,0,-3};
  Vec3 target{1,2,3};
  CHECK(!grab::move(drag,front,400,300,target));
  CHECK(grab::begin(drag,front,joint,410,300));
  float singular[16]={},bad[16]={},flat[16]={};
  // Valid center and clip.w, but clip.z == clip.w loses all depth.
  std::copy_n(perspective,16,flat);
  flat[10]=-1; flat[14]=0;
  bad[10]=nan;
  const grab::Camera invalid[]={{nullptr,perspective,800,600},{identity,nullptr,800,600},
      {identity,perspective,0,600},{identity,perspective,800,inf},{identity,singular,800,600},
      {bad,perspective,800,600},{identity,bad,800,600},{identity,flat,800,600}};
  for (const auto &c : invalid) {
    CHECK(!grab::project(c,joint,x,y));
    CHECK(!grab::begin(drag,c,joint,400,300));
    CHECK(!grab::move(drag,c,400,300,target));
  }
  const grab::Viewport invalidRects[]={{nan,0,1,1},{0,inf,1,1},{0,0,nan,1},{0,0,1,inf},
      {-.1f,0,.8f,1},{0,-.1f,1,.8f},{.2f,0,.9f,1},{0,.2f,1,.9f},
      {0,0,0,1},{0,0,1,-1},{0,0,.0001f,1},{0,0,1,.0001f}};
  for (const auto &rect : invalidRects) {
    auto c=front;
    c.rect=rect;
    CHECK(!grab::project(c,joint,x,y));
    CHECK(!grab::begin(drag,c,joint,400,300));
    CHECK(!grab::move(drag,c,400,300,target));
  }
  CHECK(!grab::begin(drag,front,joint,-1,300));
  CHECK(!grab::move(drag,front,5,300,target)); // corrected pixel outside
  CHECK(!grab::move(drag,front,801,300,target));
  CHECK(!grab::move(drag,front,nan,300,target));
  CHECK(!grab::move(drag,front,400,300,target,inf));
  CHECK(!grab::move(drag,front,400,300,target,-4));
  CHECK(x==42 && y==43 && nearPoint(target,{1,2,3}) && nearPoint(drag.last,joint));
  CHECK(grab::move(drag,front,410,300,target));
  CHECK(nearPoint(target,joint));
}

int main() {
  failures+=spatial_contract::run();
  fivePoints();
  affineNoise();
  closeDragFarFromOrigin();
  worldPlane();
  orthographic();
  viewport();
  invalidInput();
  std::printf("Grab projection: %d failures\n",failures);
  return failures ? 1 : 0;
}
