// SPDX-License-Identifier: AGPL-3.0-only
// One metre-based contact stream for controllers and hands. A camera never owns a drag.
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const norm=v=>Math.hypot(...v);
const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
const valid=v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<100);
export const pixelsPerMetre=320;
export const project=([x,y])=>[x*pixelsPerMetre,-y*pixelsPerMetre];

// A near contact wins over a distant ray, including for crossed arms.
// Keep the acquired socket until release, even if the head or aim rotates.
export function chooseTarget(sample,targets){
  let best=null,score=Infinity;
  for(const t of targets){
    const delta=sub(t.center,sample.point);
    const distance=t.normal?Math.max(Math.abs(dot(delta,t.across))/.135,
      Math.abs(delta[1])/.05,Math.abs(dot(delta,t.normal))/.06):norm(delta)/t.radius;
    if(distance<=1&&distance<score){best=t;score=distance;}
  }
  if(best)return {...best,near:true};
  const ray=sample.ray;
  if(!ray||!valid(ray.origin)||!valid(ray.direction))return null;
  for(const t of targets){
    const d=sub(t.center,ray.origin),along=dot(d,ray.direction);
    if(along<.015||along>4)continue;
    let miss=norm(d.map((v,i)=>v-ray.direction[i]*along))/t.radius;
    if(t.normal){
      const distance=dot(d,t.normal)/dot(ray.direction,t.normal);
      if(!(distance>0&&distance<4))continue;
      const delta=d.map((v,i)=>v-distance*ray.direction[i]);
      miss=Math.max(Math.abs(dot(delta,t.across))/.135,Math.abs(delta[1])/.05);
    }
    const cost=miss+.24*along;
    if(miss<=1&&cost<score){score=cost;best=t;}
  }
  return best;
}

// Hysteresis keeps natural pinch tremor from toggling a constraint. A wave
// needs two reversals of a raised open hand, not a single reach for an object.
export class HandGesture {
  pinched=false;
  update(j,now){
    const {thumb,index,wrist,middle,little}=j;
    if(!valid(thumb)||!valid(index))return null;
    this.pinched=norm(sub(thumb,index))<(this.pinched ? .038 : .022);
    const point=index.map((v,i)=>(v+thumb[i])/2);
    const open=!this.pinched&&valid(wrist)&&valid(middle)&&valid(little)&&
      [index,middle,little].every(p=>p[1]>wrist[1]+.065)&&index[1]>1;
    let wave=false;
    if(!open||now<this.next)this.swing=null;
    else{
      const x=wrist[0];
      if(!this.swing||now-this.swing.start>1400)this.swing={start:now,x,dir:0,turns:0};
      const s=this.swing,dx=x-s.x;
      if(Math.abs(dx)>.09&&Math.sign(dx)!==s.dir){
        if(s.dir)s.turns++;
        s.x=x;s.dir=Math.sign(dx);
        if(s.turns>=2){wave=true;this.next=now+1900;this.swing=null;}
      }else if(Math.sign(dx)===s.dir)s.x=x;
    }
    return {point,pressed:this.pinched,wave};
  }
}

// The existing interaction session owns dwell, caress, tap, lift, handoff,
// and release. Feed its fixed plane plus the independent third axis in metres.
export function spatialView(stage){
  return {
    scale:pixelsPerMetre,right:[1,0,0],up:[0,1,0],bearing:0,walkRoom:[1.2,1.2],
    point:stage.point,project:part=>project(stage.point(part)),projectPoint:project,
    handoff:stage.handoff,get pendingHand(){return stage.pendingHand;},
    pick(){return this.hit;},
    // Desktop's second dwell would pin the wrist after the user lets go.
    get nativeDwell(){return !!this.interaction?.press?.locked;}
  };
}

const wrist=hit=>hit?.zone==='palm'&&(hit.part==='leftHand'||hit.part==='rightHand');
const sideOf=key=>key?.handedness==='left'||key?.handedness==='right'?key.handedness:null;
const independent=(a,b)=>a!==b&&(!sideOf(a)||sideOf(a)!==sideOf(b));
const discontinuity=(s,c,now)=>!s||norm(sub(s.point,c.last))>.38||now-c.time>240;

// The scene has a single soft pointer, plus native multi-point constraints.
// A second wrist promotes the grab to two solver pins. Measure the model
// offset at each wrist separately, since avatar and solver shoulders differ.
class WristPair {
  constructor(first,second,current,frame,session,now){
    this.contacts=new Map();
    this.offsets={};
    this.frame=frame;
    // Pin before retiring the pointer. This keeps the existing lift and its
    // momentum if the first hand has already raised the character.
    this.capture(first,current.last,now);
    session.handle({type:'cancel',now});
    this.capture(second,second.point,now);
  }
  capture(s,start,now){
    const {part,center}=s.hit;
    const {pose}=this.frame;
    const locked=this.frame.grip?.rigid&&pose.rigid?.part===part;
    const base=locked?pose.rigid.target:pose[part];
    this.offsets[part]=sub(center,base);
    this.frame.queue('pin',part,add(base,sub(s.point,start)));
    this.contacts.set(s.key,{part,start,base,last:s.point,time:now});
  }
  holds(part){
    return !!this.offsets[part];
  }
  drop(key){
    const c=this.contacts.get(key);
    if(!c)return;
    this.frame.queue('unpin',c.part);
    delete this.offsets[c.part];
    this.contacts.delete(key);
  }
  clear(){
    if(this.contacts.size)this.frame.queue('unpinAll');
    this.contacts.clear();this.offsets={};
  }
  step(now,inputs,targets,blocked){
    for(const [key,c] of this.contacts){
      const s=inputs.find(x=>x.key===key);
      if(!s?.pressed||discontinuity(s,c,now)){
        if(s?.pressed)blocked.add(key);
        this.drop(key);
        continue;
      }
      // Show the ray on the originally acquired wrist, including on crossing.
      s.hit=targets.find(t=>t.part===c.part);
      if(norm(sub(s.point,c.last))>0)this.frame.queue('pin',c.part,add(c.base,sub(s.point,c.start)));
      c.last=s.point;c.time=now;
    }
    if(this.contacts.size===1){
      const key=this.contacts.keys().next().value;
      const s=inputs.find(x=>x.edge&&wrist(x.hit)&&independent(x.key,key)&&!this.holds(x.hit.part));
      if(s)this.capture(s,s.point,now);
    }
  }
}

export class SpatialInput {
  constructor(view){
    this.view=view;
    this.held=new Set();
    this.blocked=new Set();
    this.removed=new Set();
  }
  holds(part){return this.owner?.hit.part===part||!!this.pair?.holds(part);}
  remove(key,session,now){
    const side=sideOf(key);
    if(side&&(this.held.has(key)||this.blocked.has(key)))this.removed.add(side);
    if(this.owner?.key===key)this.cancel(session,now);
    if(this.pair){
      this.pair.drop(key);
      if(!this.pair.contacts.size)this.pair=null;
    }
    this.held.delete(key);this.blocked.delete(key);
  }
  cancel(session,now){
    this.pair?.clear();this.pair=null;
    for(const key of this.held)this.blocked.add(key);
    this.held.clear();
    this.owner=this.view.hit=null;
    session.handle({type:'suspend',now});
  }
  promote(now,inputs,targets,session,frame){
    const c=this.owner;
    if(!c||!wrist(c.hit)||!session.interaction.press?.grabbed||!frame?.queue||frame.recovery)return false;
    const next=inputs.find(s=>s.edge&&independent(s.key,c.key)&&wrist(s.hit)&&s.hit.part!==c.hit.part);
    if(!next)return false;
    const first=inputs.find(s=>s.key===c.key);
    const hit=targets.find(t=>t.part===c.hit.part);
    if(!hit||!first?.pressed||!valid(frame.pose?.[hit.part])||!valid(frame.pose?.[next.hit.part]))return false;
    first.hit=hit;
    this.pair=new WristPair(first,next,c,frame,session,now);
    this.owner=this.view.hit=null;
    return true;
  }
  step(now,samples,targets,session,action,frame){
    const v=this.view;
    v.interaction=session.interaction;
    const emit=(type,p,touchOnly=false)=>{
      const [x,y]=p?project(p):[0,0];
      session.handle({type,now,x,y,touchOnly});
    };
    const inputs=samples.filter(s=>valid(s.point));
    for(const s of inputs){
      s.hit=chooseTarget(s,targets);
      const side=sideOf(s.key);
      if(!s.pressed){this.blocked.delete(s.key);if(side)this.removed.delete(side);}
      else if(side&&this.removed.has(side))this.blocked.add(s.key);
      s.edge=s.pressed&&!this.held.has(s.key)&&!this.blocked.has(s.key);
    }
    for(const key of this.held)if(!inputs.some(s=>s.key===key))this.blocked.add(key);
    this.held=new Set(inputs.filter(s=>s.pressed).map(s=>s.key));
    if(this.pair){
      this.pair.step(now,inputs,targets,this.blocked);
      if(!this.pair.contacts.size)this.pair=null;
      return;
    }
    const current=this.owner;
    if(current){
      const s=inputs.find(s=>s.key===current.key);
      const lost=!v.interaction.press||discontinuity(s,current,now);
      if(lost||!s.pressed){
        if(lost&&s?.pressed)this.blocked.add(current.key);
        emit(lost?'cancel':'up',current.cursor,current.touch);
        this.owner=v.hit=null;
        return;
      }
      if(this.promote(now,inputs,targets,session,frame))return;
      current.last=s.point;current.time=now;
      const delta=sub(s.point,current.start);
      current.cursor=add(current.origin,delta);
      const dz=delta[2]-current.depth;
      if(!current.touch&&Math.abs(dz)>(current.depthUsed ? .0015 : .018)){
        session.depth(-dz,[0,0,1]);
        current.depth=delta[2];current.depthUsed=true;
      }
      const target=targets.find(t=>t.part===current.hit.part);
      s.hit=target??current.hit;
      v.hit=current.hit;
      if(current.touch){
        if(!target||norm(sub(current.cursor,target.center))>target.radius*1.6){
          emit('cancel');this.owner=v.hit=null;return;
        }
      }
      emit('move',current.cursor,current.touch);
      return;
    }
    let s=inputs.find(x=>x.edge&&x.hit)??inputs.find(x=>x.hit?.near&&!x.pressed)??inputs.find(x=>x.hit&&!x.pressed);
    // The order of XRInputSourceArray is not a priority rule. Give an
    // exactly simultaneous pair a reproducible first joint.
    if(s?.edge&&wrist(s.hit)&&s.hit.part==='rightHand'){
      s=inputs.find(x=>x.edge&&x.hit?.part==='leftHand'&&independent(x.key,s.key))??s;
    }
    const hit=s?.hit;
    if(!this.held.size&&inputs.some(x=>x.wave))action('wave');
    if(!s||hit.action){
      if(v.hit)emit('leave');
      v.hit=null;
      if(s?.edge)action(hit.action);
      return;
    }
    v.hit=hit;
    if(!s.edge){emit('move',hit.center);return;}
    const touch=hit.zone!=='palm';
    emit('down',hit.center,touch);
    if(v.interaction.press)this.owner={key:s.key,start:s.point,last:s.point,origin:hit.center,
      cursor:hit.center,hit,touch,time:now,depth:0};
    this.promote(now,inputs,targets,session,frame);
  }
}
