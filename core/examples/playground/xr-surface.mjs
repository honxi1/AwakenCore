// SPDX-License-Identifier: AGPL-3.0-only
// Contacts use the controller-driven links before display corrections. The
// nearest points follow the same material coordinates on both moving links;
// changing the closest point alone must not generate sliding friction.
import {Vector3 as V} from 'three';
import {overlap} from './hand-fit.mjs';

const zero=new V();
const vector=p=>p?.length===3&&Number.isFinite(p[0])&&Number.isFinite(p[1])&&Number.isFinite(p[2])&&
  Math.max(Math.abs(p[0]),Math.abs(p[1]),Math.abs(p[2]))<100;
const near=(h,p,r,tmp)=>{
  tmp.subVectors(p,h.a);
  tmp.addScaledVector(h.d,-Math.min(1,Math.max(0,h.d.dot(tmp)*h.inv)));
  return tmp.lengthSq()<(h.r+r)**2;
};

function track(probe,candidates,previous,dt,travel=0){
  const {segment:link,radius:r,origin,axis}=probe;
  if(!Number.isInteger(link)||link<0||link>=19||!(r>0&&r<=.035)||!vector(origin)||!vector(axis))return;
  const a=new V(...origin),d=new V(...axis),b=a.clone().add(d);
  if(d.lengthSq()>.145**2)return;
  const normal=new V(),n=new V(),hit={};
  let best,s,t,depth=0,score=0;
  for(const h of candidates){
    const gap=overlap(a,b,r,h,zero,n,hit);
    if(gap<=0)continue;
    const same=previous?.key===(h.id??h.key);
    const value=gap+(same ? .003 : 0);
    if(value<=score||n.lengthSq()<.99&&!same)continue;
    best=h;score=value;depth=gap;s=hit.s;t=hit.t;
    normal.copy(n);
    // A link centred inside a capsule has no unique outward normal. Keep
    // its entry side instead of shooting out of the far side in one frame.
    if(same&&(n.lengthSq()<.99||gap>r+best.r*.5&&n.dot(previous.normal)<-.25))
      normal.copy(previous.normal);
  }
  // A fast hand can cross a wrist entirely between two XR samples. Test
  // intermediate segments in time order, keeping the entry side. This is
  // a one-frame collision only, never a selection, a pin or a pull.
  let swept=false,base=a,span=d;
  if(previous&&!previous.key&&travel>.019&&dt<=.06&&travel<=.18){
    const steps=Math.ceil(travel/.008),start=new V(),end=new V();
    for(let i=1;i<steps;i++){
      start.lerpVectors(previous.a,a,i/steps);
      end.lerpVectors(previous.d,d,i/steps).add(start);
      let first,penetration=0,u,v;
      for(const h of candidates){
        const x=overlap(start,end,r,h,zero,n,hit);
        if(x<=penetration||n.lengthSq()<.99)continue;
        first=h;penetration=x;u=hit.s;v=hit.t;
        candidateNormal.copy(n);
      }
      if(!first)continue;
      if(!best||normal.dot(candidateNormal)<.35){
        best=first;depth=penetration;s=u;t=v;normal.copy(candidateNormal);
        base=start;span=end.sub(start);swept=true;
      }
      break;
    }
  }
  if(!best)return {a,d};
  const point=base.clone().addScaledVector(span,s).addScaledVector(normal,depth-r);
  const site=best.key.startsWith('hair')?'head':best.key;
  const c={site,link,point:point.toArray(),normal:normal.toArray(),depth:Math.min(.08,depth)};
  if(swept)c.swept=true;
  if(previous&&dt>0){
    const v=a.clone().sub(previous.a).addScaledVector(d,s).addScaledVector(previous.d,-s);
    if(previous.key===(best.id??best.key)){
      if(best.rotation&&previous.rotation){
        const local=previous.a.clone().addScaledVector(previous.d,s).sub(previous.base)
          .applyQuaternion(previous.rotation.clone().invert());
        v.copy(a).addScaledVector(d,s).sub(best.a).sub(local.applyQuaternion(best.rotation));
      }else v.sub(best.a).add(previous.base).addScaledVector(best.d,-t).addScaledVector(previous.span,t);
    }
    if(v.length()<=.006+5*dt)c.velocity=v.multiplyScalar(1/dt).clampLength(0,5).toArray();
  }
  return {a,d,c,normal,key:best.id??best.key,base:best.a,span:best.d,rotation:best.rotation};
}

const candidateNormal=new V();
function face(probe,back,n){
  if(probe.source!=='palm'&&probe.segment>=4&&probe.segment%3===0&&
    Math.abs(new V(...probe.axis).normalize().dot(n))>.61)return 'tip';
  if(!vector(back))return;
  const facing=n.x*back[0]+n.y*back[1]+n.z*back[2];
  return facing>.47?'palm':facing<-.47?'back':'edge';
}

export class SurfaceStream {
  last=new Map();
  clear(){this.last.clear();}
  // Use an uncorrected material point, never the rendered hand pushed
  // back out of the mesh by HandFit. Emit only for this frame's free hands.
  palms(samples,packet){
    let out;
    for(const s of samples){
      if(!s.contacts||s.contacts!==packet?.[s.hand]||!vector(s.back)||
        Math.abs(Math.hypot(...s.back)-1)>.002)continue;
      const point=vector(s.palm?.a)&&vector(s.palm.b)?
        s.palm.a.map((a,i)=>(a+s.palm.b[i])*.5):s.point;
      out??={};
      out[s.hand]={point,back:s.back};
    }
    return out;
  }
  sample(now,samples,shells,input,select=false){
    const packet={},next=new Map(),tmp=new V();
    for(const sample of samples){
      sample.contacts=undefined;
      const {hand,key,point,surface}=sample;
      if(!sample.ready||!(input.freeHand(sample)||select&&input.canAcquire(sample)&&!input.blocked.has(key))||
        !surface?.length||!vector(point)||
        (hand!=='left'&&hand!=='right')||next.has(hand))continue;
      const wrist=new V(...point),prior=this.last.get(hand);
      const dt=prior?(now-prior.time)*.001:0;
      const live=prior?.key===key&&dt>0&&dt<=.1&&wrist.distanceTo(prior.wrist)<.015+4*dt;
      const travel=live?wrist.distanceTo(prior.wrist):0;
      const nearby=shells.filter(h=>near(h,wrist,.31+travel,tmp));
      const links=[],contacts=[];
      const since=live&&prior.touch?prior.since:now;
      let impact=live?prior.impact:-Infinity,strongest,closing=.86;
      for(const probe of surface){
        const id=probe.segment;
        if(links[id])continue;
        const record=track(probe,nearby,live?prior.links[id]:null,dt,travel);
        if(!record)continue;
        links[id]=record;
        const {c,normal}=record;
        if(!c)continue;
        const side=face(probe,sample.back,normal);
        if(side)c.face=side;
        contacts.push(c);
        // A grazing little finger may be one or two samples ahead of the
        // actual impact. Do not spend the entire hand's onset on that graze.
        if(!live||dt>.06||now-since>45||now-impact<145||!c.velocity)continue;
        // Rotation of a finger or a rapidly moving avatar alone does not
        // constitute a strike. Require a closing wrist and actual approach.
        const approach=tmp.subVectors(prior.wrist,wrist).dot(normal)/dt;
        const relative=-tmp.fromArray(c.velocity).dot(normal);
        const speed=Math.min(approach,relative);
        if(speed>closing){strongest=c;closing=speed;}
      }
      if(strongest){strongest.impact=Math.min(5,closing);impact=now;}
      if(contacts.length)packet[hand]=sample.contacts=contacts;
      next.set(hand,{key,wrist,links,time:now,touch:!!contacts.length,impact,since});
    }
    this.last=next;
    return packet.left||packet.right?packet:undefined;
  }
  // A closing hand may use its last real intersection to acquire a joint.
  // Never apply the same hand's contact forces on top of that constraint.
  commit(samples,input,packet){
    if(!packet)return;
    for(const s of samples){
      if(!s.contacts||input.freeHand(s))continue;
      delete packet[s.hand];s.contacts=undefined;
      this.last.delete(s.hand);
    }
    return packet.left||packet.right?packet:undefined;
  }
}
