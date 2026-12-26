// SPDX-FileCopyrightText: 2026 honxi1
// SPDX-License-Identifier: MIT

#include "awaken.h"
#include <math.h>
#include <stdio.h>
#include <string.h>

static int studio_example(void) {
    static const char init[]="{\"v\":1,\"op\":\"init\",\"trial\":true}";
    AC_Scene *scene=ac_scene_create(AC_ABI);
    if (!scene) return 4;
    const char *response=NULL;
    uint32_t length=0;
    int rc=ac_scene_step(scene,init,sizeof(init)-1,&response,&length);
    /* Consume the DLL-owned response before the next call or destroy. */
    int ok=rc==AC_OK && response && length && strstr(response,"\"frame\":")!=NULL;
    if (ok) printf("AwakenCore " AC_SDK_VERSION " scene initialized (%u bytes)\n",length);
    ac_scene_destroy(scene);
    return ok ? 0 : 5;
}

int main(void) {
    AC_Actor* actor=ac_create(AC_ABI,NULL);
    if (!actor) { puts("Unable to create actor"); return 1; }
    AC_Frame f={0};
    AC_Pose pose={0};
    f.width=800; f.height=600; f.basis[3]=1;
    f.view[0]=f.view[5]=f.view[10]=f.view[15]=1;
    f.projection[0]=.75f; f.projection[5]=1;
    f.projection[10]=-1.002f; f.projection[11]=-1; f.projection[14]=-.2002f;
    f.joint_mask=(1u<<AC_HIPS)|(1u<<AC_RIGHT_HAND);
    f.joints[AC_HIPS][2]=-3;
    f.joints[AC_RIGHT_HAND][0]=-1;
    f.joints[AC_RIGHT_HAND][2]=-3;

    AC_Vision hand={0};
    hand.bytes=sizeof hand; hand.version=1; hand.producer=1; hand.flags=AC_LEFT;
    hand.palms[0].x=.375f; hand.palms[0].y=.5f;
    int locked=0;
    for(int n=0;n<60;n++) {
        f.time_s=n/60.;
        hand.sequence=n+1;
        hand.captured_ms=f.now_ms=1000+n*1000/60;
        hand.palms[0].curl=n>=3 && n<50 ? 1.f : 0.f;
        int rc=ac_step(actor,&f,&hand,&pose);
        if(rc!=AC_OK) { printf("Frame %d error %d\n",n,rc); ac_destroy(actor); return 2; }
        if(pose.held_part==AC_RIGHT_HAND && pose.rigid) locked=1;
    }
    printf("%s, %d bones from %s, locked=%d released=%d\n",pose.state,
           AC_BONES,ac_bone_name(actor,0),locked,pose.held_part==-1);
    ac_destroy(actor);
    if (!locked || pose.held_part!=-1) return 3;

    /* No cursor, no projected hand. The host owns selection and lift. */
    actor=ac_create(AC_ABI,NULL);
    if (!actor) return 5;
    AC_GrabInput g={0};
    g.bytes=sizeof g;
    g.notice=g.touch=g.invite=-1;
    g.part=AC_RIGHT_HAND;
    f.joint_mask=1u<<AC_HIPS;
    g.phase=AC_GRAB_MOVE;
    int ok=ac_step_grab(actor,&f,&g,&pose)==AC_ARGUMENT;
    g.phase=AC_GRAB_START;
    ok=ok && ac_step_grab(actor,&f,&g,&pose)==AC_OK && pose.held_part==g.part;
    f.time_s+=.016;
    ok=ok && ac_step(actor,&f,NULL,&pose)==AC_ARGUMENT;
    ok=ok && ac_step_grab(actor,&f,&g,&pose)==AC_ARGUMENT;
    g.phase=AC_GRAB_MOVE;
    g.target[1]=.05f;
    ok=ok && ac_step_grab(actor,&f,&g,&pose)==AC_OK && pose.held_part==g.part;
    f.time_s+=.016;
    g.phase=AC_GRAB_CANCEL;
    ok=ok && ac_step_grab(actor,&f,&g,&pose)==AC_OK && pose.held_part==-1;
    ac_destroy(actor);
    if (!ok) return 6;
    printf("Host grab and cancellation passed\n");
    return studio_example();
}
