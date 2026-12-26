// SPDX-License-Identifier: AGPL-3.0-only
import * as T from 'three';

// Display-only transition for switching desktop demonstrations. Capture
// the last two *drawn* frames, including any unfinished previous switch.
export function demoTransition(avatar){
  const rig=['hips','spine','chest','upperChest','neck','head',
    ...['left','right'].flatMap(side=>['Shoulder','UpperArm','LowerArm','Hand','UpperLeg','LowerLeg','Foot'].map(n=>side+n))];
  const joints=rig.map(avatar.normalized).filter(Boolean).map(node=>({
    node,older:new T.Quaternion(),last:new T.Quaternion(),from:new T.Quaternion(),
    speed:new T.Quaternion(),base:new T.Quaternion()
  }));
  const zero=new T.Quaternion(),extra=new T.Quaternion();
  let age=null,interval=0,valid=0,fromY,lastY,baseY;
  return {
    start(keep){
      age=null;
      if(!keep||!valid){valid=0;return;}
      age=0;fromY=lastY;
      for(const j of joints){
        j.from.copy(j.last);
        if(valid>1&&interval>0&&interval<.09){
          j.speed.copy(j.older).invert().multiply(j.last);
          const angle=zero.angleTo(j.speed);
          if(angle>0)j.speed.slerp(zero,1-Math.min(1,interval*4/angle));
        }else j.speed.identity();
      }
    },
    restore(){
      if(baseY==null)return;
      for(const j of joints)j.node.quaternion.copy(j.base);
      avatar.group.position.y=baseY;baseY=null;
      avatar.syncBones();
    },
    draw(dt){
      if(age!=null){
        const u=age/.42,weight=1-T.MathUtils.smootherstep(u,0,1);
        baseY=avatar.group.position.y;
        avatar.group.position.y+=(fromY-baseY)*weight;
        for(const j of joints){
          j.base.copy(j.node.quaternion);
          // Decay a bounded continuation of outgoing rotation with zero end velocity.
          extra.copy(zero).slerp(j.speed,age*(1-u)**4/Math.max(.001,interval));
          j.node.quaternion.slerp(j.from,weight).multiply(extra);
        }
        avatar.syncBones();
        age=age+dt>=.42?null:age+dt;
      }
      for(const j of joints){j.older.copy(j.last);j.last.copy(j.node.quaternion);}
      valid++;interval=dt;lastY=avatar.group.position.y;
    }
  };
}
