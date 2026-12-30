// SPDX-License-Identifier: AGPL-3.0-only
// Direct contacts use metres in the same world space as the posed avatar.
// A hand contributes one surface sample, never an extra solver constraint.
const digits=['index','middle','ring','little','thumb'];
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const point=(p,d,t)=>[p[0]+d[0]*t,p[1]+d[1]*t,p[2]+d[2]*t];
const coordinate=x=>Number.isFinite(x)&&Math.abs(x)<100;
const valid=p=>p?.length===3&&coordinate(p[0])&&coordinate(p[1])&&coordinate(p[2]);
const zones={
  hair:['head'],shoulder:['leftShoulder','rightShoulder'],
  upperArm:['leftElbow','rightElbow'],forearm:['leftElbow','rightElbow'],
  waist:['hips'],back:['hips'],thigh:['leftKnee','rightKnee'],shin:['leftKnee','rightKnee'],
  chest:['chest'],collar:['chest'],belly:['hips'],palm:['leftHand','rightHand']
};
const clamp=x=>Math.max(0,Math.min(1,x));
const zero=[0,0,0];
export const wristRadius=.032;

// Grab handles on the sides, back and legs. The two hip sockets define
// left and back in the *displayed* pose, also after turning.
// These are direct hand surfaces, never extra pick volumes for a ray.
export function bodyTargets(view){
  const out=[],p=name=>view.point(name);
  const hips=p('hips'),chest=p('chest'),left=p('leftHip'),right=p('rightHip');
  const segment=(a,b)=>{
    if(!valid(a)||!valid(b))return;
    const d=sub(b,a),span=Math.hypot(...d);
    if(span>.10&&span<.72)return d;
  };
  const add=(part,zone,center,end,radius,facing)=>out.push({
    part,zone,center,end,radius,facing,nearOnly:true,surfaceOnly:true
  });
  const spine=segment(hips,chest),across=segment(right,left);
  if(spine&&across){
    const span=Math.hypot(across[0],across[2]);
    if(span>.085){
      const lateral=[across[0]/span,0,across[2]/span],back=[lateral[2],0,-lateral[0]];
      const at=(t,n,r)=>point(point(hips,spine,t),n,r);
      for(const side of [lateral,lateral.map(x=>-x)]){
        const extent=Math.min(.086,.42*span);
        add('hips','waist',at(.19,side,extent),at(.56,side,extent*.8),.078,side);
      }
      add('hips','back',at(.18,back,.026),at(1.08,back,.026),.113,back);
    }
  }
  for(const side of ['left','right']){
    const part=side+'Knee',knee=p(part),upper=segment(knee,p(side+'Hip')),lower=segment(knee,p(side+'Ankle'));
    if(upper)add(part,'thigh',knee,point(knee,upper,.83),.078);
    if(lower)add(part,'shin',knee,point(knee,lower,.78),.059);
  }
  return out;
}

// Short crosswise capsules follow the displayed garment. Use the shoulder
// line and spine, independent of the headset bearing and of the solver yaw.
// These contacts are also used by the display fitter, never by ray picking.
export function frontTargets(view){
  const out=[],p=name=>view.point(name);
  const hips=p('hips'),chest=p('chest'),neck=p('neck'),left=p('leftShoulder'),right=p('rightShoulder');
  if(![hips,chest,neck,left,right].every(valid))return out;
  const across=sub(left,right),spine=sub(chest,hips),up=sub(neck,hips);
  const span=Math.hypot(...across),height=Math.hypot(...up),torso=Math.hypot(...spine);
  if(span<.13||span>.62||height<.22||height>.87||torso<.1||torso>=height||dot(up,spine)<=0)return out;
  const forward=cross(across,up),len=Math.hypot(...forward);
  if(len<span*height*.65)return out;
  const facing=forward.map(x=>x/len),scale=Math.min(1.15,Math.max(.8,height/.44));
  function strip(part,zone,origin,width,offset,radius){
    const c=point(origin,facing,offset*scale);
    out.push({part,zone,center:point(c,across,-width),end:point(c,across,width),radius:radius*scale,
      facing,nearOnly:true,surfaceOnly:true,passive:true});
  }
  strip('chest','collar',point(chest,sub(neck,chest),.39),.21,.022,.072);
  strip('chest','chest',point(hips,spine,.81),.22,.030,.101);
  strip('hips','belly',point(hips,spine,.39),.16,.031,.103);
  return out;
}

// A wrist has a forgiving pick radius. Tapping palms requires contact with
// the narrower, distal portion of a real hand, past the cuff.
export function palmTarget({part,center,end}){
  if(!valid(center)||!valid(end))return;
  const along=sub(end,center),reach=Math.hypot(...along);
  if(reach<.05||reach>.22)return;
  return {part,zone:'palm',center:point(center,along,.44),end,radius:wristRadius,
    nearOnly:true,surfaceOnly:true,passive:true};
}

// Snapshot the unmodified finger links and palm. Skip estimated, missing
// and disconnected joints. These local probes never enter the wire packet.
export function surfaceProbes(links,sample){
  const surface=[];
  for(const [segment,{a,b,r,digit}] of links.entries()){
    const source=digit===-1?(sample.palm?'palm':null):digits[digit];
    if(!source||!(r>0&&r<=.035)||a.distanceToSquared(b)>.145**2)continue;
    const origin=a.toArray(),end=b.toArray();
    if(valid(origin)&&valid(end))surface.push({origin,axis:sub(end,origin),radius:r,source,segment});
  }
  return surface;
}

// A transverse capsule through the fleshy part of the palm. Ignore missing
// or implausibly stretched knuckles instead of inventing a collision at 0,0,0.
export function palmCapsule(wrist,index,little){
  if(!valid(wrist)||!valid(index)||!valid(little))return null;
  const width=sub(little,index),span=Math.hypot(...width);
  const reach=sub(point(index,width,.5),wrist),length=Math.hypot(...reach);
  if(span<.026||span>.125||length<.032||length>.145)return null;
  const center=point(wrist,reach,.61);
  return {a:point(center,width,-.34),b:point(center,width,.34),heel:point(wrist,reach,.25),
    radius:Math.min(.026,Math.max(.016,span*.33))};
}

// Closest points of two finite segments, including either segment collapsed
// to a point (fingertip or head), parallel segments and end-cap contacts.
function distance(p,u,q,v){
  const d=sub(p,q),a=dot(u,u),b=dot(u,v),c=dot(v,v),e=dot(u,d),f=dot(v,d);
  const det=a*c-b*b;
  let s=det>1e-12?clamp((b*f-c*e)/det):0;
  const t=c>1e-10?clamp((f+b*s)/c):0;
  if(a>1e-10)s=clamp((b*t-e)/a);
  const hand=point(p,u,s),body=point(q,v,t),diff=sub(hand,body);
  return {body,diff,gap:Math.hypot(...diff)};
}

// Only fill gaps in the old wrist pick. Do not widen the selection sphere
// or use a corrected hand as the origin for holding, lifting or dragging.
export function wristSurface(sample,target){
  if(!sample.surface?.length||!valid(target.center))return Infinity;
  let axis=valid(target.end)?sub(target.end,target.center):zero;
  if(dot(axis,axis)>.22**2)axis=zero;
  let score=Infinity;
  for(const p of sample.surface){
    const d=distance(p.origin,p.axis,target.center,axis);
    score=Math.min(score,d.gap/(wristRadius+p.radius));
  }
  return score;
}

function probes(sample){
  const p=sample.palm;
  const list=[];
  if(valid(p?.a)&&valid(p?.b)&&Number.isFinite(p.radius)&&p.radius>0&&p.radius<=.035){
    list.push({source:'palm',origin:p.a,axis:sub(p.b,p.a),radius:p.radius});
    if(valid(p.heel))list.push({source:'palm',origin:p.heel,axis:zero,radius:p.radius,heel:true});
  }else if(!sample.tips&&!p){
    // Legacy point-only inputs have no hand model. A tracked hand with
    // missing knuckles must not invent a palm at the pinch midpoint.
    list.push({source:'palm',origin:sample.point,axis:zero,radius:0});
  }
  for(let i=0;i<digits.length;i++){
    const tip=sample.tips?.[i]??(i===4?sample.thumbTip:null);
    if(!valid(tip))continue;
    const r=sample.tipRadii?.[i];
    list.push({source:digits[i],origin:tip,axis:zero,radius:Number.isFinite(r)&&r>0&&r<.024?r:.009});
  }
  return list;
}

export function handContact(sample,targets,previous,hand,now,diagnostic){
  if(!valid(sample.point)||!Number.isFinite(now))return;
  if(previous&&(previous.swept||now<previous.time||now-previous.time>240||
    Math.hypot(...sub(sample.point,previous.last))>.38))previous=null;
  const original=contactWith(probes(sample),sample,targets,previous,hand,now,diagnostic);
  if(original?.data.depth>0||!sample.surface?.length)return original;
  const extra=contactWith(sample.surface,sample,targets,previous,hand,now,diagnostic);
  return extra?.data.depth>0?extra:original??extra;
}

// Bridge only the gap between two real, open-hand samples. A short tap can
// cross a thin sleeve between frames. It cannot reserve a grip or a push.
export function tipFrame(sample,now){
  if(!sample.tips?.length||sample.pressed||sample.gripping||sample.squeeze>.32||sample.trigger>.32)return;
  const tips=digits.map((_,i)=>{
    const tip=sample.tips[i]??(i===4?sample.thumbTip:null);
    return valid(tip)?[...tip]:null;
  });
  return {tips,point:[...sample.point],time:now};
}

export function sweptTouch(sample,targets,from,to,hand,now){
  if(!from||!to)return;
  const dt=(now-from.time)*.001,limit=Math.min(.135,.005+4.5*dt);
  if(!(dt>.001&&dt<=.060)||Math.hypot(...sub(to.point,from.point))>limit)return;
  const paths=[];
  for(const [i,tip] of to.tips.entries()){
    const origin=from.tips[i];
    if(!origin||!tip)continue;
    const axis=sub(tip,origin),span=Math.hypot(...axis);
    if(span<.015||span>limit)continue;
    const r=sample.tipRadii?.[i];
    paths.push({origin,axis,radius:Number.isFinite(r)&&r>0&&r<.024?r:.009,source:digits[i],swept:true});
  }
  if(!paths.length)return;
  const c=contactWith(paths,sample,targets,null,hand,now);
  if(!c||c.data.depth<.001)return;
  c.swept=true;
  c.data.depth=Math.min(c.data.depth,.015);
  return c;
}

function contactWith(shapes,sample,targets,previous,hand,now,diagnostic){
  let best,score=Infinity;
  for(const target of targets){
    const {part,zone:base}=target;
    // The large wrist pick is for selection only. The separate palm
    // contact uses the physical radius and never steals a wrist press.
    if(base==='palm'&&!target.passive)continue;
    // Direct contact can follow a posed scalp without expanding ray picks.
    const {center,radius,end,contact}=target.touchSurface??target;
    if(!Object.hasOwn(zones,base)||!zones[base].includes(part)||!valid(center)||
       !Number.isFinite(radius)||radius<=0||radius>.20)continue;
    const axis=valid(end)?sub(end,center):zero;
    if(dot(axis,axis)>.60**2)continue;
    const garment=base==='collar'||base==='chest'||base==='belly';
    if(garment){
      // A diagonal approach to the flank can send the fingers across the
      // front first. Keep the waist available on the outer side of the
      // garment, including the brief gap when fingers yield to the palm.
      const width=Math.hypot(...axis);
      if(width<.001)continue;
      const lateral=Math.abs(dot(sub(sample.point,center),axis)/width-width*.5);
      const flank=previous?.data.zone==='waist';
      if((flank&&lateral>width*.5)||(base==='belly'&&lateral>width*.25+radius))continue;
    }
    const related=previous?.data.part===part&&(previous.data.zone===base||base==='hair'&&contact)&&
      (!target.facing||previous.target?.facing&&dot(previous.target.facing,target.facing)>.65);
    for(const shape of shapes){
      const {origin,axis:u,source}=shape;
      const {body,diff,gap}=distance(origin,u,center,axis);
      const margin=related ? .016 : 0;
      const broad=radius+shape.radius-gap;
      if(diagnostic&&!target.surfaceOnly&&base!=='hair')diagnostic.armGap=Math.min(diagnostic.armGap??Infinity,Math.max(0,-broad));
      if(broad < -margin-(contact ? .031 : 0))continue;
      // The grip and the touching finger must both approach the active
      // half of the capsule. Reaching through the front is never a back hit.
      if(target.facing&&(dot(diff,target.facing)<.38*gap||dot(sub(sample.point,body),target.facing)<-.018))continue;
      const measured=contact?.(shape,margin,related?previous.data:null);
      if(measured===null)continue;
      // Reject an initial overlap (a moving body or a hand withdrawing).
      if(shape.swept&&(measured?contact({...shape,axis:zero},0):
        distance(origin,zero,center,axis).gap<=radius+shape.radius))continue;
      const zone=measured?.zone??base,side=measured?.side;
      const same=!!related&&previous.data.zone===zone&&previous.data.side===side;
      const depth=measured?.depth??broad;
      if(depth < (same?-margin:0))continue;
      // Prefer a stable digit over marginally deeper neighbours. A changing
      // closest point along a still palm must not look like sliding fingers.
      const continuous=same&&previous.data.source===source&&previous.heel===shape.heel&&
        previous.segment===shape.segment;
      // On neighbouring garment strips an open ring finger can meet the
      // lower strip first. Let an index landing on its own strip take over.
      const cost=1-depth/radius+(target.nearOnly?1:0)-(same ? .10 : 0)-(continuous ? .12 : 0)
        +(garment&&source!=='index'?.32:0);
      if(cost>=score)continue;
      score=cost;
      const normal=measured?.normal??(gap>1e-6?diff.map(x=>x/gap):[0,1,0]);
      const anchor=point(origin,u,.5),dt=continuous?(now-previous.time)*.001:0;
      const delta=dt>0?sub(anchor,previous.anchor):zero;
      const move=Math.hypot(...delta)<.38?delta:zero;
      const velocity=dt>=.001?move.map(v=>v/dt):[0,0,0];
      const data={hand,source,part,zone,since:same?previous.data.since:now,
        point:measured?.point??point(body,normal,radius),normal,depth:Math.max(0,depth),velocity};
      if(side!==undefined)data.side=side;
      const site=zone===base?target:{...target,zone,side,passive:true};
      best={target:site,data,anchor,move,heel:shape.heel,segment:shape.segment,continuing:same,last:sample.point,time:now};
    }
  }
  return best;
}

const pressTravel=.04;

// When reaching past the front of the body for a sleeve, a thumb can
// brush the garment well before the index finger arrives. Only load the
// front with the palm or a finger actually aimed into its central area.
function pressSite(sample,{target,data,swept}){
  if(swept||data.part==='head'||data.zone==='palm'||data.zone==='collar')return false;
  if(!target.passive)return true;
  if(data.zone!=='chest'&&data.zone!=='belly')return false;
  const probe=data.source==='palm'?data.point:sample.tips?.[0];
  if(!valid(probe)||!valid(target.facing)||!valid(target.center)||!valid(target.end))return false;
  const {center,end,facing,radius}=target,across=sub(end,center);
  const {diff,gap}=distance(probe,zero,center,across);
  return gap<radius+.012&&dot(diff,facing)>0&&
    Math.abs(dot(diff,across))<.44*radius*Math.hypot(...across);
}

const unitAxis=v=>valid(v)&&Math.abs(Math.hypot(v[0],v[1],v[2])-1)<=.002;

// An extended thumb can touch the garment before the palm. Keep that
// touch, but measure the palm on the same target and count wrist travel
// only once. Preserve the ordinary meter for grabs, pins and interruptions.
export function handPressure(sample,contact,previous,now,allowPalm=false){
  const prior=contact.continuing?previous:null;
  const original=wristPressure(sample,contact,prior?.ordinary??prior,now);
  const {data,target:t}=contact,pad=prior?.palmMeter;
  if(!allowPalm||!sample.controller||sample.ready===false||sample.key?.hand||!sample.palm||
     !Array.isArray(sample.contacts)||contact.swept||!t.passive||!data.depth||
     !['chest','belly'].includes(data.zone)||(!pad&&(original||prior?.pressure||data.source!=='thumb'))||
     !unitAxis(sample.back)||!unitAxis(t.facing)||dot(sample.back,t.facing)<=.47)return original;
  const sites=data.zone==='chest'?['chest','trunk']:['belly','trunk','spine','hips'];
  const hits=sample.contacts.filter(h=>Number.isInteger(h?.link)&&h.link>=0&&h.link<4&&
    h.face==='palm'&&!h.swept&&Number.isFinite(h.depth)&&h.depth>0&&valid(h.point)&&
    sites.includes(h.site)&&unitAxis(h.normal)&&dot(h.normal,t.facing)>.38);
  if(!hits.length)return original;
  const palm=handContact({point:sample.point,palm:sample.palm},[t],pad,data.hand,now);
  if(!palm?.data.depth)return original;
  const p=palm.pressure=wristPressure(sample,palm,pad,now);
  if(!p||original?.force&&!p.force)return original;
  if(p.force){
    const step=sub(sample.point,pad.last);
    if(!hits.some(h=>h.link!==hits[0].link)||-dot(step,t.facing)<=Math.SQRT1_2*Math.hypot(...step)||
       !hits.some(h=>valid(h.velocity)&&dot(h.normal,h.velocity)<0&&dot(h.normal,step)<0))return original;
  }
  contact.palmMeter=palm;
  contact.ordinary={pressure:original};
  return p;
}

// A stationary hand cannot supply work, even if a breathing shoulder or
// a rotating fingertip moves its surface sample. Measure the wrist/grip in
// world space against the outward normal at first contact. A new high-water
// mark spends each millimetre only once, so tremor and withdrawal never pull.
function wristPressure(sample,contact,previous,now){
  const controller=!!sample.controller;
  const wrist=controller?sample.point:
    sample.skeleton?.wrist&&!sample.skeleton.wrist.estimated?sample.skeleton.wrist.point:null;
  if(!valid(wrist)||sample.pressed||sample.gripping||sample.trigger>.32||sample.squeeze>.32||
     !pressSite(sample,contact))return;
  const normal=contact.data.normal,horizontal=Math.hypot(normal[0],normal[2]);
  // Crossing the edge of a rounded shoulder can project several centimetres
  // along its initial normal without actually pressing into it. Require a
  // loaded contact too. A narrow sleeve reaches that depth a little sooner.
  const loaded=contact.data.depth>=Math.min(pressTravel,.6*contact.target.radius);
  const touching=contact.data.depth>0;
  const begin=()=>touching&&horizontal>.55?{
    dir:[-normal[0]/horizontal,0,-normal[2]/horizontal],start:[...wrist],last:[...wrist],time:now,peak:0,loaded,controller
  }:undefined;
  const p=contact.continuing?previous?.pressure:null;
  // A controller grip and a tracked wrist have different origins even on the same input source.
  if(!p||p.controller!==controller||(p.gap!=null&&now-p.gap>90))return begin();
  const dt=(now-p.time)*.001,step=sub(wrist,p.last);
  if(dt<=0||dt>.1||Math.hypot(...step)>Math.min(.12,.004+dt*3.5))return begin();
  const offset=sub(wrist,p.start),travel=dot(offset,p.dir);
  const across=Math.hypot(offset[0]*p.dir[2]-offset[2]*p.dir[0],offset[1]);
  // Rebase when stroking across the surface or actually backing away.
  if(across>Math.max(.032,travel)||travel<p.peak-.018)return begin();
  // When a finger hands a loaded surface to the palm, contact can briefly
  // sit in its release margin. Preserve direction only while advancing.
  // Count the gap as spent travel and apply no force during it.
  if(!touching){
    if(!(p.force>0||p.gap!=null)||dot(step,p.dir)<=0)return;
    return {...p,last:[...wrist],time:now,gap:p.gap??p.time,force:0,peak:Math.max(p.peak,travel)};
  }
  const advance=travel-Math.max(pressTravel,p.peak);
  const force=(loaded||p.loaded)&&advance>0&&dot(step,p.dir)>.55*Math.hypot(...step)?
    Math.min(9.4,11.5*advance/dt):0;
  return {dir:p.dir,start:p.start,last:[...wrist],time:now,peak:Math.max(p.peak,travel),
    loaded:loaded||p.loaded,force,controller};
}

export function combinedPressure(contacts){
  let x=0,z=0;
  for(const {pressure:p} of contacts){
    if(!p?.force)continue;
    x+=p.dir[0]*p.force;z+=p.dir[2]*p.force;
  }
  const length=Math.hypot(x,z);
  if(length<.01)return;
  const scale=Math.min(1,9.4/length);
  return [x*scale,0,z*scale];
}
