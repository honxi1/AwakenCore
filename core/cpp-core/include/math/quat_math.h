#pragma once

#include <cmath>

// Right-handed active rotations. Quaternions are stored as (imaginary, real).
// This subset handles a camera basis and projected gestures. All angles are radians.
struct Vec3 {
  float x{}, y{}, z{};
  constexpr Vec3() = default;
  constexpr Vec3(float a, float b, float c) : x(a), y(b), z(c) {}

  constexpr Vec3 operator+(Vec3 rhs) const { return {x + rhs.x, y + rhs.y, z + rhs.z}; }
  constexpr Vec3 operator-(Vec3 rhs) const { return {x - rhs.x, y - rhs.y, z - rhs.z}; }
  constexpr Vec3 operator*(float scale) const { return {x * scale, y * scale, z * scale}; }
};

constexpr float Dot(Vec3 a, Vec3 b) {
  return a.x*b.x + a.y*b.y + a.z*b.z;
}

inline float Len(Vec3 v) {
  return std::hypot(v.x, v.y, v.z);
}

inline Vec3 Norm(Vec3 v) {
  // Double precision prevents squaring a tiny or large float from losing the axis.
  const double length = std::hypot(double(v.x), double(v.y), double(v.z));
  if (!(length > 0) || !std::isfinite(length)) return {};
  return {float(v.x/length), float(v.y/length), float(v.z/length)};
}

struct Quat {
  float x{}, y{}, z{}, w{1};
  constexpr Quat() = default;
  constexpr Quat(float i, float j, float k, float real) : x(i), y(j), z(k), w(real) {}

  static Quat AxisAngle(Vec3 axis, float radians) {
    const Vec3 unit = Norm(axis);
    if (Dot(unit, unit) == 0 || !std::isfinite(radians)) return {};
    const double half = double(radians) * 0.5;
    const Vec3 imaginary = unit * float(std::sin(half));
    return {imaginary.x, imaginary.y, imaginary.z, float(std::cos(half))};
  }
};

constexpr Quat Conj(Quat rotation) {
  return {-rotation.x, -rotation.y, -rotation.z, rotation.w};
}

inline double QuatLen(Quat q) {
  return std::sqrt(double(q.x)*q.x + double(q.y)*q.y +
                   double(q.z)*q.z + double(q.w)*q.w);
}

inline Quat NormQ(Quat q) {
  const double length = QuatLen(q);
  if (!(length > 0) || !std::isfinite(length)) return {};
  return {float(q.x/length), float(q.y/length), float(q.z/length), float(q.w/length)};
}

// Hamilton product: (u, s) (v, t) = (s v + t u + u cross v, s t - u dot v).
constexpr Quat operator*(Quat left, Quat right) {
  const Vec3 u{left.x, left.y, left.z};
  const Vec3 v{right.x, right.y, right.z};
  const Vec3 perpendicular{u.y*v.z-u.z*v.y, u.z*v.x-u.x*v.z, u.x*v.y-u.y*v.x};
  const Vec3 vector = v * left.w + u * right.w + perpendicular;
  return {vector.x, vector.y, vector.z, left.w*right.w - Dot(u,v)};
}

inline Vec3 operator*(Quat rotation, Vec3 position) {
  const Quat unit = NormQ(rotation);
  const Quat point{position.x, position.y, position.z, 0};
  const Quat result = (unit * point) * Conj(unit);
  return {result.x, result.y, result.z};
}
