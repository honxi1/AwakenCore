// SPDX-License-Identifier: AGPL-3.0-only
import * as T from 'three';
import {isController} from './xr-hands.mjs';

const up=new T.Vector3(0,1,0);
const walkSpeed=1.05,turnSpeed=Math.PI/3,verticalSpeed=.6,dead=.18;
const amount=r=>T.MathUtils.clamp((r-dead)/(1-dead),0,1);

// WebXR reserves 0/1 for the touchpad and 2/3 for the thumbstick. Some
// runtimes expose a single pair. Never take the first pair on a four-axis pad.
function stick(sources,side){
  for(const key of sources){
    if(key.handedness!==side||!isController(key)||key.gamepad?.connected===false)continue;
    const axes=key.gamepad?.axes;
    if(!axes||axes.length<2)continue;
    const i=axes.length>=4?2:0,x=axes[i],y=axes[i+1];
    if(Number.isFinite(x)&&Number.isFinite(y))return {key,x,y,count:axes.length};
  }
  return null;
}

// The PICO 4 right-hand profile puts A and B at 4 and 5. Keep the
// trigger and squeeze for interaction. On a pad without those face buttons,
// only a clearly vertical thumbstick stroke changes height.
function elevation(sources,right){
  for(const key of sources){
    const pad=key.gamepad;
    if(key.handedness!=='right'||!isController(key)||!pad||pad.connected===false||
       (pad.mapping&&pad.mapping!=='xr-standard'))continue;
    const a=pad.buttons?.[4],b=pad.buttons?.[5];
    if(!a||!b)continue;
    const lower=a.pressed||a.value>=.6,raise=b.pressed||b.value>=.6;
    return {key,mode:'A/B',neutral:!lower&&!raise,speed:Number(raise)-Number(lower)};
  }
  if(!right)return;
  const {key,x,y}=right;
  const speed=Math.abs(x)<=dead?Math.sign(-y)*T.MathUtils.clamp((Math.abs(y)-.4)/.6,0,1):0;
  return {key,mode:'右摇杆',neutral:Math.abs(y)<=dead,speed};
}

function sticks(){
  let last,leftKey,rightKey,leftReady=false,rightReady=false;
  let heightKey,heightMode,heightReady=false,usedHeight;
  let leftAxes=0,rightAxes=0,distance=0,turned=0;
  function pause(){
    last=undefined;leftReady=rightReady=heightReady=false;
  }
  function step(now,sources,move){
    move.set(0,0,0);
    if(!sources){pause();return 0;}
    const seconds=(now-last)*.001;
    if(seconds>.24||seconds<0)pause();
    const dt=last===undefined?0:Math.min(seconds,.05);
    last=now;
    const left=stick(sources,'left'),right=stick(sources,'right');
    const vertical=elevation(sources,right);
    if(heightKey!==vertical?.key||heightMode!==vertical?.mode)heightReady=false;
    heightKey=vertical?.key;heightMode=vertical?.mode;
    if(leftKey!==left?.key)leftReady=false;
    if(rightKey!==right?.key)rightReady=false;
    leftKey=left?.key;rightKey=right?.key;
    if(left){
      leftAxes=Math.max(leftAxes,left.count);
      const r=Math.hypot(left.x,left.y);
      if(r<=dead)leftReady=true;
      else if(leftReady&&dt){
        const step=amount(r)*walkSpeed*dt;
        move.set(left.x/r*step,0,left.y/r*step);
        distance+=step;
      }
    }
    let turn=0;
    if(right){
      rightAxes=Math.max(rightAxes,right.count);
      if(Math.abs(right.x)<=dead)rightReady=true;
      else if(rightReady&&dt){
        turn=-Math.sign(right.x)*amount(Math.abs(right.x))*turnSpeed*dt;
        turned+=Math.abs(turn);
      }
    }
    if(vertical?.neutral)heightReady=true;
    else if(heightReady&&vertical?.speed&&dt){
      move.y=vertical.speed*verticalSpeed*dt;
      usedHeight=heightMode;
    }
    return turn;
  }
  return {step,pause,report(height){
    const cm=Math.round(height*100);
    return '摇杆轴 '+leftAxes+'/'+rightAxes+' · 行走 '+distance.toFixed(2)+' m · 转向 '+Math.round(T.MathUtils.radToDeg(turned))+'°'+
      (usedHeight?' · 视角升降 '+usedHeight+' · 高度偏移 '+(cm>0?'+':'')+cm+' cm':'');
  }};
}

// The rig maps the headset's metre-based reference space to the scene.
// Only locomotion and origin changes modify that mapping. Room-scale head
// motion is already in the XR poses, so it must never be added a second time.
export function trackingSpace(rig,floor){
  const rotation=new T.Quaternion(),offset=new T.Vector3(),head=new T.Vector3();
  const raw=new T.Vector3(),back=new T.Vector3(),move=new T.Vector3(),scratch=new T.Vector3();
  const first=new T.Vector3(),controls=sticks();
  let located=false,rebasing=false,previousEstimated,measured=false,maxShift=0;
  let yaw=0,bearing=0,height=0;
  function place(){
    rig.quaternion.copy(rotation);rig.position.copy(offset);rig.updateMatrixWorld(true);
  }
  function heading(){
    return Math.hypot(back.x,back.z)>.02?Math.atan2(back.x,back.z):bearing-yaw;
  }
  return {
    pause:controls.pause,
    get roomBearing(){return bearing-yaw;},
    reset(){located=false;rebasing=false;height=0;controls.pause();},
    rebase(){rebasing=located;controls.pause();},
    track(transform,estimated,now,sources){
      raw.copy(transform.position);
      back.set(0,0,1).applyQuaternion(transform.orientation);
      const nativeYaw=heading();
      const relocating=!located||rebasing||estimated!==previousEstimated;
      if(relocating){
        if(!located){
          yaw=-nativeYaw;head.set(0,1.58,1.22);
        }else if(rebasing){
          // The runtime changed its reference origin. Keep our world pose.
          yaw=bearing-nativeYaw;
        }
        if(floor&&!estimated&&raw.y>.25)head.y=raw.y+height;
        if(!estimated)first.copy(raw);
        rotation.setFromAxisAngle(up,yaw);
        offset.copy(head).sub(scratch.copy(raw).applyQuaternion(rotation));
        rebasing=false;located=true;previousEstimated=estimated;
        place();
      }else head.copy(raw).applyQuaternion(rotation).add(offset);
      if(!estimated){
        measured=true;
        maxShift=Math.max(maxShift,Math.hypot(raw.x-first.x,raw.z-first.z));
      }
      const turn=controls.step(now,sources,move);
      // Bound only the requested shift. Never clamp real room-scale motion
      // or add this height to each tracked hand a second time.
      if(move.y){
        move.y=move.y>0?Math.min(move.y,Math.max(0,2.70-head.y)):
          Math.max(move.y,Math.min(0,.25-head.y));
        height+=move.y;
      }
      if(turn||move.lengthSq()){
        // Rotate about the current head, including after a real-world step.
        // Integrate the horizontal stick motion at the middle of this turn.
        move.applyAxisAngle(up,nativeYaw+yaw+turn*.5);
        head.add(move);yaw+=turn;
        rotation.setFromAxisAngle(up,yaw);
        offset.copy(head).sub(scratch.copy(raw).applyQuaternion(rotation));
        place();
      }
      back.applyQuaternion(rotation);
      bearing=Math.hypot(back.x,back.z)>.02?Math.atan2(back.x,back.z):bearing+turn;
      return {observer:head.toArray(),view:[bearing,Math.asin(T.MathUtils.clamp(back.y,-1,1)),0]};
    },
    point(p){return new T.Vector3().copy(p).applyQuaternion(rotation).add(offset).toArray();},
    orientation(q){return new T.Quaternion().copy(q).premultiply(rotation);},
    ray(t){
      if(!t)return null;
      const d=new T.Vector3(0,0,-1).applyQuaternion(t.orientation);
      return {origin:this.point(t.position),direction:d.applyQuaternion(rotation).normalize().toArray()};
    },
    report(){return (measured?'头显平移 '+Math.round(maxShift*100)+' cm':'头显仅估算定位')+' · '+controls.report(height);}
  };
}
