cmake_minimum_required(VERSION 3.16)
if(CMAKE_SOURCE_DIR STREQUAL CMAKE_CURRENT_SOURCE_DIR)
  project(PoserCore LANGUAGES CXX)
  option(POSER_BUILD_TESTS "Build Poser Core tests" ON)
  if(POSER_BUILD_TESTS)
    enable_testing()
  endif()
endif()

set(POSER_JSON_INCLUDE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../core/cpp-core/third_party"
    CACHE PATH "Directory containing nlohmann/json.hpp")
if(NOT EXISTS "${POSER_JSON_INCLUDE_DIR}/nlohmann/json.hpp")
  message(FATAL_ERROR "Set POSER_JSON_INCLUDE_DIR to the parent of nlohmann/json.hpp")
endif()

find_package(Threads REQUIRED)
add_library(poser_core STATIC
  src/game_tasks.cpp
  include/poser/core/game_tasks.h
  include/poser/core/runtime_lifetime.h
  include/poser/core/frame_cadence.h
  include/poser/core/quat_math.h
  include/poser/core/ik_two_bone.h
  include/poser/core/pose_file.h
  include/poser/core/actor_feature_store.h
  include/poser/core/interaction_freeze.h
  include/poser/core/pose_session.h
  include/poser/core/joint_pose.h
  include/poser/core/pose_timeline.h
  include/poser/core/engine_connection.h
  include/poser/core/input_stream.h
  include/poser/core/grab_projection.h
  include/poser/core/pointer_hold.h
  include/poser/core/surface_picker.h
  include/poser/core/screen_hands.h
  include/poser/core/tracked_grab.h
  include/poser/core/movement_lease.h)
add_library(Poser::Core ALIAS poser_core)
target_compile_features(poser_core PUBLIC cxx_std_17)
target_include_directories(poser_core PUBLIC include "${POSER_JSON_INCLUDE_DIR}")
target_link_libraries(poser_core PUBLIC Threads::Threads)
set_target_properties(poser_core PROPERTIES POSITION_INDEPENDENT_CODE ON)
if(MSVC)
  # Match the host's mutex ABI even when the library is built independently.
  target_compile_definitions(poser_core PUBLIC _DISABLE_CONSTEXPR_MUTEX_CONSTRUCTOR)
  target_compile_options(poser_core PUBLIC /utf-8 PRIVATE /EHa)
endif()

if(POSER_BUILD_TESTS)
  foreach(test IN ITEMS test_poser_core test_pose_session test_engine_connection test_input_interaction)
    add_executable(${test} tests/${test}.cpp)
    target_link_libraries(${test} PRIVATE Poser::Core)
    add_test(NAME ${test} COMMAND ${test})
  endforeach()
endif()
