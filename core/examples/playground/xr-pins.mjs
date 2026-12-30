// SPDX-License-Identifier: AGPL-3.0-only
// Persistence is explicit. The solver also uses pins while both wrists are
// being dragged, so the frame's anchor count alone cannot indicate a lock.
const valid=p=>p?.length===3&&p.every(Number.isFinite);
const gap=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2]);
const down=b=>b.pressed||b.value>=.6;

export class RoomPins {
  fixed=new Set();
  hover=null;
  added=0;
  released=0;
  pause(){
    this.key=null;this.armed=false;this.hover=null;
  }
  clear(){
    this.pause();this.fixed.clear();this.offsets=undefined;
    this.added=this.released=0;
  }
  keep(part,offset){
    if(this.fixed.has(part))return;
    this.added++;
    this.fixed.add(part);
    // The avatar's shoulder sockets differ from the solver's. A wrist
    // and elbow each need their own calibration, in either grab order.
    if((part.endsWith('Hand')||part.endsWith('Elbow'))&&valid(offset)){
      this.offsets??={};
      this.offsets[part]=[...offset];
    }
  }
  forget(part){
    this.fixed.delete(part);
    if(this.offsets){
      delete this.offsets[part];
      if(!Object.keys(this.offsets).length)this.offsets=undefined;
    }
    if(this.hover===part)this.hover=null;
  }
  buttons(now,inputs){
    // Only the left face buttons. Require neutral on entry, after tracking
    // gaps and after an X+Y chord. A held X must not fix the other wrist.
    const key=inputs.find(s=>s.controller&&s.key.handedness==='left')?.key;
    const pad=key?.gamepad;
    if(!pad||pad.connected===false||(pad.mapping&&pad.mapping!=='xr-standard')||
       !pad.buttons?.[4]||!pad.buttons?.[5]){this.pause();return;}
    if(key!==this.key||now<this.time||now-this.time>240)this.armed=false;
    this.key=key;this.time=now;
    const x=down(pad.buttons[4]),y=down(pad.buttons[5]);
    const edge=this.armed&&x!==y;
    this.armed=!x&&!y;
    if(edge)return x?'pin':'unpin';
  }
  sample(now,inputs,frame,view){
    const previous=this.hover,button=this.buttons(now,inputs);
    this.hover=null;
    let nearest=.12;
    for(const part of this.fixed.keys()){
      if(!frame?.anchors?.some(a=>a.part===part)){this.forget(part);continue;}
      const point=view.point(part);
      if(!valid(point))continue;
      for(const s of inputs){
        let d=gap(point,s.point);
        if(s.tips)for(const tip of s.tips)if(valid(tip))d=Math.min(d,gap(point,tip));
        // A captured sleeve or leg is constrained at its joint. Allow a
        // hand touching that same segment to select it through the clothes.
        if(s.hit?.near&&s.hit.part===part&&!s.hit.passive)d=Math.min(d,.085);
        // If both wrists settle exactly under their controllers, keep the
        // highlighted ring through a numerical tie. Never extend its reach.
        if(d>=.12)continue;
        if(part===previous)d-=1e-6;
        if(d<nearest){nearest=d;this.hover=part;}
      }
    }
    return button;
  }
}
