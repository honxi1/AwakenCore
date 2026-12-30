// SPDX-License-Identifier: AGPL-3.0-only
// All geometry is in the same world metres as the displayed wrist. The
// invitation never owns a grab, an anchor or a locomotion target.
import {Vector3 as V} from 'three';

const valid=p=>p?.length===3&&p.every(Number.isFinite);
const vector=p=>new V().fromArray(p);
const wrist=(targets,part)=>targets.find(t=>t.part===part&&t.zone==='palm'&&!t.passive);
const open=s=>!s.pressed&&!s.triggering&&!s.gripping&&(s.trigger??0)<.22&&(s.squeeze??0)<.22;

export function palmFrame(s){
  const p=s.palm;
  if(!valid(p?.a)||!valid(p.b)||!valid(p.heel))return null;
  const center=vector(p.a).lerp(vector(p.b),.5);
  const along=center.clone().sub(vector(p.heel));
  const across=vector(p.a).sub(vector(p.b)).multiplyScalar(s.hand==='left'?-1:1);
  if(along.lengthSq()<.0001||across.lengthSq()<.0002)return null;
  const back=along.normalize().clone().cross(across.normalize());
  if(back.lengthSq()<.35)return null;
  return {center,along,back:back.normalize()};
}

function candidate(s,view,frame){
  if(!open(s)||s.wave||s.hit?.near&&s.hit.zone!=='palm'||s.contact||s.hit?.action)return;
  const p=palmFrame(s);
  if(!p)return;
  const {center,along}=p;
  // A downward resting hand, a wave and fingertips curling into a fist
  // are not invitations. Require the hand to point towards the avatar.
  const yaw=frame.pose.yaw,forward=new V(Math.sin(yaw),0,Math.cos(yaw));
  if(along.dot(forward)>-.32||Math.abs(along.y)>.79||
    ![0,1,3].every(i=>valid(s.tips?.[i])&&vector(s.tips[i]).sub(center).dot(along)>.045))return;
  const chest=view.point('chest');
  if(!valid(chest))return;
  const offset=center.clone().sub(vector(chest)),depth=offset.dot(forward);
  if(depth<.205||depth>.56)return;
  const x=offset.x*forward.z-offset.z*forward.x;
  const side=x>0||x===0&&s.hand==='right'?'left':'right';
  const part=side+'Hand',base=view.point(side+'Shoulder'),elbow=view.point(side+'Elbow'),hand=view.point(part);
  if(![base,elbow,hand].every(valid)||center.distanceTo(vector(hand))<.145)return;
  const arm=vector(base).distanceTo(vector(elbow))+vector(elbow).distanceTo(vector(hand));
  const distance=center.distanceTo(vector(base));
  if(center.y<base[1]-.43||center.y>base[1]+.03||distance>arm+.045)return;
  return {side,part,key:s.key,p,distance};
}

// Only the hand that invited can take the offered palm. Compare the two
// physical palm centres, not the ray, the hover sphere or the grip button.
function closeEnough(view,c,p){
  const hand=view.point(c.part),mid=view.point(c.side+'MiddleProximal');
  return valid(hand)&&valid(mid)&&vector(hand).lerp(vector(mid),.72).distanceTo(p.center)<.079;
}

export class HandInvitation {
  constructor(){this.clear();}
  clear(){
    this.current=this.pending=this.pose=this.rest=null;
    this.next=0;
  }
  end(now,frame){
    if(frame.state==='offer'&&this.current?.side===frame.pose.offer?.side)frame.queue('cancelOffer');
    const c=this.current;
    if(c?.reached)this.rest={key:c.key,center:c.p.center.clone()};
    this.current=this.pending=null;
    this.next=now+850;
    if(this.pose){
      this.pose.fade=now;
      this.pose.startCurl=this.pose.curl;
    }
  }
  update(now,inputs,targets,input,frame){
    if(!frame?.pose||!frame.queue)return;
    const {view,owner,pair}=input;
    const busy=frame.anchors?.length||frame.recovery||pair||frame.pose.rigid||frame.pose.ragdoll;
    const c=this.current;
    if(busy||owner&&!owner.hit.joined||frame.grip&&!frame.grip.offered){
      if(c)this.end(now,frame);
      this.pose=this.pending=null;
      return;
    }
    if(!c){
      if(this.pose){
        const w=Math.max(0,1-(now-this.pose.fade)/260);
        this.pose.weight=this.pose.start*w*w*(3-2*w);
        this.pose.curl=this.pose.startCurl*w*w;
        const s=inputs.find(s=>s.key===this.rest?.key);
        if(s&&open(s)&&!s.contact&&palmFrame(s)?.center.distanceTo(this.pose.center)<.09)s.meeting=this.pose;
        if(!w)this.pose=null;
      }
      if(this.rest){
        const s=inputs.find(s=>s.key===this.rest.key);
        if(!s||!open(s)||!(palmFrame(s)?.center.distanceTo(this.rest.center)<.12))this.rest=null;
      }
      if(frame.state!=='idle'||frame.pose.offer||now<this.next||input.contacts.size||
        inputs.some(s=>!open(s)||s.wave||input.blocked.has(s.key))){
        this.pending=null;return;
      }
      const best=inputs.filter(s=>s.key!==this.rest?.key).map(s=>candidate(s,view,frame)).filter(Boolean)
        .sort((a,b)=>a.distance-b.distance||a.side.localeCompare(b.side))[0];
      const prev=this.pending;
      if(!best){this.pending=null;return;}
      if(best.key!==prev?.key||best.part!==prev.part||now<prev.last||now-prev.last>180||
        prev.p.center.distanceTo(best.p.center)>.052){
        this.pending={...best,since:now,last:now};return;
      }
      prev.last=now;
      if(now-prev.since<260)return;
      frame.queue('offer',best.part);
      this.current={...best,since:now,last:now,origin:best.p.center.clone()};
      this.pending=null;
      return;
    }
    const s=inputs.find(s=>s.key===c.key),p=s&&palmFrame(s);
    const dt=now-c.last;
    if(!p||dt<0||dt>240||input.blocked.has(c.key)||p.center.distanceTo(c.p.center)>.29){
      this.end(now,frame);return;
    }
    c.last=now;
    const held=owner?.key===s.key&&owner.hit.joined&&frame.grip?.offered;
    const offer=frame.pose.offer;
    if(held){
      if(!s.pressed){
        this.end(now,frame);
        s.meeting=this.pose;
        return;
      }
      c.closed??=now;
    }else if(!c.reached&&frame.state==='idle'&&now-c.since<200)return;
    else if(frame.state!=='offer'||offer?.side!==c.side||offer.phase==='withdraw'||c.closed!=null){
      this.end(now,frame);return;
    }else{
      c.reached=true;
      const target=wrist(targets,c.part);
      if(!target||p.center.distanceTo(vector(view.point(c.side+'Shoulder')))>.64||
        p.center.distanceTo(c.origin)>.24||s.wave||
        s.hit?.action||s.contact&&s.contact.target.part!==c.part){
        this.end(now,frame);return;
      }
      // An early press still behaves like a normal wrist/body grab.
      if(offer.weight>.48&&closeEnough(view,c,p)){
        s.hit={...target,near:true,joined:true};
        s.near=true;
      }else if(s.pressed){this.end(now,frame);return;}
    }
    const mix=-Math.expm1(-dt/38);
    c.p.center.lerp(p.center,mix);
    c.p.along.lerp(p.along,mix).normalize();
    c.p.back.lerp(p.back,mix).normalize();
    const weight=held?Math.min(1,(this.pose?.weight??1)+dt/165):offer.weight;
    const curl=held?1-Math.exp(-(now-c.closed)/90):0;
    this.pose={...c.p,side:c.side,weight,start:weight,curl};
    s.meeting=this.pose;
  }
}
