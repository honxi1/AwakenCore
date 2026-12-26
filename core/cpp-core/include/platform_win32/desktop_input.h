#pragma once
#include "interaction/desktop_hands.h"

#ifdef _WIN32
#include <windows.h>
#include <cstring>
#include <string>

namespace interaction_local {
inline constexpr wchar_t defaultVisionName[]=L"Local\\AwakenCore.Vision.v1";

// No handles survive the poll. A lingering reader can hold a mapping alive
// after a publisher exits, so also verify the publisher's separate lease.
inline bool readVision(interaction::desktop::Vision &out,
                       const wchar_t *name=defaultVisionName) {
  using interaction::desktop::Vision;
  const auto disconnected=[&out]{ out=Vision{}; return false; };
  if(!name || !*name) return disconnected();
  const std::wstring channel(name);
  HANDLE lease=OpenMutexW(SYNCHRONIZE,FALSE,(channel+L".writer").c_str());
  if(!lease) return disconnected();
  CloseHandle(lease);

  HANDLE lock=OpenMutexW(SYNCHRONIZE|MUTEX_MODIFY_STATE,FALSE,(channel+L".lock").c_str());
  if(!lock) return disconnected();
  // On contention the previous sample is still subject to the capture-age
  // limit. The caller keeps one Vision per channel across consecutive polls.
  const DWORD state=WaitForSingleObject(lock,0);
  if(state==WAIT_TIMEOUT) {
    CloseHandle(lock);
    return out.readable(GetTickCount64()) || disconnected();
  }
  Vision next{};
  if(state==WAIT_OBJECT_0) {
    if(HANDLE data=OpenFileMappingW(FILE_MAP_READ,FALSE,name)) {
      if(auto view=MapViewOfFile(data,FILE_MAP_READ,0,0,sizeof(Vision))) {
        std::memcpy(&next,view,sizeof(next));
        UnmapViewOfFile(view);
      }
      CloseHandle(data);
    }
  }
  if(state==WAIT_OBJECT_0 || state==WAIT_ABANDONED) ReleaseMutex(lock);
  CloseHandle(lock);
  if(!next.readable(GetTickCount64())) return disconnected();
  out=next;
  return true;
}
} // namespace interaction_local
#endif
