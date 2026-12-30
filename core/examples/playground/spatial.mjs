// SPDX-License-Identifier: AGPL-3.0-only
// A camera never owns a drag. Each free hand has its own surface history.
import {handContact,tipFrame,sweptTouch,wristRadius,wristSurface,handPressure,combinedPressure} from './hand-contact.mjs';
import {RoomPins} from './xr-pins.mjs';
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const norm=v=>Math.hypot(...v);
const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
const valid=v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<100);
export const pixelsPerMetre=320;
export const project=([x,y])=>[x*pixelsPerMetre,-y*pixelsPerMetre];

// Sphere at the wrist plus a narrower capsule along the palm. The arm
// capsules fill the gap between joints but never outrank a wrist or shoulder.
function proximity(sample,t,margin=0){
  const axis=valid(t.end)?sub(t.end,t.center):null;
  const length2=axis&&dot(axis,axis);
  const segment=length2>1e-6&&length2<(t.width ? .22 : .60)**2;
  function score(p){
    const d=sub(p,t.center);
    if(t.normal)return Math.max(Math.abs(dot(d,t.across))/.135,
      Math.abs(d[1])/.05,Math.abs(dot(d,t.normal))/.06);
    const distance=norm(d)/(t.radius+margin);
    if(!segment)return distance;
    const u=Math.min(1,Math.max(0,dot(d,axis)/length2));
    const along=Math.hypot(d[0]-u*axis[0],d[1]-u*axis[1],d[2]-u*axis[2]);
    return Math.min(distance,along/((t.width??t.radius)+margin));
  }
  let best=score(sample.point);
  if(sample.tips)for(const tip of sample.tips)if(valid(tip))best=Math.min(best,score(tip));
  return best;
}

// A near contact wins over a distant ray, including for crossed arms.
// Keep the acquired socket until release, even if the head or aim rotates.
export function chooseTarget(sample,targets){
  let best=null,score=Infinity;
  for(const t of targets){
    if(t.surfaceOnly)continue;
    const distance=proximity(sample,t),cost=distance+(t.nearOnly?1:0);
    if(distance<=1&&cost<score){best=t;score=cost;}
  }
  if(sample.surface?.length&&!wrist(best)&&!best?.action){
    let closest=Infinity;
    for(const t of targets)if(wrist(t)){
      const distance=wristSurface(sample,t);
      if(distance<=1&&distance<closest){best=t;closest=distance;}
    }
  }
  if(best)return {...best,near:true};
  const ray=sample.ray;
  if(!ray||!valid(ray.origin)||!valid(ray.direction))return null;
  for(const t of targets){
    // An estimated grip may touch the avatar or point at room controls,
    // but its pointing ray alone must never grab a distant limb.
    if(t.nearOnly||sample.estimatedGrip&&!t.action)continue;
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
  update(j,now,roomWrist=j.wrist,bearing=0){
    const {thumb,index,wrist,middle,little}=j;
    if(!valid(thumb)||!valid(index)){this.swing=null;return null;}
    this.pinched=norm(sub(thumb,index))<(this.pinched ? .038 : .022);
    const point=index.map((v,i)=>(v+thumb[i])/2);
    const open=!this.pinched&&valid(wrist)&&valid(middle)&&valid(little)&&
      [index,middle,little].every(p=>p[1]>wrist[1]+.065)&&index[1]>1;
    return {point,pressed:this.pinched,wave:this.wave(open&&roomWrist,now,bearing)};
  }
  // Keep the room-space lateral axis from the start of the wave. Turning
  // the head or walking with a stick cannot make a stationary hand wave.
  wave(wrist,now,bearing=0){
    if(!valid(wrist)||now<this.next){this.swing=null;return false;}
    let s=this.swing;
    if(!s||now<s.time||now-s.time>240||now-s.start>1400||norm(sub(wrist,s.last))>.32){
      this.swing={start:now,time:now,last:wrist,x:0,origin:wrist,
        right:[Math.cos(bearing),0,-Math.sin(bearing)],dir:0,turns:0};
      return false;
    }
    s.last=wrist;s.time=now;
    const x=dot(sub(wrist,s.origin),s.right),dx=x-s.x;
    if(Math.abs(dx)>.09&&Math.sign(dx)!==s.dir){
      if(s.dir)s.turns++;
      s.x=x;s.dir=Math.sign(dx);
      if(s.turns>=2){this.next=now+1900;this.swing=null;return true;}
    }else if(Math.sign(dx)===s.dir)s.x=x;
    return false;
  }
}

// The existing interaction session owns dwell, caress, tap, lift, handoff,
// and release. Feed its fixed plane plus the independent third axis in metres.
export function spatialView(stage){
  return {
    scale:pixelsPerMetre,right:[1,0,0],up:[0,1,0],bearing:0,walkRoom:[1.2,1.2],
    // In a headset the hit already has depth. Desktop's flat pin lookup
    // could otherwise select an unrelated joint at the same screen XY.
    point:stage.point,faceAxes:stage.faceAxes,project:part=>project(stage.point(part)),
    projectPoint:project,spatialPins:true,
    handoff:stage.handoff,get pendingHand(){return stage.pendingHand;},
    pick(){return this.hit;},
    // Surface grips last until release. Only the wrist uses the lift timer,
    // and desktop's second dwell must never pin it after release.
    get nativeDwell(){return !!this.hit?.joined||!!this.hit?.directGrip||!!this.interaction?.press?.locked;}
  };
}

const wrist=hit=>hit?.zone==='palm'&&!hit.passive&&(hit.part==='leftHand'||hit.part==='rightHand');
const brush=hit=>hit?.near&&hit.part&&!hit.directGrip&&!hit.passive&&!wrist(hit);
export const arm=hit=>hit?.zone==='shoulder'||hit?.zone==='upperArm'||hit?.zone==='forearm';
const gripSite=hit=>hit&&!hit.passive&&(arm(hit)||hit.surfaceOnly&&
  ['waist','back','thigh','shin'].includes(hit.zone));
// Either control can close on a nearby surface. Preserve their distinct
// finger poses and digital edges for wrists and room controls. A generic
// one-frame click (including a completed squeeze) is not a held trigger.
export const triggerDown=s=>s.triggering||s.trigger>=.55;
export const gripDown=s=>s.gripping||s.squeeze>=.55;
export const squeezing=s=>s.controller&&(s.triggering||s.gripping||s.trigger>=.32||s.squeeze>=.32);
const touchRank=s=>(s.hit.zone==='hair'?0:2)+(s.contact.data.hand==='left'?0:1);
const sideOf=key=>key?.handedness==='left'||key?.handedness==='right'?key.handedness:null;
const independent=(a,b)=>a!==b&&(!sideOf(a)||sideOf(a)!==sideOf(b));
const reachDelta=.38;
const discontinuity=(s,c,now)=>!s||norm(sub(s.point,c.last))>reachDelta||now-c.time>240;
// Both flanks share the hips joint. Retain the contacted side as it moves.
const sameSurface=(a,b)=>a.part===b.part&&a.zone===b.zone&&
  (!a.facing||b.facing&&dot(a.facing,b.facing)>.65);

// Curl can remove the fingertip that just touched the sleeve. Remember only
// a real, recent contact on the same limb, never a pointing ray or hover.
function recentSite(s,prior,targets,now){
  if(!prior||now<prior.time||now-prior.time>120||norm(sub(s.point,prior.last))>=.045)return;
  const old=prior.target;
  const current=targets.find(t=>sameSurface(old,t));
  if(!current||norm(sub(current.center,old.center))>=.045||
     (old.end&&(!current.end||norm(sub(current.end,old.end))>=.045)))return;
  return {hit:current,point:prior.point};
}

function gripContact(s,contact,prior){
  if(contact?.swept)return;
  // The release margin smooths a brush but cannot create a new grip.
  let hit=contact?.data.depth>0?contact.target:null,point=contact?.data.point;
  if((s.edge||s.tryGrip)&&prior&&(!hit||sameSurface(prior.hit,hit)))
    ({hit,point}=prior);
  if(!gripSite(hit))return;
  // A little finger can graze the wrist hover sphere while the palm rests
  // higher on the sleeve. Check the surface before the fingers close.
  const pick=s.hit;
  if(pick?.near&&wrist(pick)&&(norm(sub(point,pick.center))<=pick.radius||
     norm(sub(s.point,pick.center))<=pick.radius||wristSurface(s,pick)<=1))return;
  return {hit,point};
}

// Loose sleeves and the outside of a boot can be several centimetres away
// from the joint capsules. Route a measured intersection back to the same
// semantic joint. Never extend the range of a ray or select on a sweep.
function surfaceContact(s,targets,previous,hand,now){
  if(!s.contacts?.length)return;
  let best,site;
  for(const c of s.contacts){
    if(c.swept||c.depth<.0001||best&&best.depth>=c.depth)continue;
    const side=c.site.startsWith('left')?'left':c.site.startsWith('right')?'right':null;
    if(!side)continue;
    const segment=c.site.slice(side.length);
    const zone=segment==='UpperArm'?'upperArm':segment==='Forearm'?'forearm':
      segment==='Thigh'?'thigh':segment==='Calf'||segment==='Foot'?'shin':null;
    if(!zone)continue;
    const target=targets.find(t=>t.zone===zone&&t.part?.startsWith(side));
    if(target){best=c;site=target;}
  }
  if(!best)return;
  const {point,normal,depth,velocity=[0,0,0],link}=best;
  const source=s.surface?.find(l=>l.segment===link)?.source??'palm';
  const continuing=previous&&sameSurface(previous.target,site);
  const move=continuing?sub(s.point,previous.last):[0,0,0];
  const data={hand,source,part:site.part,zone:site.zone,since:continuing?previous.data.since:now,
    point,normal,depth,velocity};
  if(arm(site))s.armGap=0;
  return {target:site,data,anchor:point,move,segment:link,continuing:!!continuing,last:s.point,time:now};
}

// Tracked hands must pinch at the thumb/index pair. A generic pressed bit,
// an estimated tip or a sleeve grazing the palm is insufficient.
function pinchContact(s,site,hand,now){
  if(!s.edge||s.controller||!s.tracked||(s.hit?.near&&s.hit.action))return;
  const index=s.skeleton?.['index-finger-tip'],thumb=s.skeleton?.['thumb-tip'];
  if(!index||!thumb||index.estimated||thumb.estimated||!valid(index.point)||!valid(thumb.point)||
     norm(sub(index.point,thumb.point))>.022)return;
  const tips=[index.point,null,null,null,thumb.point];
  const c=handContact({point:s.point,tips,tipRadii:s.tipRadii},[site.hit],null,hand,now);
  if(c?.data.depth>0)return {hit:site.hit,point:c.data.point};
}

function gripFraction({hit,point}){
  if(!valid(hit.end))return 0;
  const axis=sub(hit.end,hit.center);
  return Math.min(1,Math.max(0,dot(sub(point,hit.center),axis)/Math.max(1e-8,dot(axis,axis))));
}

// Store a material point in the segment's moving frame. A shoulder can
// own the pull while the fingers sit farther down the same sleeve.
function gripPatch(s,site,targets){
  const {hit}=site;
  let best,segment=hit,score=-Infinity;
  for(const c of s.contacts??[]){
    if(c.swept)continue;
    const side=c.site.startsWith('left')?'left':c.site.startsWith('right')?'right':null;
    let candidate=hit;
    if(arm(hit)){
      if(!side||!hit.part.startsWith(side)||!/UpperArm$|Forearm$/.test(c.site))continue;
      const zone=c.site.endsWith('UpperArm')?'upperArm':'forearm';
      candidate=targets.find(t=>t.zone===zone&&t.part.startsWith(side));
    }else if(hit.part==='hips'){
      if(!['hips','spine','trunk','belly'].includes(c.site))continue;
    }else if(!side||!hit.part.startsWith(side)||!/Thigh$|Calf$/.test(c.site))continue;
    if(!candidate?.end)continue;
    const rank=c.depth+(c.link<4 ? .026 : 0)-.4*norm(sub(c.point,site.point));
    if(rank>score){best=c;segment=candidate;score=rank;}
  }
  if(!best)return;
  const t=gripFraction({hit:segment,point:best.point}),axis=sub(segment.end,segment.center);
  const center=segment.center.map((x,i)=>x+t*axis[i]);
  const radial=sub(best.point,center);
  return {part:segment.part,zone:segment.zone,along:t,axis,radial,normal:best.normal};
}

// Reconcile finger curl with the digital edge, without ever moving the
// anchor. This history lasts only while the same controller stays tracked.
function controllerReach(s,prev,targets,now,free){
  if(!s.pressed&&s.near&&wrist(s.hit))return {hit:s.hit,last:s.point,time:now};
  if(prev?.hit&&now>=prev.time&&now-prev.time<=120&&norm(sub(s.point,prev.last))<.045){
    if(!s.pressed)return s.hit?.action?undefined:prev;
    const target=targets.find(t=>t.part===prev.hit.part);
    if(s.edge&&target&&norm(sub(target.center,prev.hit.center))<.045){
      if(!s.hit?.near||brush(s.hit))s.hit={...target,near:true};
      if(s.hit?.part===target.part&&prev.joint)s.wristEdge=true;
    }
  }
  // Squeezing slightly early may catch a first physical contact. A held
  // button crossing a second wrist, a menu or a distant ray cannot do so.
  if(!free||!s.pressed||s.hit?.action)return;
  if(s.edge&&!s.hit)return {last:s.point,time:now};
  if(!s.edge&&prev&&!prev.hit&&now-prev.time<=220&&!discontinuity(s,prev,now)){
    if(!s.near)return prev;
    s.edge=true;
  }
}

// A second distinct joint promotes the single pointer to two transient
// constraints. Only an explicit pin action can convert one into a fixed point.
const graspable=(hit,full)=>wrist(hit)||!!(full&&hit?.directGrip&&gripSite(hit));
const holding=(s,hit)=>!!s&&(hit.directGrip&&!hit.pinch?squeezing(s):s.pressed);
class GripPair {
  constructor(first,second,current,frame,session,now,pins,view,full){
    this.contacts=new Map();
    this.offsets={};
    this.full=full;
    this.view=view;
    this.frame=frame;
    this.pins=pins;
    // Pin before retiring the pointer. This keeps the existing lift and its
    // momentum if the first hand has already raised the character.
    this.capture(first,current.last,now);
    session.handle({type:'cancel',now});
    this.capture(second,second.point,now);
  }
  capture(s,start,now){
    const {part,center}=s.hit;
    const {pose,grip,anchors}=this.frame;
    // A re-grab edits the existing world target. The displayed joint can
    // still be catching up, or be limited by the reach of the other arm.
    const anchor=this.pins.fixed.has(part)&&anchors.find(a=>a.part===part);
    const locked=grip?.rigid&&pose.rigid?.part===part;
    const dragged=grip?.rigid&&grip.part===part;
    const base=anchor?.target??(locked?pose.rigid.target:dragged?grip.target:pose[part]);
    const pivot=s.hit.directGrip?this.view.point(part):center;
    this.offsets[part]=this.pins.offsets?.[part]??sub(pivot,base);
    const delta=sub(s.point,start);
    if(!anchor||norm(delta)>0)this.frame.queue('pin',part,add(base,delta));
    this.contacts.set(s.key,{part,hit:s.hit,start,base,last:s.point,time:now,fixed:!!anchor});
  }
  holds(part){
    return !!this.offsets[part];
  }
  drop(key,keep=false){
    const c=this.contacts.get(key);
    if(!c)return;
    if(!keep&&!c.fixed)this.frame.queue('unpin',c.part);
    delete this.offsets[c.part];
    this.contacts.delete(key);
  }
  clear(){
    for(const key of this.contacts.keys())this.drop(key);
  }
  get pinCandidate(){
    // Map insertion order follows acquisition, even when hands cross.
    let part;
    for(const c of this.contacts.values())if(!c.fixed)part=c.part;
    return part;
  }
  confirm(s,blocked){
    const {part}=this.contacts.get(s.key);
    this.pins.keep(part,this.offsets[part]);
    this.drop(s.key,true);
    if(s.pressed||squeezing(s))blocked.add(s.key);
  }
  step(now,inputs,targets,blocked,pin){
    // A new grip and X can arrive in the same XR frame.
    let joined;
    if(this.contacts.size===1){
      const key=this.contacts.keys().next().value;
      joined=inputs.find(x=>x.edge&&graspable(x.hit,this.full)&&independent(x.key,key)&&
        !this.holds(x.hit.part)&&valid(this.frame.pose[x.hit.part]));
      if(joined)this.capture(joined,joined.point,now);
    }
    const keep=pin?this.pinCandidate:null;
    for(const [key,c] of this.contacts){
      const s=inputs.find(x=>x.key===key);
      // Newly queued contacts first appear in the following solver frame.
      const lost=c.fixed?!this.pins.fixed.has(c.part):
        s!==joined&&this.frame.anchors&&!this.frame.anchors.some(a=>a.part===c.part);
      if(lost||discontinuity(s,c,now)||(!holding(s,c.hit)&&c.part!==keep)){
        if(s&&(s.pressed||squeezing(s)))blocked.add(key);
        this.drop(key,lost);
        continue;
      }
      // Retain the original material point even as the two hands cross.
      s.hit=c.hit.directGrip?c.hit:targets.find(t=>t.part===c.part);
      if(norm(sub(s.point,c.last))>0)this.frame.queue('pin',c.part,add(c.base,sub(s.point,c.start)));
      c.last=s.point;c.time=now;
      if(c.part===keep)this.confirm(s,blocked);
    }
  }
}

export class SpatialInput {
  pins=new RoomPins();
  get wristOffsets(){
    const kept=this.pins.offsets,moving=this.pair?.offsets;
    return kept&&moving?{...kept,...moving}:kept??moving;
  }
  get pinCandidate(){
    if(this.pair)return this.pair.pinCandidate;
    if(this.owner&&!this.owner.touch&&!this.pins.fixed.has(this.owner.hit.part)&&
       this.view.interaction.press?.grabbed)return this.owner.hit.part;
  }
  constructor(view){
    this.view=view;
    this.held=new Set();
    this.blocked=new Set();
    this.removed=new Set();
    this.reach=new Map();
    this.squeezes=new Map();
    this.sites=new Map();
    this.trails=new Map();
    this.contacts=new Map();
  }
  publish(){
    this.view.touches=Array.from(this.contacts.values(),c=>c.data)
      .sort((a,b)=>a.hand===b.hand?0:a.hand==='left'?-1:1);
  }
  holds(part){return this.owner?.hit.part===part||!!this.pair?.holds(part);}
  // A partially squeezed controller owns a short acquisition window even
  // before its digital edge. Losing the pose cannot restart that window.
  // Keep it separate from held so a later digital wrist press still works.
  blockMissing(samples){
    const check=key=>{
      if(samples.some(s=>s.key===key))return;
      this.blocked.add(key);
      const side=sideOf(key);
      if(side)this.removed.add(side);
    };
    for(const key of this.held)check(key);
    for(const key of this.squeezes.keys())if(!this.held.has(key))check(key);
  }
  remove(key,session,now){
    this.push=undefined;
    if(this.pins.key===key)this.pins.pause();
    const side=sideOf(key);
    if(side&&(this.held.has(key)||this.squeezes.has(key)||this.blocked.has(key)))this.removed.add(side);
    if(this.contacts.delete(key))this.publish();
    this.trails.delete(key);
    if(this.owner?.key===key){
      this.owner=this.view.hit=null;
      session.handle({type:'cancel',now});
    }
    if(this.pair){
      this.pair.drop(key);
      if(!this.pair.contacts.size)this.pair=null;
    }
    this.held.delete(key);this.blocked.delete(key);this.reach.delete(key);this.squeezes.delete(key);this.sites.delete(key);
  }
  cancel(session,now){
    this.push=undefined;
    this.pins.pause();
    this.pair?.clear();this.pair=null;
    this.blockMissing([]);
    this.held.clear();this.reach.clear();this.squeezes.clear();this.sites.clear();
    this.trails.clear();this.contacts.clear();this.publish();
    this.owner=this.view.hit=null;
    session.handle({type:'suspend',now});
  }
  promote(now,inputs,targets,session,frame,pin){
    const c=this.owner,press=session.interaction.press;
    if(!c||!graspable(c.hit,this.continuous)||!(press?.grabbed||press?.pinned)||!frame?.queue||frame.recovery)return false;
    const next=inputs.find(s=>s.edge&&independent(s.key,c.key)&&graspable(s.hit,this.continuous)&&
      s.hit.part!==c.hit.part);
    if(!next)return false;
    const first=inputs.find(s=>s.key===c.key);
    const hit=c.hit.directGrip?c.hit:targets.find(t=>t.part===c.hit.part);
    if(!hit||!holding(first,hit)||!valid(frame.pose?.[hit.part])||!valid(frame.pose?.[next.hit.part]))return false;
    first.hit=hit;
    this.pair=new GripPair(first,next,c,frame,session,now,this.pins,this.view,this.continuous);
    this.owner=this.view.hit=null;
    const keep=pin&&this.pair.pinCandidate;
    if(keep)this.pair.confirm(keep===hit.part?first:next,this.blocked);
    return true;
  }
  // The primary pointer still owns grab, lift and release. Touch updates
  // run before its early returns and never enqueue a second physical drag.
  sense(inputs,targets,now,canPush,allowPalm){
    const next=new Map(),used=new Set(),sites=new Map(),trails=new Map();
    // A trigger in empty space does not own the other hand. Finish both
    // contact queries before treating a same-frame squeeze as an empty one.
    const pending=allowPalm&&inputs.some(s=>s.pressed||squeezing(s))?[]:null;
    for(const s of inputs){
      s.contact=null;
      // An open hand can touch the forearm in the wrist's larger grab
      // volume. Preserve its hover cue and let a press claim it immediately.
      const overWrist=s.hit?.near&&wrist(s.hit);
      s.wristHover=null;
      // The grip origin can overlap hair while the displayed palm misses.
      // Only a real probe may start or continue a direct soft interaction.
      if(brush(s.hit)){s.hit=null;s.near=false;}
      if(this.blocked.has(s.key)||this.pair?.contacts.has(s.key)||
         (this.owner?.key===s.key&&!this.owner.touch&&(s.pressed||squeezing(s)||!this.owner.hit.directGrip))||
         (s.hit?.near&&(!overWrist||s.wristEdge||norm(sub(s.point,s.hit.center))<=wristRadius)))continue;
      const prev=this.contacts.get(s.key);
      if(s.pressed&&!s.edge&&!prev&&!s.controller)continue;
      const hand=sideOf(s.key)??s.hand??prev?.data.hand??(used.has('left')?'right':'left');
      if(used.has(hand)||used.size===2)continue;
      s.armGap=Infinity;
      let contact=handContact(s,targets,prev,hand,now,s);
      if(this.continuous&&!contact)contact=surfaceContact(s,targets,prev,hand,now);
      if(!contact&&!prev&&!overWrist){
        const trail=tipFrame(s,now);
        if(trail){
          contact=sweptTouch(s,targets,this.trails.get(s.key),trail,hand,now);
          if(!contact)trails.set(s.key,trail);
        }
      }
      // Do not interpret her own approach as a stroke along her sleeve.
      // Contacts on another surface or from the other hand still work.
      const link=this.invitation?.current;
      if(link?.key===s.key&&link.reached&&!s.pressed&&contact&&
        (contact.target.part===link.part||contact.target.part===link.side+'Elbow'))continue;
      const saved=this.sites.get(s.key),prior=recentSite(s,saved,targets,now);
      const site=gripContact(s,contact,prior);
      const pinch=site&&this.canAcquire(s)&&pinchContact(s,site,hand,now);
      if(site&&(s.tryGrip||pinch)){
        s.hit={...site.hit,near:true,directGrip:true,along:gripFraction(pinch||site),pinch:!!pinch,
          indexTrigger:!!s.controller&&triggerDown(s)};
        if(s.controller&&this.continuous)s.hit.patch=gripPatch(s,site,targets);
        s.edge=s.near=true;
        continue;
      }
      if(overWrist&&!site){
        if(s.edge)continue;
        // The rounded end of the forearm capsule extends past the joint.
        // Do not count a hand resting on the wrist itself as a new sleeve
        // stroke (and buzz) as soon as the grip is released.
        const t=contact?.target;
        const reach=this.reach.get(s.key);
        if(t?.zone==='palm'&&reach?.released!=null)continue;
        if(t?.zone==='forearm'&&valid(t.end)&&norm(sub(t.end,s.hit.center))<1e-4&&
           (norm(sub(contact.data.point,t.end))<=Math.hypot(t.radius,wristRadius)||
            now>=reach?.released&&now-reach.released<=240)){
          if(reach)reach.joint=true;
          continue;
        }
        s.wristHover=s.hit.part;
      }
      // Keep only a measured site on this controller. A missed frame may
      // bridge the squeeze, but must not prolong the touch or move the hand.
      if(s.controller&&!s.pressed){
        if(site&&contact?.data.depth>0){
          const {center,end}=contact.target;
          sites.set(s.key,{time:now,last:[...s.point],point:contact.data.point,
            target:{...contact.target,center:[...center],end:valid(end)?[...end]:null}});
        }else if(prior&&(!contact?.data.depth||sameSurface(prior.hit,contact.target))){
          // Fingers can roll into wrist hover while closing over a sleeve.
          // Keep the original time and point. A real wrist still wins.
          sites.set(s.key,saved);
        }
      }
      if(!contact)continue;
      if(canPush&&(!this.continuous||this.freeHand(s))){
        if(pending)pending.push([s,contact,prev]);
        else contact.pressure=handPressure(s,contact,prev,now,allowPalm);
      }
      s.contact=contact;s.near=true;
      s.hit={...contact.target,near:true,passive:!!(contact.swept||contact.target.passive)};
      next.set(s.key,contact);used.add(hand);
    }
    if(pending)for(const [s,contact,prev] of pending){
      const empty=inputs.every(x=>!x.pressed&&!squeezing(x)||
        !x.hit&&!x.contact&&!sites.has(x.key)&&!this.reach.get(x.key)?.hit&&independent(x.key,s.key));
      contact.pressure=handPressure(s,contact,prev,now,empty);
    }
    this.trails=trails;this.sites=sites;this.contacts=next;
    this.push=canPush?combinedPressure(next.values()):undefined;
    for(const s of inputs){
      const p=s.contact?.pressure;
      s.pushing=!!(this.push&&p?.force&&dot(this.push,p.dir)>0);
    }
    this.publish();
  }
  freeHand(s){
    return !this.blocked.has(s.key)&&!this.pair?.contacts.has(s.key)&&
      (this.owner?.key!==s.key||this.owner.touch)&&!s.pressed&&!squeezing(s)&&
      !s.hit?.directGrip&&!s.hit?.action;
  }
  canAcquire(s){
    if(this.pair)return this.continuous&&this.pair.contacts.size===1&&!this.pair.contacts.has(s.key);
    return !this.owner||this.owner.touch||this.continuous&&independent(s.key,this.owner.key);
  }
  step(now,samples,targets,session,action,frame){
    const v=this.view;
    v.interaction=session.interaction;
    const emit=(type,p,touchOnly=false)=>{
      const [x,y]=p?project(p):[0,0];
      session.handle({type,now,x,y,touchOnly});
    };
    const inputs=samples.filter(s=>valid(s.point)),reach=new Map(),squeezes=new Map();
    this.blockMissing(inputs);
    for(const s of inputs){
      s.hit=chooseTarget(s,targets);
      s.near=!!(s.hit?.near&&s.hit.part);
      const side=sideOf(s.key);
      if(!s.pressed&&!squeezing(s)){this.blocked.delete(s.key);if(side)this.removed.delete(side);}
      else if(side&&this.removed.has(side))this.blocked.add(s.key);
      s.edge=s.pressed&&!this.held.has(s.key)&&!this.blocked.has(s.key);
      s.tryGrip=s.wristEdge=false;
      if(this.blocked.has(s.key))continue;
      if(!s.controller){
        if(!s.pressed&&s.near&&wrist(s.hit)){
          const prev=this.reach.get(s.key);
          if(this.owner?.key===s.key&&this.owner.hit.part===s.hit.part||this.pair?.contacts.has(s.key)||
             prev?.released!=null&&prev.hit.part===s.hit.part)
            reach.set(s.key,{hit:s.hit,released:now});
        }
        continue;
      }
      const start=this.squeezes.get(s.key);
      if(gripDown(s)||triggerDown(s)){
        const free=this.canAcquire(s);
        // Allow the first 220 ms of a squeeze to meet the sleeve. Do not
        // re-acquire by holding the button across a release or another grip.
        s.tryGrip=free&&!(s.hit?.near&&s.hit.action)&&(!start||(start.free||s.edge)&&now>=start.time&&
          now-start.time<=220&&!discontinuity(s,start,now));
        squeezes.set(s.key,start??{time:now,last:s.point,free:s.tryGrip&&!s.hit?.action&&!wrist(s.hit)});
      }else if(start&&squeezing(s))squeezes.set(s.key,start);
      const prev=this.reach.get(s.key);
      const next=controllerReach(s,prev,targets,now,this.canAcquire(s));
      if(next?.hit&&!s.pressed){
        const held=this.pair?.contacts.get(s.key)?.part??
          (this.owner?.key===s.key?this.owner.hit.part:null);
        if(held===next.hit.part)next.released=now;
        else if(prev?.hit?.part===next.hit.part)next.released=prev.released;
      }
      if(next)reach.set(s.key,next);
    }
    this.reach=reach;
    this.squeezes=squeezes;
    // The XR surface stream distinguishes each open hand from a held one.
    // Keep the original exclusive behaviour for pointer-only hosts.
    const available=this.continuous?inputs.some(s=>this.freeHand(s)):
      (!this.owner||this.owner.touch)&&!frame?.grip&&
      !inputs.some(s=>s.pressed||squeezing(s)||this.blocked.has(s.key));
    const canPush=available&&!this.pair&&
      !frame?.anchors?.length&&!frame?.recovery&&!frame?.pose?.rigid&&
      !['landing','rise','suspended','locked','lying','brace','stumble'].includes(frame?.state);
    const allowPalm=this.continuous&&!frame?.grip&&!this.pins.fixed.size&&(!this.owner||this.owner.touch)&&
      !inputs.some(s=>s.hit?.directGrip||(s.pressed||squeezing(s))&&
        (!s.controller||s.key?.hand||s.ready===false||s.hit||s.contacts?.length||
         this.blocked.has(s.key)||this.owner?.key===s.key||
         // A squeeze may still acquire a limb within the original reach window.
         !Array.isArray(targets)||s.tips!=null&&!Array.isArray(s.tips)||
         targets.some(t=>t.part&&(t.normal||!valid(t.center)||!Number.isFinite(t.radius)||t.radius<=0||
           t.width!=null&&(!Number.isFinite(t.width)||t.width<=0)||proximity(s,t,reachDelta)<=1))));
    this.sense(inputs,targets,now,canPush,allowPalm);
    this.invitation?.update(now,inputs,targets,this,frame);
    this.held=new Set(inputs.filter(s=>s.pressed||s.hit?.directGrip||
      this.owner?.key===s.key&&this.owner.hit.directGrip&&squeezing(s)).map(s=>s.key));
    const pins=this.pins;
    const button=pins.sample(now,inputs,frame,v);
    const tool=inputs.find(s=>s.edge&&!s.contact&&s.key!==this.owner?.key&&
      !this.pair?.contacts.has(s.key)&&(s.hit?.action==='pin'||s.hit?.action==='unpin'));
    const command=button??tool?.hit.action;
    if(tool){tool.edge=false;tool.hit=null;}
    const pin=command==='pin';
    if(command==='unpin'&&pins.hover&&frame?.queue){
      const part=pins.hover;
      // This frame still reports the old anchor. A simultaneous grip must
      // not begin editing it and silently recreate it on the next move.
      for(const s of inputs)if(s.edge&&s.hit?.part===part){
        s.edge=false;s.hit=null;this.blocked.add(s.key);
      }
      if(this.owner?.hit.part===part&&!this.owner.touch){
        this.blocked.add(this.owner.key);
        emit('cancel');this.owner=v.hit=null;
      }
      frame.queue('unpin',part);
      pins.forget(part);pins.released++;
    }
    if(this.pair){
      this.pair.step(now,inputs,targets,this.blocked,pin);
      if(!this.pair.contacts.size)this.pair=null;
      return;
    }
    // An open hand can pet, but must never keep the soft pointer when
    // either hand deliberately takes a wrist or selects a tool.
    if(this.owner?.touch&&inputs.some(s=>s.edge&&s.hit&&(s.hit.directGrip||s.hit.near&&wrist(s.hit)||
       brush(this.owner.hit)&&(wrist(s.hit)||s.hit.action))||
       !this.owner.hit.near&&s.key===this.owner.key&&s.contact)){
      emit('cancel');this.owner=v.hit=null;
    }
    const current=this.owner;
    if(current){
      const keep=pin?this.pinCandidate:null;
      const s=inputs.find(s=>s.key===current.key);
      const press=v.interaction.press;
      const lost=!press||discontinuity(s,current,now)||(press.pinned&&!pins.fixed.has(current.hit.part));
      if(lost||(!keep&&(current.hit.directGrip&&!current.hit.pinch?!squeezing(s):!s.pressed&&!brush(current.hit)))){
        if(lost&&s&&(s.pressed||squeezing(s)))this.blocked.add(current.key);
        // An already fixed part stays fixed after repositioning. A second
        // grip is not the desktop double-click shortcut for removing it.
        emit(lost||v.interaction.press?.pinned?'cancel':'up',current.cursor,current.touch);
        this.owner=v.hit=null;
        return;
      }
      if(this.promote(now,inputs,targets,session,frame,pin))return;
      current.last=s.point;current.time=now;
      const delta=sub(s.point,current.start);
      current.cursor=brush(current.hit)&&s.contact?
        add(current.cursor,s.contact.move):add(current.origin,delta);
      const dz=delta[2]-current.depth;
      if(!current.touch&&Math.abs(dz)>(current.depthUsed ? .0015 : .018)){
        session.depth(-dz,[0,0,1]);
        current.depth=delta[2];current.depthUsed=true;
      }
      const target=targets.find(t=>sameSurface(current.hit,t));
      s.hit=current.hit.directGrip?current.hit:target??current.hit;
      v.hit=current.hit;
      if(current.touch){
        if(brush(current.hit)&&target&&s.contact?.target!==target){
          emit(s.contact?.target.passive?'cancel':'up',current.cursor,true);this.owner=v.hit=null;return;
        }
        if(!target||(!current.hit.near&&norm(sub(current.cursor,target.center))>target.radius*1.6)){
          emit('cancel');this.owner=v.hit=null;return;
        }
      }
      emit('move',current.cursor,current.touch);
      if(keep&&v.interaction.press?.grabbed){
        // The standard interaction session already calibrates lifted wrists
        // and commits a pin on modified release. No extra physics handle.
        const [x,y]=project(current.cursor);
        const commands=session.handle({type:'up',x,y,shiftKey:true,now});
        const target=commands?.find(c=>c[0]==='pin'&&c[1]===keep)?.[2];
        if(target){
          const locked=frame.pose.rigid;
          const offset=locked?.part===keep&&valid(locked.offset)?locked.offset:
            sub(v.point(keep),frame.pose[keep]);
          pins.keep(keep,offset);
        }
        if(s.pressed||squeezing(s))this.blocked.add(s.key);
        this.owner=v.hit=null;
      }
      return;
    }
    // A surviving contact does not become a second tap when the other hand
    // releases. Only fresh touches start a primary pointer interaction.
    let s=inputs.find(x=>x.edge&&wrist(x.hit))??inputs.find(x=>x.hit?.directGrip)??
      inputs.find(x=>x.edge&&x.hit&&!x.contact)??
      // The forearm can react while the wrist is highlighted. It does not
      // start a primary pointer or reserve that hand before the press.
      // Unpin can consume the hit while the physical touch is still visible.
      inputs.filter(x=>x.contact&&x.hit&&!x.hit.passive&&!x.wristHover&&!x.contact.continuing&&(!x.pressed||x.edge))
        .sort((a,b)=>touchRank(a)-touchRank(b))[0]??
      inputs.find(x=>x.hit?.near&&!x.pressed&&!x.contact)??inputs.find(x=>x.hit&&!x.pressed&&!x.contact);
    // The order of XRInputSourceArray is not a priority rule. Give an
    // exactly simultaneous pair a reproducible first joint.
    if(s?.edge&&wrist(s.hit)&&s.hit.part==='rightHand'){
      s=inputs.find(x=>x.edge&&x.hit?.part==='leftHand'&&independent(x.key,s.key))??s;
    }
    const hit=s?.hit;
    if(!this.held.size&&!this.contacts.size&&inputs.some(x=>x.wave))action('wave');
    if(!s||hit.action){
      if(v.hit)emit('leave');
      v.hit=null;
      if(s?.edge)action(hit.action);
      return;
    }
    v.hit=hit;
    if(!s.edge&&!brush(hit)){emit('move',hit.center);return;}
    const touch=hit.zone!=='palm'&&!hit.directGrip;
    emit('down',hit.center,touch);
    if(v.interaction.press)this.owner={key:s.key,start:s.point,last:s.point,origin:hit.center,
      cursor:hit.center,hit,touch,time:now,depth:0};
    this.promote(now,inputs,targets,session,frame,pin);
  }
}
