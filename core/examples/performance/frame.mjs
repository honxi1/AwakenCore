// SPDX-FileCopyrightText: 2026 honxi1
// SPDX-License-Identifier: MIT

// Stand-in for a host animator. +X points to the character's left.
export function standingFrame(time=0){
  const pose={
    hips:[0,.93,0],spine:[0,1.09,0],chest:[0,1.32,.008],
    neck:[0,1.45,.01],head:[0,1.6,.013],
    yaw:0,headYaw:0,headPitch:.015,roll:0,
    gaze:{x:0,y:0,blink:0,wide:0,phase:'idle',touch:0}
  };
  for(const side of ['left','right']){
    const s=side==='left'?1:-1;
    pose[side+'Hip']=[s*.096,.93,0];
    pose[side+'Knee']=[s*.114,.51,.10];
    pose[side+'Ankle']=[s*.112,.082,0];
    pose[side+'Toe']=[s*.125,.037,.15];
    pose[side+'Shoulder']=[s*.19,1.35,.008];
    pose[side+'Elbow']=[s*.27,1.08,-.035];
    pose[side+'Hand']=[s*.30,.86,.095];
  }
  return {time,state:'idle',pose,velocity:[0,0,0],steps:0,tension:0,grip:null,recovery:null};
}
