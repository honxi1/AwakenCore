// SPDX-License-Identifier: AGPL-3.0-only
import {Vector3 as V,Quaternion} from 'three';
import {wristRadius,frontTargets} from './hand-contact.mjs';
import {skinPatches} from './body-surface.mjs';

const coordinate=x=>Number.isFinite(x)&&Math.abs(x)<100;
const valid=p=>p?.length===3&&coordinate(p[0])&&coordinate(p[1])&&coordinate(p[2]);
const unit=x=>Math.max(0,Math.min(1,x));

// Resolve the fitted skin in the same actor-relative basis as mouse picks.
// Keep a small dead band at each boundary so a resting finger cannot flip
// between cheeks or repeatedly restart the transition to a chin touch.
function faceRegion(p,axes,prior){
  if(!axes)return;
  const offset=p.clone().sub(axes.origin),z=offset.dot(axes.front);
  if(z<.035)return;
  const x=offset.dot(axes.left),y=offset.dot(axes.up);
  if(y>axes.eyeY*.69+(prior?.zone==='forehead'?-.006:prior?.zone==='cheek'?.006:0))
    return {zone:'forehead'};
  if(y<(prior?.zone==='chin'?.004:prior?.zone==='cheek'?-.008:-.002))return {zone:'chin'};
  const side=Math.abs(x)>.012?Math.sign(x):prior?.zone==='cheek'?prior.side:undefined;
  return {zone:'cheek',side};
}

// The original wrist and pointing targets are intentionally untouched. Vita's
// crown reaches 26 cm above its head joint. Its centre must follow head tilt.
export function scalp(view,avatar){
  const head=view.point('head');
  if(!valid(head))return null;
  const matrix=avatar?.raw?.('head')?.matrixWorld;
  const up=matrix?new V().setFromMatrixColumn(matrix,1).normalize():new V(0,1,0);
  const center=new V(...head).addScaledVector(up,avatar?.vita ? .106 : .065);
  const surface={center:center.toArray(),radius:avatar?.vita ? .155 : .145};
  if(avatar?.vita&&avatar.group){
    // Reuse the fitted skin for the logical touch too. The sphere is only
    // a broad phase. Preserve the original ray and wrist hit tests.
    const a=new V(...head);
    let patches,axes;
    surface.contact=(probe,margin,prior)=>{
      patches??=headHull(avatar)?.map(({planes,face})=>({a,planes,face}))??[];
      if(!patches.length)return undefined;
      const start=new V(...probe.origin),end=new V(...probe.axis).add(start);
      const r=probe.radius+.003;
      const normal=new V();
      let depth=0,face=false;
      for(const h of patches){
        const d=hullOverlap(start,end,r+margin,h,zero,candidate);
        if(d>depth){depth=d;normal.copy(candidate);face=h.face;}
      }
      if(!depth)return null;
      const p=normal.dot(start)<normal.dot(end)?start:end;
      p.addScaledVector(normal,depth-margin-r);
      const region=face&&faceRegion(p,axes??=view.faceAxes?.(),prior);
      return {depth:depth-margin,normal:normal.toArray(),point:p.toArray(),...region};
    };
  }
  return surface;
}

// Cache a compact convex envelope in head-local space. Sample only skin
// and hair, never the visor, adornments, eyes or detached accessories.
// The rigid transform follows the current head pose. No per-frame raycasts
// against the full VRM and no dependency on the XR eye projection.
const hulls=new WeakMap();
function headHull(avatar){
  if(!avatar?.vita||!avatar.group)return;
  const head=avatar.raw?.('head');
  if(!head)return;
  const rot=head.getWorldQuaternion(new Quaternion());
  if(!hulls.has(avatar)){
    const center=position(head),inverse=rot.clone().invert(),p=new V();
    // A single convex shape bridges the recess beneath the fringe and
    // leaves the fingers hovering away from the cheek. Keep it in patches.
    const face=[],crown=[],back=[],sides=[[],[]];
    avatar.group.traverse(mesh=>{
      if(!mesh.isSkinnedMesh||!mesh.visible)return;
      const name=[mesh.material].flat()[0]?.name??'';
      if(!/Face_\d+_SKIN|_Hair_/.test(name))return;
      const hair=name.includes('_Hair_'),n=mesh.geometry.attributes.position.count;
      for(let i=0;i<n;i+=hair?3:1){
        mesh.getVertexPosition(i,p).applyMatrix4(mesh.matrixWorld).sub(center).applyQuaternion(inverse);
        if(p.y<-.065||p.y>.28||Math.hypot(p.x,p.z)>.189)continue;
        if(!hair){face.push(p.clone());continue;}
        const point=p.clone();
        if(p.y>.096||Math.abs(p.x)<.076&&p.y>.062)crown.push(point);
        if(p.y<.12){
          if(Math.abs(p.x)>.068)sides[Number(p.x>0)].push(point);
          if(p.z*(avatar.legacy?-1:1)<.036)back.push(point);
        }
      }
    });
    const patches=[];
    for(const points of [face,crown,back,...sides]){
      if(points.length<32)continue;
      const planes=[];
      for(let i=0;i<=9;i++){
        const phi=i*Math.PI/9;
        const count=Math.max(1,Math.round(18*Math.sin(phi)));
        for(let j=0;j<count;j++){
          const local=new V().setFromSphericalCoords(1,phi,j*Math.PI*2/count);
          let extent=-Infinity;
          for(const p of points)extent=Math.max(extent,local.dot(p));
          planes.push({local,n:new V(),extent});
        }
      }
      patches.push({planes,face:points===face});
    }
    hulls.set(avatar,{patches,last:new Quaternion(0,0,0,0)});
  }
  const {patches,last}=hulls.get(avatar);
  if(!last.equals(rot)){
    for(const {planes} of patches)for(const plane of planes)plane.n.copy(plane.local).applyQuaternion(rot);
    last.copy(rot);
  }
  return patches.length?patches:null;
}

// A separating plane outside both ends also separates the entire link.
// Use the nearest supporting plane when several knuckles meet the scalp.
function hullOverlap(a,b,r,h,offset,normal,witness){
  const x=a.x+offset.x-h.a.x,y=a.y+offset.y-h.a.y,z=a.z+offset.z-h.a.z;
  const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z;
  if(h.id){
    const t=unit(-(x*dx+y*dy+z*dz)/Math.max(1e-9,dx*dx+dy*dy+dz*dz));
    if((x+t*dx)**2+(y+t*dy)**2+(z+t*dz)**2>(r+h.r)**2)return 0;
  }
  let closest=-Infinity,outward,enter=0,exit=1;
  for(const plane of h.planes){
    const {n,extent}=plane;
    const start=x*n.x+y*n.y+z*n.z-extent,rate=dx*n.x+dy*n.y+dz*n.z;
    const separation=start+Math.min(0,rate);
    if(separation>=r)return 0;
    // At a convex corner the two ends can be outside different planes.
    // There must be a common interval on this link inside all half-spaces.
    if(start>=r)enter=Math.max(enter,(r-start)/rate);
    else if(start+rate>=r)exit=Math.min(exit,(r-start)/rate);
    if(enter>=exit)return 0;
    if(separation>closest){closest=separation;outward=n;}
  }
  if(normal)normal.copy(outward);
  if(witness){
    const rate=dx*outward.x+dy*outward.y+dz*outward.z;
    // At a corner only the middle of a finger may be on the surface.
    // Do not apply a force at a fingertip outside the contact interval.
    const endpoint=rate<0?1:0;
    witness.s=endpoint<enter||endpoint>exit?(enter+exit)*.5:endpoint;
    witness.t=0;
    closest+=Math.max(0,rate*witness.s-Math.min(0,rate));
  }
  return r-closest;
}

// Rounded volumes in metres, built once per stereo frame from the *displayed*
// bones. Only the regions in the separate contact map can take a grip.
export function bodyShells(view,avatar){
  const out=[];
  const patchesBody=skinPatches(avatar),fitted=patchesBody.length>10;
  function add(key,start,r,end=start,id){
    if(!valid(start)||!valid(end))return;
    const a=new V(...start),d=new V(...end).sub(a);
    const n=d.lengthSq();
    if(n>.75**2)return;
    out.push({key,a,d,r,inv:n>1e-10?1/n:0,...(id?{id}:{})});
  }
  const patches=headHull(avatar);
  const p=key=>view.point(key),neck=p('neck'),head=p('head'),hips=p('hips'),chest=p('chest');
  if(patches&&valid(head)){
    for(const [i,{planes}] of patches.entries()){
      add(i?'hair'+i:'head',head,.29);
      out.at(-1).planes=planes;
    }
  }else{
    const cap=scalp(view,avatar);
    if(cap)add('head',cap.center,cap.radius);
  }
  add('neck',neck,fitted ? .038 : .054,head);
  add('spine',hips,fitted ? .075 : .102,chest);
  add('shoulders',p('leftShoulder'),fitted ? .042 : .071,p('rightShoulder'));
  add('trunk',chest,fitted ? .079 : .112,valid(neck)&&valid(chest)?chest.map((x,i)=>x+.4*(neck[i]-x)):chest);
  for(const t of frontTargets(view))add(t.zone,t.center,t.radius*(fitted ? .86 : 1),t.end);
  add('hips',p('leftHip'),fitted ? .082 : .103,p('rightHip'));
  for(const s of ['left','right']){
    const arm=p(s+'Shoulder'),elbow=p(s+'Elbow'),wrist=p(s+'Hand');
    const knee=p(s+'Knee'),ankle=p(s+'Ankle');
    add(s+'UpperArm',arm,fitted ? .036 : .052,elbow);
    // The cuff narrows to roughly 27 mm at the wrist. Extending the full
    // forearm radius to the joint leaves a visible gap while holding hands.
    if(valid(wrist)&&valid(elbow)){
      const cuff=wrist.map((x,i)=>x+(elbow[i]-x)*.31);
      add(s+'Forearm',elbow,.036,cuff);
      add(s+'Wrist',cuff,.028,wrist);
    }
    const middle=p(s+'MiddleProximal'),index=p(s+'IndexProximal'),little=p(s+'LittleProximal');
    if([wrist,middle,index,little].every(valid)&&new V(...index).distanceTo(new V(...little))>.025){
      add(s+'Hand',wrist,.023,middle);
      add(s+'Hand',index,.017,little,s+'Knuckles');
      for(const digit of ['Thumb','Index','Middle','Ring','Little']){
        const name=s+digit;
        const chain=(digit==='Thumb'?['Metacarpal','Proximal','Distal']:
          ['Proximal','Intermediate','Distal']).map(j=>p(name+j));
        if(!chain.every(valid))continue;
        const [a,b,c]=chain;
        const end=c.map((v,i)=>v+(v-b[i])*.68);
        const radius=digit==='Thumb' ? .012 : .009;
        add(s+'Hand',a,radius,b,name+'Base');
        add(s+'Hand',b,radius-.001,c,name+'Middle');
        add(s+'Hand',c,radius-.002,end,name+'Tip');
      }
    }else add(s+'Hand',wrist,wristRadius,p(s+'MiddleDistal')??wrist);
    add(s+'Thigh',p(s+'Hip'),fitted ? .056 : .075,knee);
    add(s+'Calf',knee,fitted ? .036 : .053,ankle);
    add(s+'Foot',ankle,.046,p(s+'Toe')??ankle);
  }
  return out.concat(patchesBody);
}

// Exact closest points on two finite segments. Zero length handles a joint
// or a sphere. Reuse scratch vectors while scanning the finger links.
const u=new V(),v=new V();
export function overlap(a,b,r,h,offset,normal,witness){
  if(h.planes)return Math.max(0,hullOverlap(a,b,r,h,offset,normal,witness));
  u.subVectors(b,a);v.subVectors(a,h.a).add(offset);
  const aa=u.lengthSq(),ab=u.dot(h.d),ad=u.dot(v),bd=h.d.dot(v);
  const denom=aa-ab*ab*h.inv;
  let s=denom>1e-10?unit((ab*bd*h.inv-ad)/denom):0;
  const t=unit((bd+ab*s)*h.inv);
  if(aa>1e-10)s=unit((ab*t-ad)/aa);
  v.addScaledVector(u,s).addScaledVector(h.d,-t);
  const rr=r+h.r;
  if(v.lengthSq()>=rr*rr)return 0;
  if(witness){witness.s=s;witness.t=t;}
  const d=v.length();
  if(normal){
    if(d>1e-6)normal.copy(v).multiplyScalar(1/d);
    else normal.set(0,0,0);
  }
  return rr-d;
}

const zero=new V(),axis=new V(),tmp=new V(),candidate=new V();
export function penetration(links,shells,offset=zero,hit=null,skin=0){
  let max=0;
  for(const h of shells){
    for(const link of links){
      const depth=overlap(link.a,link.b,link.r+skin,h,offset,hit?candidate:null);
      if(depth<=max)continue;
      max=depth;
      if(hit){hit.normal.copy(candidate);hit.body=h;hit.link=link;}
    }
  }
  return max;
}

// The generic hand uses sibling bones. Rotate entire outgoing phalanges,
// preserving all segment lengths and restoring the tracked pose next frame.
const position=node=>new V().setFromMatrixPosition(node.matrixWorld);
const link=(a,b,r,digit=-1)=>({a,b,r,digit});
const at=(a,b,f)=>a.clone().lerp(b,f);
export function handLinks(rig,side,sample,trigger,squeeze){
  rig.model.updateWorldMatrix(true,true);
  const [wrist,left,right]=rig.palm.map(position);
  const center=at(left,right,.5);
  const heel=at(wrist,center,.25),mid=at(wrist,center,.58);
  const half=right.clone().sub(left).multiplyScalar(.39);
  const links=[link(wrist,heel,.025),link(heel,mid,.024),
    link(mid.clone().sub(half),mid.clone().add(half),.022),link(left,right,.015)];
  const across=right.clone().sub(left).normalize().multiplyScalar(side==='right'?-1:1);
  const digits=[];
  for(const [index,nodes] of rig.paths.entries()){
    const points=nodes.map(position);
    const thumb=index===4;
    const complete=!sample.skeleton||nodes.every(n=>{
      const j=sample.skeleton[n.name];
      return j&&!j.estimated;
    });
    const hinge=thumb?new V().subVectors(points[3],points[0])
      .cross(tmp.subVectors(center,points[0])).normalize():across;
    const pressure=thumb?Math.max(trigger,squeeze):index===0?trigger:squeeze;
    const limit=sample.skeleton ? .26 : .52*unit(1-pressure*1.3);
    const parts=[];
    for(let i=0;i<3;i++){
      const a=points[i],b=points[i+1];
      // Some runtimes provide only tips plus a wrist. Missing knuckles
      // are drawn in the bind pose, not joined by long imaginary links.
      const start=a.distanceToSquared(b)<.075**2?a:b;
      parts.push(link(start,b,(thumb ? .013 : .011)-i*.001,complete&&start!==b?index:null));
    }
    links.push(...parts);
    const patch=sample.hit?.directGrip&&sample.hit.patch;
    const extend=sample.controller?(thumb ? .23 : patch?2.12:.96)*pressure:0;
    if(complete&&(limit>.001||extend>.001)&&hinge.lengthSq()>.9&&parts.every(l=>l.a!==l.b))
      digits.push({index,nodes,points,hinge,parts,limit,extend,raw:points.map(p=>p.clone())});
  }
  const back=center.sub(wrist).cross(across).normalize();
  return {links,digits,back,model:rig.model};
}

const flex=[.42,1.09,1.48];
const rotation=new Quaternion();
function bend(f,amount,extra){
  const {points,raw,hinge}=f;
  let angle=0;
  for(let i=0;i<3;i++){
    angle+=extra?.[i]??0;
    rotation.setFromAxisAngle(hinge,amount*flex[i]+angle);
    points[i+1].subVectors(raw[i+1],raw[i]).applyQuaternion(rotation).add(points[i]);
  }
}

function commitFinger(f,amount,extra){
  let angle=0;
  for(const [i,node] of f.nodes.entries()){
    const parent=node.parent;
    const localAxis=axis.copy(f.hinge).applyQuaternion(parent.getWorldQuaternion(rotation).invert());
    angle+=extra?.[i]??0;
    node.quaternion.premultiply(rotation.setFromAxisAngle(localAxis,amount*flex[Math.min(i,2)]+angle));
    if(i)parent.worldToLocal(node.position.copy(f.points[i]));
  }
}

// Yield on a blocked finger before pushing the whole wrist away. A squeezed
// controller digit can open around an obstacle but never close any farther.
function conform(f,near,previous,dt,offset){
  let best=0,cost=penetration(f.parts,near,offset);
  if(cost>.001){
    for(const bound of [f.limit,-f.extend])if(bound){
      for(let i=1;i<=4;i++){
        const amount=bound*i*.25;
        bend(f,amount);
        const score=penetration(f.parts,near,offset)+.004*Math.abs(amount);
        if(score<cost){cost=score;best=amount;}
        if(cost<.001)break;
      }
    }
  }
  const k=Math.abs(best)>Math.abs(previous)?30:21;
  const amount=Math.max(-f.extend,Math.min(f.limit,previous+(best-previous)*-Math.expm1(-dt*k)));
  const result=Math.abs(amount)>.003?amount:0;
  bend(f,result);
  return result;
}

// After projecting the palm, give each outgoing phalanx its own angular
// stop. Only the flexor side follows curvature. A hand passing near a body
// without touching, its back, and tracked joints never acquire a target.
const stops=[.44,.55,.34];
const contact={normal:new V()};
function follow(f,amount,angles,previous,near,offset,back,dt,active){
  const limit=Math.max(0,(f.limit-Math.max(amount,0))/.52);
  if(!limit||!active&&!previous.some(Boolean))return;
  // A hinge cannot reach beyond the sum of its outgoing bone lengths.
  // Cull the rest once before doing the per-joint angular searches.
  const center=f.raw[0].clone().add(offset);
  const reach=f.parts.reduce((sum,l)=>sum+l.a.distanceTo(l.b),.015);
  near=near.filter(h=>{
    tmp.subVectors(center,h.a);
    tmp.addScaledVector(h.d,-unit(tmp.dot(h.d)*h.inv));
    return tmp.lengthSq()<(h.r+reach)**2;
  });
  const thumb=f.index===4;
  const gap=.043;
  const loaded=active&&limit>.01&&penetration(f.parts,near,offset,contact,gap)>0&&
    contact.normal.dot(back)>(thumb ? .05 : .18);
  for(let joint=0;joint<3;joint++){
    const max=stops[joint]*limit*(thumb ? .64 : 1);
    const was=previous[joint];
    if(was<.0001&&!loaded)continue;
    const parts=f.parts.slice(joint);
    const initial=penetration(parts,near,offset,null,gap);
    const target=Math.min(max,loaded&&initial>0?was+dt*5.6:was*Math.exp(-dt*24));
    if(target<.001)continue;
    let best=0,score=initial;
    // Advance from the uncorrected pose. A binary search alone could skip
    // over a narrow surface and end up around its far side.
    for(let j=1;j<=4;j++){
      const at=target*j/4;
      angles[joint]=at;bend(f,amount,angles);
      const depth=penetration(parts,near,offset,null,gap);
      if(depth>gap-.00015){
        let lo=at-target/4,hi=at;
        for(let k=0;k<6;k++){
          angles[joint]=(lo+hi)/2;bend(f,amount,angles);
          if(penetration(parts,near,offset,null,.00012))hi=angles[joint];
          else lo=angles[joint];
        }
        if(lo>best)best=lo;
        break;
      }
      if(depth>score+.00001||!loaded){best=at;score=depth;}
    }
    angles[joint]=best;bend(f,amount,angles);
  }
}

// At a seam the deepest two normals may point straight at each other. The
// last clear hand pose provides the correct side of the seam, even when
// the user is reaching from behind. Retreat locally and keep the largest
// safe fraction of this step instead of escaping across the body.
const escapeDirections=[];
for(const x of [0,-1,1])for(const y of [0,-1,1])for(const z of [0,-1,1])
  if(x||y||z)escapeDirections.push(new V(x,y,z).normalize());
const identity=new Quaternion();
function seatPalm(shape,shells,rotation,dt,engaged){
  const target=new Quaternion();
  if(engaged){
    const hit={normal:new V()},normal=new V();
    let load=0;
    for(let i=0;i<4;i++){
      const depth=penetration([shape.links[i]],shells,zero,hit);
      if(depth>0&&hit.normal.dot(shape.back)>.36){
        normal.addScaledVector(hit.normal,depth);load+=depth;
      }
    }
    if(load>.004&&normal.lengthSq()>1e-8){
      const desired=new Quaternion().setFromUnitVectors(shape.back,normal.normalize());
      target.rotateTowards(desired,.36*unit((load-.004)/.032));
    }
  }
  rotation.slerp(target,-Math.expm1(-dt*21));
}

function rotateProxy(shape,pivot,q){
  const model=shape.model;
  const parent=model.parent;
  const inverse=parent?parent.getWorldQuaternion(new Quaternion()).invert():new Quaternion();
  const axis=inverse.clone().multiply(q).multiply(inverse.clone().invert());
  const base=parent?parent.worldToLocal(pivot.clone()):pivot;
  model.position.sub(base).applyQuaternion(axis).add(base);
  model.quaternion.premultiply(axis);
  model.updateWorldMatrix(true,true);
  // Link endpoints and the common flexion axis can be shared by several
  // joints. Rotate each exactly once, including the unflexed references.
  const points=new Set(),axes=new Set([shape.back]);
  for(const l of shape.links){points.add(l.a);points.add(l.b);}
  for(const f of shape.digits){
    for(const v of f.raw)points.add(v);
    axes.add(f.hinge);
  }
  for(const v of points)v.sub(pivot).applyQuaternion(q).add(pivot);
  for(const v of axes)v.applyQuaternion(q);
}

// In a narrow gap, a small wrist rotation can clear both surfaces where
// translation alone cannot. Solve on copies, committing only a clear pose.
function yieldWrist(shape,near,point,previous,offset,correction){
  const hit={normal:new V()},position=previous.clone(),angle=new Quaternion();
  const contacts=shape.links.map(l=>({a:l.a.clone(),b:l.b.clone(),r:l.r}));
  const lever=new V(),axis=new V(),q=new Quaternion(),total=new Quaternion(),before=new Quaternion();
  for(let j=0;j<48;j++){
    const depth=penetration(contacts,near,position,hit);
    if(depth<.00005){
      if(position.distanceTo(previous)>.043)return false;
      correction.premultiply(angle).normalize();
      rotateProxy(shape,point,angle);offset.copy(position);
      return true;
    }
    if(hit.normal.lengthSq()<.95)return false;
    lever.copy(hit.link.a).lerp(hit.link.b,.5).sub(point);
    axis.crossVectors(lever,hit.normal);
    const mass=.038**2,strength=(depth+.00012)/(mass+axis.lengthSq());
    position.addScaledVector(hit.normal,strength*mass);
    const radians=Math.min(.12,axis.length()*strength);
    if(radians<.0001)continue;
    q.setFromAxisAngle(axis.normalize(),radians);
    before.copy(angle);
    // At the angular stop each inverse assumes a unit quaternion. Even
    // round-off compounds quickly across repeated saturated substeps.
    angle.premultiply(q).normalize();
    total.multiplyQuaternions(angle,correction).normalize();
    if(total.angleTo(identity)>.55){
      angle.identity().rotateTowards(total,.55).multiply(total.copy(correction).invert()).normalize();
      q.multiplyQuaternions(angle,before.invert()).normalize();
    }
    for(const l of contacts){
      l.a.sub(point).applyQuaternion(q).add(point);
      l.b.sub(point).applyQuaternion(q).add(point);
    }
  }
  // A wrist at its angular stop can still slide along the entry surface.
  // Search with the partial rotation in place instead of discarding it.
  if(retainSide(contacts,near,previous,position,new V(),point,point)){
    correction.premultiply(angle).normalize();
    rotateProxy(shape,point,angle);offset.copy(position);
    return true;
  }
  return false;
}

function retainSide(links,near,start,goal,step,eye,point){
  const probe=new V(),candidate=new V(),direction=new V();
  let clear=null,distance=.044;
  const depth=p=>penetration(links,near,p);
  for(const dir of [start,step.clone().negate(),eye.clone().sub(point),goal,...escapeDirections]){
    if(dir.lengthSq()<1e-10&&depth(start)>.00004)continue;
    direction.copy(dir).normalize();
    let r=0;
    for(let j=0;j<14&&r<distance;j++){
      probe.copy(start).addScaledVector(direction,r);
      const d=depth(probe);
      if(d<.00004){clear=probe.clone();distance=r;break;}
      r+=Math.max(.00045,d+.00015);
    }
    if(distance<.001)break;
  }
  if(!clear)return false;
  const move=goal.clone().sub(clear).clampLength(0,step.length()+.004);
  let lo=0,hi=1;
  for(let i=0;i<7;i++){
    const mid=(lo+hi)*.5;
    candidate.copy(clear).addScaledVector(move,mid);
    if(depth(candidate)<.00004)lo=mid;else hi=mid;
  }
  goal.copy(clear).addScaledVector(move,lo);
  return true;
}

// A saturated wrist may be trapped between two moving surfaces. Search
// from the last display point before allowing a change of side.
const cardinal=escapeDirections.filter(d=>Math.abs(d.x)+Math.abs(d.y)+Math.abs(d.z)===1);
function bendAway(shape,near,point,previous,offset,correction){
  const seed=new V(),toward=previous.clone().negate().normalize();
  for(const shift of [.022,.042])for(const direction of [toward,...cardinal]){
    seed.copy(previous).addScaledVector(direction,shift);
    if(yieldWrist(shape,near,point,seed,offset,correction))return true;
  }
  return false;
}

// If a real wrist has left a concavity, the displayed hand can still
// be on the other side of its rim. Look for a clear step along the rim.
// Retain a tangent while turning the corner to avoid cycling at a saddle.
function clearStep(links,near,offset,guide,pace){
  const target=offset.clone().negate().normalize();
  const candidate=new V(),mid=new V(),best=new V();
  let score=-2;
  for(const dir of [target,...escapeDirections]){
    const value=dir.dot(target)+.86*dir.dot(guide);
    if(value<=score)continue;
    candidate.copy(offset).addScaledVector(dir,pace);
    if(penetration(links,near,candidate)>.00005)continue;
    if(penetration(links,near,mid.lerpVectors(offset,candidate,.5))>.0001)continue;
    best.copy(dir);score=value;
    if(dir===target)break;
  }
  if(score<=-2)return;
  offset.addScaledVector(best,pace);
  guide.copy(best);
}

// A loaded hand can be pinched between a folding limb and the torso.
// Keep the entry side in the direction of the wrist, independent of gaze.
// Return only a target. Actual motion still has to clear every hand link.
const seatSpeed=1.78;
function supportGoal(fit,shape,near,point,goal,dy,dt,now){
  const {seat,approach,anchor,links}=shape,previous=fit.support;
  const active=seat&&approach&&anchor;
  fit.support=active?{since:previous?.since??now,dir:approach.clone(),
    depth:anchor.dot(approach),height:anchor.y,slope:seat.y}:null;
  const basis=fit.support??previous;
  if(basis&&links[3]){
    const {dir,depth}=basis;
    const span=links[3].a.distanceTo(links[3].b);
    const ahead=fit.offset.dot(dir)-depth;
    let reach=0;
    for(const {a,b} of links)
      reach=Math.max(reach,tmp.subVectors(point,a).dot(dir),tmp.subVectors(point,b).dot(dir));
    const time=reach/seatSpeed;
    // Project the change in slope over one fingertip clearance time. A
    // descending wrist needs an earlier start. Also account for a moving
    // support sinking below the controller even as the joint opens.
    const observing=active&&previous&&dt>0;
    const closing=observing?(previous.slope-seat.y)/dt:0;
    const falling=observing?(previous.height-anchor.y)/dt:0;
    // Joint angle alone also changes on the way up. A stationary controller
    // needs a settled contact before a newly acquired arm can displace it.
    const still=Math.abs(dy)<=.1*dt,settled=now-basis.since>time*1000;
    const descending=dy<-.1*dt;
    const folding=(descending||still&&settled&&Math.abs(falling)<.065)&&
      closing>(descending ? .25 : .8)&&basis.slope-closing*time<-.5;
    const sinking=(!still||settled)&&falling>.065&&basis.height<-.8*span&&fit.offset.y<-.8*span;
    const lost=!active&&(dy<0||fit.offset.y<-span);
    const leaving=(lost||folding||sinking)&&(fit.withdraw||ahead<reach+span*.5);
    const blocked=active&&ahead>span*.5&&
      (goal.dot(dir)<depth-span*.5||goal.distanceTo(anchor)>span);
    if((leaving||blocked)&&penetration(links,near,anchor)>.001){
      if(leaving){
        // If the gap would shrink by 20–40% of the palm width, increase
        // the clearance from a third of that width to the full span.
        const pressure=Math.max(falling,closing*reach)*time;
        const urgency=span?unit(5*pressure/span-1):0;
        fit.withdraw={dir,end:now+time*1000,clear:reach+span*(1+2*urgency)/3,urgency};
      }else goal=anchor.clone().addScaledVector(dir,reach-depth);
    }
  }
  if(!fit.withdraw)return goal;
  const {dir,end,clear}=fit.withdraw;
  if(now>end||!penetration(links,near)){
    fit.withdraw=null;return goal;
  }
  return fit.offset.clone().addScaledVector(dir,clear-fit.offset.dot(dir));
}

// Contact belongs to the rendered hand only. At no stage write a corrected
// point, bend or velocity back to the source used by grip and dwell detection.
export class HandFit {
  // Keep display contact separate from the input probes and the collision
  // solver's history. A previous finger can roll onto its neighbour.
  settle(links,shells,position,material,dt){
    const held=material?.surface;
    const prior=this.patch;
    this.patch=null;
    let best=null;
    const normal=new V(),at={};
    for(let i=1;i<links.length;i++){
      const l=links[i];
      if(l.digit===null)continue;
      const axis=l.b.clone().sub(l.a);
      const consider=(key,s,point,n,gap)=>{
        const same=prior&&prior.key===key&&prior.i===i;
        if(gap>(same?.024:held?.018:.004)||gap<-.001)return;
        const score=gap-(same?.003:0);
        if(best&&best.score<=score)return;
        best={i,key,score,s,point,n:n.clone(),gap};
      };
      if(held){
        const d=held.clone().sub(position).sub(l.a);
        const s=unit(d.dot(axis)/Math.max(1e-9,axis.lengthSq()));
        d.addScaledVector(axis,-s).negate();
        const distance=d.length();
        if(d.dot(material.normal)>0)consider(material.key,s,held,d.normalize(),distance-l.r);
      }else for(const h of shells){
        const depth=overlap(l.a,l.b,l.r+.024,h,position,normal,at);
        if(depth>0&&normal.lengthSq()>.9){
          const gap=.024-depth;
          const point=l.a.clone().addScaledVector(axis,at.s).add(position).addScaledVector(normal,-l.r-gap);
          consider(h.id??h.key,at.s,point,normal,gap);
        }
      }
    }
    if(!best)return;
    this.patch=best;
    if(!prior||prior.key!==best.key||dt<=0)return;
    const move=best.n.clone().multiplyScalar(-Math.max(0,best.gap-.0006));
    if(held&&prior.i===best.i){
      const l=links[best.i];
      const drift=best.point.clone().sub(position).sub(l.a.clone().lerp(l.b,prior.s)).projectOnPlane(best.n);
      move.add(drift.clampLength(0,.008));
      best.s+=(prior.s-best.s)*Math.exp(-dt*10);
    }
    move.multiplyScalar(-Math.expm1(-dt*38)).clampLength(0,.35*dt);
    if(move.lengthSq()<1e-10)return;
    for(let j=0;j<4;j++,move.multiplyScalar(.5)){
      const next=position.clone().add(move);
      if(!penetration(links,shells,next)&&!penetration(links,shells,next.clone().lerp(position,.5))){
        position.copy(next);return;
      }
    }
  }
  offset=new V();
  bends=new Float64Array(5);
  wraps=Array.from({length:5},()=>new Float64Array(3));
  correction=new Quaternion();
  palmTurn=new Quaternion();
  last=new V();
  guide=new V();
  hit={normal:new V()};
  reset(){
    this.patch=null;
    for(const angles of this.wraps)angles.fill(0);
    this.correction.identity();
    this.palmTurn.identity();this.guide.setScalar(0);
    this.support=this.withdraw=null;
    this.offset.setScalar(0);this.bends.fill(0);this.owner=null;this.obstacle=null;
  }
  solve(sample,shape,shells,now,eye){
    const {offset,last,hit}=this;
    if(!sample?.ready||!valid(sample.point)||!Number.isFinite(now)){
      this.reset();return offset;
    }
    const point=new V(...sample.point);
    const fresh=this.owner!==sample.key||now<this.time||now-this.time>240||
      last.distanceToSquared(point)>.38**2;
    if(fresh)this.reset();
    const dt=fresh?1/72:Math.min(.05,(now-this.time)*.001);
    const delta=fresh?new V():point.clone().sub(last);
    this.owner=sample.key;this.time=now;last.copy(point);
    const reach=.255+offset.length()+delta.length();
    const near=shells.filter(h=>{
      tmp.subVectors(point,h.a);
      tmp.addScaledVector(h.d,-unit(h.d.dot(tmp)*h.inv));
      return tmp.lengthSq()<(reach+h.r)**2;
    });
    // On first acquisition a controller may appear at the centre of a
    // wrist. Choose the palm side before resolving ambiguous contact normals.
    if(fresh&&sample.controller&&shape.back&&near.some(h=>h.key?.endsWith('Hand')&&
       h.a.distanceToSquared(point)<.055**2)&&penetration(shape.links,near)>.025){
      offset.subVectors(eye,point).normalize().multiplyScalar(.037).addScaledVector(shape.back,.032);
    }
    const angular=!!sample.controller&&shape.model&&shape.back;
    // An edge-on hand narrower than its own cuff can follow the normal
    // projection. Measure the opening before rotating a loaded palm.
    const knuckles=shape.seat&&shape.links[3];
    const broad=knuckles&&Math.hypot(knuckles.a.x-knuckles.b.x,knuckles.a.z-knuckles.b.z)+
      2*knuckles.r>2*shape.links[0].r;
    if(angular){
      if(shape.seat){
        const down=new V(0,shape.back.y>0?1:-1,0).projectOnPlane(shape.seat);
        const q=new Quaternion();
        if(down.lengthSq()>.21){
          down.normalize().addScaledVector(shape.seat,shape.back.y<0?-.12:.12).normalize();
          q.rotateTowards(new Quaternion().setFromUnitVectors(shape.back,down),.74);
        }
        this.palmTurn.slerp(q,-Math.expm1(-dt*22));
      }else seatPalm(shape,near,this.palmTurn,dt,!sample.pressed&&!shape.anchor&&!sample.meeting);
      if(this.palmTurn.angleTo(identity)>.0005)rotateProxy(shape,point,this.palmTurn);
    }else this.palmTurn.identity();
    if(angular&&this.correction.angleTo(identity)>.0001){
      this.correction.slerp(identity,-Math.expm1(-dt*18));
      rotateProxy(shape,point,this.correction);
    }else this.correction.identity();
    const previousBends=this.bends,next=new Float64Array(5);
    for(const f of shape.digits){
      if(shape.seat&&f.index===4)f.limit=0;
      next[f.index]=conform(f,near,this.bends[f.index],dt,shape.anchor);
    }
    this.bends=next;
    // A moving limb can get between the proxy and an already clear hand.
    // When returning from the side, slide around the near edge instead of
    // trying to take a straight shortcut back through the same arm.
    const freeWrist=angular&&!sample.pressed&&!shape.anchor&&!sample.meeting;
    if(!freeWrist&&offset.lengthSq()>.060**2&&this.obstacle&&/Hand|Wrist|Arm|Forearm|Thigh|Calf/.test(this.obstacle)&&
       !penetration(shape.links,near)){
      const toward=tmp.subVectors(eye,point).normalize();
      if(toward.dot(offset)<.65*offset.length()){
        toward.projectOnPlane(offset);
        offset.addScaledVector(toward,dt*1.35);
      }
    }
    this.obstacle=null;
    // Project along surface normals. No tangential spring or friction on a
    // stroke. Approach in small increments to avoid crossing to the opposite
    // side of a thin arm in one tracking frame.
    const motion=delta.length();
    // A resting hand bridging two surfaces would be pushed inward and
    // projected onto alternating normals every frame. Recover only the
    // clearance that has opened. Restore full travel as a stroke starts.
    let limit=shape.approach?Math.min(.028,seatSpeed*dt):.016;
    // When a mobile limb opens a slot, move round its near edge before
    // advancing under it. A straight pull back can trap the hand above it.
    let goal=shape.anchor??zero;
    if(shape.approach){
      goal=goal.clone();
      for(let i=0;i<12;i++){
        const depth=penetration(shape.links,near,goal,hit);
        if(depth<.0001)break;
        goal.addScaledVector(hit.normal,depth+.00012);
      }
      const travel=offset.clone().sub(goal).dot(shape.approach);
      if(travel>.025)goal.y-=Math.min(.018,travel-.025);
    }
    if(shape.approach&&goal.y<offset.y-.059&&offset.y>0){
      const along=offset.dot(shape.approach);
      const clear=Math.max(.128,goal.dot(shape.approach)+.115);
      goal=(along<clear-.012?offset:goal).clone();
      goal.addScaledVector(shape.approach,clear-goal.dot(shape.approach));
    }
    const seated=angular&&!sample.pressed&&!sample.meeting&&broad&&shape.approach&&shape.anchor;
    if(seated||freeWrist&&(this.support||this.withdraw))
      goal=supportGoal(this,shape,near,point,goal,delta.y,dt,now);
    else this.support=this.withdraw=null;
    if(this.withdraw){
      const u=this.withdraw.urgency;
      limit=Math.min(.036+.012*u,(2.5+u)*dt);
    }else if(!shape.approach&&motion<.002&&offset.lengthSq()>1e-6&&penetration(shape.links,near)>0){
      const gap=limit-penetration(shape.links,near,offset,null,limit);
      limit=Math.min(limit,Math.max(0,gap)+.0001+motion*8);
    }
    // A moving surface can force a retreat while the controller is still.
    // Include that travel in the same substep budget as a tracked stroke.
    // A straight chord cuts into a curved surface by about s²/(8r). Allow
    // for a 70 mm wrist/limb turn on the first passes only. Tight slots
    // still get the normal solve at the actual link radii.
    const skin=this.withdraw?Math.min(.003,limit*limit/(8*.070)):0;
    const steps=Math.max(1,Math.ceil((motion+(this.withdraw?limit:0))/.024));
    if(this.withdraw)limit/=steps;
    const step=delta.divideScalar(steps);
    offset.addScaledVector(step,1-steps);
    const start=offset.clone();
    const previous=new V();
    for(let i=0;i<steps;i++){
      if(i)offset.add(step);
      previous.copy(offset).sub(step);
      const carry=tmp.copy(offset).addScaledVector(step,steps-i-1).sub(goal);
      const release=Math.min(1-Math.exp(-50*dt/steps),limit/Math.max(.001,carry.length()));
      offset.addScaledVector(carry,-release);
      // A rolling hand at nearly constant position can push itself into
      // a crevice if all of the clearance has to come from translation.
      if(!this.withdraw&&freeWrist&&motion<.008&&previous.lengthSq()>.035**2&&
         penetration(shape.links,near,offset)>.001&&yieldWrist(shape,near,point,offset.clone(),offset,this.correction))continue;
      // Give a nearly clear finger a few extra projection passes.
      let pass=0,normalPasses=32;
      for(;pass<normalPasses;pass++){
        const depth=penetration(shape.links,near,offset,hit,pass<4?skin:0);
        if(depth<.00005)break;
        if(pass===31&&depth<.0005)normalPasses=40;
        this.obstacle=hit.body.key;
        const n=hit.normal;
        if(n.lengthSq()<.5){
          n.copy(step).negate();
          if(n.lengthSq()<1e-8)n.subVectors(eye,point);
          const {d,inv}=hit.body;
          n.addScaledVector(d,-n.dot(d)*inv).normalize();
          if(n.lengthSq()<.5)n.set(0,0,1);
        }
        offset.addScaledVector(n,depth+.00015);
      }
      // A limb can reappear between the fingers after tracking loss. When
      // opposing normals have no local solution, back out toward the viewer
      // until clear instead of oscillating in the narrow gap.
      if(!fresh&&(pass===normalPasses||offset.distanceToSquared(previous)>.037**2)){
        if(angular&&yieldWrist(shape,near,point,previous,offset,this.correction))continue;
        // Opening a finger wedged under a second surface can remove the
        // last clear solution. Keep its previous flexion before retreating.
        for(const f of shape.digits)bend(f,previousBends[f.index]);
        if(angular&&yieldWrist(shape,near,point,previous,offset,this.correction)||
          retainSide(shape.links,near,previous,offset,step,eye,point)){
          this.bends.set(previousBends);
          continue;
        }
        for(const f of shape.digits)bend(f,next[f.index]);
        if(retainSide(shape.links,near,previous,offset,step,eye,point))continue;
        if(angular&&bendAway(shape,near,point,previous,offset,this.correction))continue;
      }
      if(pass===normalPasses){
        const back=tmp.subVectors(eye,point).normalize();
        const {d,inv}=hit.body;
        if(back.dot(d)**2*inv>.64)back.projectOnPlane(d);
        if(back.lengthSq()<.05)back.set(0,0,1).projectOnPlane(d);
        if(back.lengthSq()<.05)back.set(1,0,0);
        back.normalize();
        for(let t=pass;t<48&&offset.lengthSq()<.22**2;t++){
          const depth=penetration(shape.links,near,offset);
          if(depth<.00005)break;
          offset.addScaledVector(back,Math.min(.04,Math.max(.002,depth+.00015)));
        }
      }
    }
    if(freeWrist&&offset.lengthSq()>.045**2&&
       !penetration(shape.links,near)&&offset.distanceTo(start)<.02){
      clearStep(shape.links,near,offset,this.guide,Math.min(.026,1.85*dt));
    }else this.guide.setScalar(0);
    // Rolling the hand can open a gap faster than wrist translation
    // predicts. Recover only proven clearance, never pull a free palm in.
    if(sample.controller&&!shape.anchor&&offset.lengthSq()>.005**2&&penetration(shape.links,near)>0){
      const clearance=.027-penetration(shape.links,near,offset,null,.027);
      const distance=Math.min(clearance-.001,.013,offset.length());
      if(distance>.001){
        const closer=tmp.copy(offset).setLength(offset.length()-distance);
        if(penetration(shape.links,near,closer)<.00005)offset.copy(closer);
      }
    }
    if(offset.lengthSq()<1e-8)offset.setScalar(0);
    const loaded=sample.controller&&shape.back&&penetration(shape.links,near,shape.anchor)>0&&
      penetration(shape.links,near,offset,null,.004)>0;
    for(const f of shape.digits){
      const value=this.bends[f.index],wrap=this.wraps[f.index];
      if(!value&&!loaded&&!wrap.some(Boolean))continue;
      const before=wrap.slice();
      wrap.fill(0);
      if(sample.controller&&shape.back){
        follow(f,value,wrap,before,near,offset,shape.back,dt,loaded);
      }
      if(value||wrap.some(x=>x!==0))commitFinger(f,value,wrap);
    }
    return offset;
  }
}
