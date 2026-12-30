// SPDX-License-Identifier: AGPL-3.0-only
import * as T from 'three';
import {palmCapsule,surfaceProbes} from './hand-contact.mjs';
import {surfaceTrim} from './body-surface.mjs';
import {HandFit,handLinks,penetration} from './hand-fit.mjs';

const fingers=['index','middle','ring','pinky'].map(f=>['metacarpal','phalanx-proximal',
  'phalanx-intermediate','phalanx-distal','tip'].map(j=>f+'-finger-'+j));
const thumb=['thumb-metacarpal','thumb-phalanx-proximal','thumb-phalanx-distal','thumb-tip'];
export const jointNames=['wrist',...thumb,...fingers.flat()];
const X=new T.Vector3(1,0,0),Z=new T.Vector3(0,0,1);
const clamp=n=>T.MathUtils.clamp(n,0,1);
const local=p=>p&&[p.x,p.y,p.z];
export const isController=k=>!k.hand&&(k.targetRayMode==='tracked-pointer'||!!k.gripSpace);

function pose(frame,space,ref,joint=false){
  if(!space)return null;
  try{return joint&&frame.getJointPose?frame.getJointPose(space,ref):frame.getPose(space,ref);}
  catch{return null;} // A just-removed input source can already have invalid spaces.
}

// An estimated transform can still be the source of the visible hand. A
// missing or malformed grip, on the other hand, must never borrow aim data.
function controllerPose(p){
  const v=p?.transform?.position,q=p?.transform?.orientation;
  if(!v||!q||!Number.isFinite(v.x)||!Number.isFinite(v.y)||!Number.isFinite(v.z))return null;
  const length=q.x*q.x+q.y*q.y+q.z*q.z+q.w*q.w;
  return length>.99&&length<1.01?p:null;
}

// Separate the visual pose from the interaction point. A missing grip may
// leave a perfectly usable pointing pose, but must not move an active grab.
export function readInput(frame,ref,space,key,state){
  const aim=controllerPose(pose(frame,key.targetRaySpace,ref));
  const ray=space.ray(aim?.transform);
  if(key.hand){
    const skeleton={};
    let roomWrist=null;
    for(let i=0;i<jointNames.length;i++){
      const name=jointNames[i];
      const joint=key.hand.get?.(name)??key.hand[i];
      const p=pose(frame,joint,ref,true),t=p?.transform;
      if(name==='wrist'&&t&&!p.emulatedPosition)roomWrist=local(t.position);
      if(t)skeleton[name]={point:space.point(t.position),orientation:space.orientation(t.orientation),
        estimated:!!p.emulatedPosition,radius:p.radius};
    }
    const tip=i=>skeleton[fingers[i][4]]?.point;
    const joints={wrist:skeleton.wrist?.point,index:tip(0),middle:tip(1),ring:tip(2),little:tip(3),
      thumb:skeleton['thumb-tip']?.point};
    const gesture=state.gesture.update(joints,frame.predictedDisplayTime??performance.now(),roomWrist,space.roomBearing);
    if(!gesture&&!joints.wrist)return null;
    const tracked=!!gesture&&!skeleton['thumb-tip'].estimated&&!skeleton['index-finger-tip'].estimated;
    const actual=name=>skeleton[name]?.estimated?null:skeleton[name];
    // Fixed slots keep a temporarily missing finger from renaming the rest.
    const ends=[...fingers,thumb].map(chain=>actual(chain.at(-1)));
    const tips=ends.map(j=>j?.point),tipRadii=ends.map(j=>j?.radius);
    const palm=palmCapsule(actual('wrist')?.point,actual(fingers[0][1])?.point,actual(fingers[3][1])?.point);
    return {key,ray,joints,skeleton,point:joints.wrist,tips,tipRadii,palm,tracked,...gesture};
  }
  if(!isController(key))return null;
  const grip=controllerPose(pose(frame,key.gripSpace,ref));
  const t=grip?.transform??aim?.transform;
  if(!t)return null;
  // Some tracked controllers deliver buttons without a mapping label or
  // only update the analogue value. Never infer a grip from a stick click.
  const gamepad=key.gamepad;
  const pad=gamepad&&gamepad.connected!==false&&(gamepad.mapping==='xr-standard'||
    (!gamepad.mapping&&key.targetRayMode==='tracked-pointer'))?gamepad.buttons??[]:[];
  const trigger=!!state.select||!!pad[0]?.pressed||pad[0]?.value>=.9;
  const squeeze=!!state.squeeze||!!pad[1]?.pressed||pad[1]?.value>=.9;
  const pressed=!!state.pulse||trigger||squeeze;
  const tracked=key.gripSpace?!!grip&&!grip.emulatedPosition:!!aim&&!aim.emulatedPosition;
  return {key,point:space.point(t.position),orientation:space.orientation(t.orientation),ray,
    pressed,triggering:trigger,gripping:squeeze,controller:true,grip:!!grip,tracked,estimatedGrip:!!grip?.emulatedPosition,
    roomGrip:local(grip?.transform.position),
    trigger:clamp(pad[0]?.value||(trigger?1:0)),
    squeeze:clamp(pad[1]?.value||(squeeze?1:0))};
}

// The wrist end of the generic-hand mesh is an oblique, flat cut. Feather
// the last 4 cm in bind space, so the fade stays attached when the hand turns.
function softenWrist(mesh,sign){
  const p=mesh.geometry.attributes.position;
  const colors=new Float32Array(p.count*4).fill(1);
  for(let i=0;i<p.count;i++){
    const distance=p.getY(i)+.33*(sign*p.getX(i)-.038);
    colors[4*i+3]=1-T.MathUtils.smoothstep(distance,.023,.064);
  }
  mesh.geometry.setAttribute('color',new T.BufferAttribute(colors,4));
  Object.assign(mesh.material,{vertexColors:true,transparent:true,alphaTest:.001,roughness:.84});
  mesh.material.color.setHex(0xe5ac91);
}

// WebXR generic-hand has 25 sibling bones in metres. Joint transforms from
// the browser are already in one shared space, not relative to each parent.
export function bindHand(model,side){
  const bones=new Map();
  const sign=side==='left'?-1:1;
  model.traverse(n=>{
    if(n.isBone)bones.set(n.name,{node:n,p:n.position.clone(),q:n.quaternion.clone()});
    if(n.isSkinnedMesh){
      n.frustumCulled=false;
      softenWrist(n,sign);
    }
  });
  if(!jointNames.every(n=>bones.has(n)))throw Error('Incomplete hand skeleton');
  const wrist=bones.get('wrist');
  const chains=fingers.map(names=>names.map(name=>bones.get(name)));
  const thumbChain=thumb.map(name=>bones.get(name));
  const center=wrist.p.clone().lerp(chains[1][1].p,.58);
  const wristFromGrip=new T.Quaternion().setFromAxisAngle(Z,sign*.98)
    .multiply(new T.Quaternion().setFromAxisAngle(X,Math.PI/2));
  const turn=new T.Quaternion(),angle=new T.Quaternion(),offset=new T.Vector3();
  const toWrist=wrist.q.clone().invert();
  function live(joints){
    model.position.set(0,0,0);model.quaternion.identity();
    const base=joints.wrist;
    if(!base)return false;
    turn.copy(base.orientation).multiply(toWrist);
    for(const [name,b] of bones){
      const t=joints[name];
      if(t){
        b.node.position.fromArray(t.point);b.node.quaternion.copy(t.orientation);
      }else{
        // If one joint disappears, avoid stretching it to the world origin.
        b.node.position.copy(b.p).sub(wrist.p).applyQuaternion(turn).add(offset.fromArray(base.point));
        b.node.quaternion.multiplyQuaternions(turn,b.q);
      }
    }
    return true;
  }
  // Fold each phalanx about its anatomical pivot. Preserve its bind length
  // and accumulate the previous rotations, so fingertips follow an arc.
  function fold(chain,bends,amount,spread=0){
    let bend=0;
    for(let i=0;i<chain.length;i++){
      const b=chain[i],parent=chain[i-1];
      if(!parent)b.node.position.copy(b.p);
      else b.node.position.copy(b.p).sub(parent.p).applyQuaternion(turn).add(parent.node.position);
      bend+=bends[i]*amount;
      // The bind pose fans outward. Bring fingers parallel as the fist
      // closes, then bend. The thumb instead rotates across the palm.
      if(chain===thumbChain){
        turn.setFromAxisAngle(Z,-sign*spread).multiply(angle.setFromAxisAngle(X,bend));
      }else{
        turn.setFromAxisAngle(Z,bend);
        if(i>0)turn.multiply(angle.setFromAxisAngle(X,spread));
      }
      b.node.quaternion.multiplyQuaternions(turn,b.q);
    }
  }
  const curl=[0,1.13,1.39,.81,0],adduct=[.024,.105,.25,.30],oppose=[-.55,-.65,-.65,0];
  const backLocal=new T.Vector3().subVectors(chains[0][1].p,chains[3][1].p).multiplyScalar(sign);
  backLocal.crossVectors(new T.Vector3().subVectors(chains[0][1].p,wrist.p),backLocal).normalize();
  function driven(s,trigger,squeeze,palmRest=0,narrow=false){
    model.quaternion.multiplyQuaternions(s.orientation,wristFromGrip);
    model.position.fromArray(s.point).sub(offset.copy(center).applyQuaternion(model.quaternion));
    wrist.node.position.copy(wrist.p);wrist.node.quaternion.copy(wrist.q);
    for(let i=0;i<4;i++){
      const rest=i===0 ? .03 : .075+.024*i,pressure=i===0?trigger:squeeze;
      fold(chains[i],curl,-sign*(rest+(1-rest)*pressure),adduct[i]*pressure);
    }
    fold(thumbChain,oppose,.055+.945*Math.max(trigger,.92*squeeze),.82*Math.max(trigger,squeeze));
    if(palmRest>0){
      // Open the thumb web around the wrist. A thumb in the ordinary
      // controller pose otherwise props the palm several cm off the cloth.
      const tip=thumbChain.at(-1).node.position;
      const axis=tip.clone().sub(wrist.p).normalize();
      const flat=axis.clone().projectOnPlane(backLocal).normalize().addScaledVector(backLocal,-.055).normalize();
      if(narrow){
        // A sleeve can catch a splayed thumb before the palm bears weight.
        // Adduct toward the index, keeping the whole thumb chain rigid.
        const along=chains[0].at(-1).node.position.clone().sub(wrist.p).projectOnPlane(backLocal).normalize();
        flat.lerp(along,.65).normalize();
      }
      turn.identity().slerp(angle.setFromUnitVectors(axis,flat),palmRest);
      for(const {node} of thumbChain){
        node.position.sub(wrist.p).applyQuaternion(turn).add(wrist.p);
        node.quaternion.premultiply(turn);
      }
    }
    return true;
  }
  const tips=[...chains,thumbChain].map(chain=>chain.at(-1).node);
  const palm=[wrist.node,chains[0][1].node,chains[3][1].node];
  const paths=[...chains,thumbChain].map(chain=>chain.slice(-4).map(b=>b.node));
  const across=new T.Vector3().subVectors(chains[0][1].p,chains[3][1].p).multiplyScalar(sign);
  const back=new T.Vector3().subVectors(center,wrist.p).cross(across).normalize().applyQuaternion(wristFromGrip);
  return {model,index:tips[0],tips,palm,paths,back,live,driven};
}

async function loadHand(side){
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
  const asset=await new GLTFLoader().loadAsync('./assets/hand-'+side+'.glb');
  return bindHand(asset.scene,side);
}

// Instant, low-poly hand for the brief loading interval or a failed download.
function basicHand(side){
  const group=new T.Group(),sign=side==='left'?-1:1;
  const mat=new T.MeshStandardMaterial({color:0xe5ac91,roughness:.84});
  const palm=new T.Mesh(new T.SphereGeometry(1,12,9),mat);
  palm.scale.set(.042,.022,.056);group.add(palm);
  const capsule=new T.CapsuleGeometry(.009,.05,4,10);
  const digits=[];
  for(let i=0;i<4;i++){
    const pivot=new T.Group(),bone=new T.Mesh(capsule,mat);
    pivot.position.set(sign*(i-1.5)*.019,0,-.037);
    bone.rotation.x=Math.PI/2;bone.position.z=-.029;
    if(i===3)bone.scale.y=.75;
    pivot.add(bone);group.add(pivot);digits.push(pivot);
  }
  const thumb=new T.Mesh(capsule,mat);
  thumb.position.set(-sign*.04,-.009,-.012);thumb.rotation.set(1.4,.42*sign,0);
  group.add(thumb);
  return {group,digits,thumb,update(s,trigger,squeeze){
    group.position.fromArray(s.point);group.quaternion.copy(s.orientation??s.skeleton?.wrist?.orientation??new T.Quaternion());
    for(let i=0;i<4;i++)digits[i].rotation.x=-.12-1.65*(i===0?trigger:squeeze);
  }};
}

function basicLinks(basic){
  const world=(n,x,y,z)=>n.localToWorld(new T.Vector3(x,y,z));
  const palm=(x,z)=>world(basic.group,x,0,z);
  const links=[{a:palm(0,.035),b:palm(0,-.032),r:.023,digit:-1},
    {a:palm(-.023,0),b:palm(.023,0),r:.022,digit:-1},
    {a:world(basic.thumb,0,-.029,0),b:world(basic.thumb,0,.029,0),r:.009,digit:4}];
  for(const [i,d] of basic.digits.entries()){
    links.push({a:world(d,0,0,0),b:world(d,0,0,i===3?-.048:-.055),r:.009,digit:i});
  }
  return {links,digits:[]};
}

// The visible palm can turn towards the fabric after contact. Picking,
// pressure and wrist pickup still see the unchanged controller pose in show().
const basis=(along,back)=>{
  const x=along.clone().cross(back).normalize();
  const y=back.clone().cross(x);
  return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x,y,back));
};

export class PalmRest {
  weight=0;
  target=new T.Quaternion();
  anchor=new T.Vector3();
  reset(){
    this.weight=0;this.anchor.setScalar(0);this.previous=this.arc=null;
    this.touched=-Infinity;this.release=0;this.openTime=0;
  }
  pose(sample,shape,shells,side,elapsed,held){
    if(!sample?.controller||!sample.ready||held||sample.skeleton||!sample.orientation){
      this.reset();return;
    }
    const {contact:c,point,orientation}=sample;
    const open=!sample.pressed&&!sample.gripping&&(sample.trigger??0)<.28&&(sample.squeeze??0)<.32;
    let h=open&&c&&!c.swept&&c.data.zone==='chest'&&
      shells.find(h=>h.key==='chest'&&h.inv);
    if(!h&&!this.weight){this.previous=null;this.openTime=0;return;}
    const p=new T.Vector3().fromArray(point);
    if(this.previous&&p.distanceToSquared(this.previous)>.38**2)this.reset();
    this.previous=p;
    const dt=Math.min(50,elapsed);
    // The logical hit has a 16 mm release margin and clamps depth to zero.
    // Bridge only tiny tremors at its edge. Compare the same probe with the
    // moving cloth so a real withdrawal, a squeeze or a new hit releases it.
    if(h){
      const probe=c.segment??(c.heel?'heel':c.data.source);
      const gap=new T.Vector3().fromArray(c.anchor??point).sub(new T.Vector3().fromArray(c.data.point))
        .dot(new T.Vector3().fromArray(c.data.normal));
      if(c.data.depth>0){
        this.touched=c.time;this.reach=gap+c.data.depth;this.probe=probe;
      }else if(!this.weight||!c.continuing||probe!==this.probe||c.time-this.touched>140||
        gap>this.reach+.0015)h=null;
    }
    // The hit can outlive an open palm, e.g. while holding a button.
    // Count only open contact towards a new alignment.
    if(!h){this.touched=-Infinity;this.openTime=0;}
    else if(c.data.depth>0)this.openTime=Math.min(c.time-c.data.since,(this.openTime??0)+dt);
    const goal=!h?0:c.data.depth>0?T.MathUtils.smoothstep(this.openTime,18,98):this.weight;
    // Ease out from rest. A first-order decay alone can fling the wrist
    // several centimetres in the first withdrawal frame. Integrate the
    // ramp over each frame so low and high refresh rates release together.
    let decay=dt/62;
    if(goal<this.weight){
      decay=dt*(2*this.release+dt)/96**2;
      this.release+=dt;
    }else this.release=0;
    const next=this.weight+(this.weight-goal)*Math.expm1(-decay);
    if(h&&goal){
      // Use the displayed torso's axes, including when turned or tilted.
      // Point the fingers up and slightly inwards. Keep a little wrist roll.
      const along=h.d.clone().normalize();
      const facing=new T.Vector3().fromArray(c.target.facing);
      const up=facing.clone().cross(along).normalize();
      const n=new T.Vector3().fromArray(c.data.normal).lerp(facing,.42).normalize();
      const raw=shape.back??new T.Vector3(0,1,0).applyQuaternion(orientation);
      const axis=shape.back?shape.links[1].b.clone().sub(shape.links[0].a).normalize():
        new T.Vector3(0,0,-1).applyQuaternion(orientation);
      const fingers=up.addScaledVector(along,(side==='left' ? .37 : -.37)+.35*axis.dot(along));
      const turn=basis(fingers,n).multiply(basis(axis,raw).invert()).multiply(orientation);
      const pointOnShell=new T.Vector3().fromArray(c.data.point);
      const u=T.MathUtils.clamp(pointOnShell.sub(h.a).dot(h.d)*h.inv,0,1);
      const place=h.a.clone().addScaledVector(h.d,u).addScaledVector(n,h.r+.027).sub(p);
      // A fingertip may lead the controller by 12 cm. Limit correction
      // along the surface so a pass near the edge never pulls the hand sideways.
      const depth=place.dot(n);
      place.addScaledVector(n,-depth).clampLength(0,.043).addScaledVector(n,depth).clampLength(0,.115);
      const follow=this.weight>.004?-Math.expm1(-dt/32):1;
      this.target.slerp(turn,follow);this.anchor.lerp(place,follow);
    }
    this.weight=next<.002?0:next;
    if(!this.weight){this.arc=null;return;}
    // Repeated shortest-arc slerps swap sides as a rolling controller
    // crosses 180 degrees. Follow the same relative rotation through the
    // blend. Once aligned, the next release can take the short way again.
    const arc=orientation.clone().invert().multiply(this.target);
    if((this.arc?this.arc.dot(arc):arc.w)<0)arc.set(-arc.x,-arc.y,-arc.z,-arc.w);
    this.arc=this.weight>.998?null:arc;
    const axis=new T.Vector3(arc.x,arc.y,arc.z),sin=axis.length();
    const shown=orientation.clone();
    if(sin>1e-8)shown.multiply(new T.Quaternion().setFromAxisAngle(
      axis.divideScalar(sin),2*Math.atan2(sin,arc.w)*this.weight));
    return {orientation:shown,
      anchor:this.anchor.clone().multiplyScalar(this.weight),amount:this.weight};
  }
}

export function handVisual(parent,side){
  const root=new T.Group(),basic=basicHand(side);
  root.name='xr-hand-'+side;root.visible=false;
  parent.add(root);root.add(basic.group);
  // A thin band on the user's own wrist remains visible even when the
  // controller cannot vibrate. It follows the hand, never the aim ray.
  const band=new T.Mesh(new T.TorusGeometry(.032,.003,6,32),
    new T.MeshBasicMaterial({color:0x34dbc6,toneMapped:false}));
  band.name='xr-contact-'+side;band.visible=false;root.add(band);
  const finger=new T.Vector3();
  const position=node=>node.getWorldPosition(finger).toArray();
  const fitter=new HandFit(),rest=new PalmRest();
  const roll=new T.Quaternion(),aim=new T.Quaternion(),turn=new T.Quaternion();
  const relative=new T.Vector3(),trim=new T.Vector3();
  let rig,loading,last,owner,sample,rawShape,trigger=0,squeeze=0,holding=0,elapsed=0;
  let blueUntil=-Infinity,thumbClearance=0;
  function prepare(){
    if(!loading)loading=loadHand(side).then(value=>{
      rig=value;rig.model.visible=false;root.add(rig.model);
    }).catch(()=>{loading=null;});
  }
  function show(s,now){
    // The previous frame's visual correction must never enter a new pick.
    root.position.setScalar(0);
    sample=s;rawShape=null;band.visible=false;
    root.visible=!!s;
    if(!s?.ready||s.key!==owner||now-last>240||now<last){
      fitter.reset();rest.reset();holding=thumbClearance=0;trim.setScalar(0);roll.identity();blueUntil=-Infinity;
    }
    if(!s){owner=null;return;}
    s.hand=side;
    elapsed=owner===s.key?Math.max(0,now-last):0;
    const a=owner===s.key?1-Math.exp(-elapsed/45):1;
    owner=s.key;last=now;
    trigger+=((s.trigger??Number(!!s.pressed))-trigger)*a;
    squeeze+=((s.squeeze??0)-squeeze)*a;
    const detailed=rig&&(s.skeleton?rig.live(s.skeleton):rig.driven(s,trigger,squeeze));
    if(rig)rig.model.visible=!!detailed;
    basic.group.visible=!detailed;
    if(!detailed)basic.update(s,trigger,squeeze);
    // Resolve contact on exactly this displayed pose, before picking. Keep
    // the grip origin independent so finger curl never drags a held wrist.
    if(s.controller&&s.ready){
      if(detailed){
        s.tips=rig.tips.map(position);
        s.palm=palmCapsule(...rig.palm.map(position));
      }else{
        s.tips=basic.digits.map((node,i)=>node.localToWorld(finger.set(0,0,i===3?-.054:-.063)).toArray());
        // Touch the model with the thumb too, without enlarging the four
        // original fingertip targets for grabbing until the hand mesh loads.
        s.thumbTip=basic.thumb.localToWorld(finger.set(0,-.031,0)).toArray();
        const edge=x=>basic.group.localToWorld(finger.set(x,0,0)).toArray();
        s.palm={a:edge(-.02),b:edge(.02),radius:.022};
      }
    }
    if(s.ready){
      rawShape=detailed?handLinks(rig,side,s,trigger,squeeze):basicLinks(basic);
      // Copy the same capsules used for collision before any visual bending.
      // Never use bind-pose guesses as tracked joints during occlusion.
      if(detailed||s.controller){
        s.surface=surfaceProbes(rawShape.links,s);
        if(rawShape.back&&s.palm)s.back=rawShape.back.toArray();
      }
    }
  }
  function fit(shells,eye,held,touching,armAt,view,support){
    if(!sample?.ready){fitter.reset();return;}
    const part=held(sample.key);
    const material=typeof armAt==='function'?armAt(sample.key):armAt;
    const arm=material?.center??material;
    let index=trigger,other=squeeze,anchor;
    const load=!part&&sample.contacts&&support?.hands?.[side];
    if(load)rest.reset();
    const contact=!load&&rest.pose(sample,rawShape,shells,side,elapsed,part);
    if(contact){
      holding=0;roll.identity();
      const shown={orientation:contact.orientation,point:sample.point};
      // Ring and little fingers already curl more in the neutral pose.
      // Keep their tips from lifting the palm off the upper torso.
      index+=(.27-index)*contact.amount;
      other+=(.20-other)*contact.amount;
      anchor=contact.anchor;
      if(rig?.model.visible){
        rig.driven(shown,index,other,contact.amount);
        rawShape=handLinks(rig,side,sample,index,other);
      }else{
        basic.update(shown,index,other);
        rawShape=basicLinks(basic);
      }
    }else if(sample.meeting&&sample.controller&&rig?.model.visible){
      // Close all four fingers together even when using only the index
      // trigger. The measured palm and the physical grip never move.
      holding=0;roll.identity();
      const {curl,weight,back}=sample.meeting;
      index=.38*curl;other=.43*curl;
      const orientation=turn.setFromAxisAngle(back,(side==='left'?-1:1)*.74*weight).multiply(sample.orientation);
      rig.driven({point:sample.point,orientation},index,other);
      rawShape=handLinks(rig,side,sample,index,other);
    }else if(part&&material?.surface&&sample.controller&&rig?.model.visible){
      const {normal,surface,radius}=material;
      const mix=-Math.expm1(-elapsed/54);
      const range=relative.fromArray(sample.point).distanceTo(surface);
      const target=1-T.MathUtils.smoothstep(range,.16,.29);
      holding+=(target-holding)*mix;
      // Preserve the player's chosen approach. Curl both sets of fingers
      // around the local cross-section, never flip a backhand by 180°.
      const outward=rig.back.clone().applyQuaternion(sample.orientation);
      const facing=outward.dot(normal);
      const available=T.MathUtils.smoothstep(facing,-.8,-.12);
      aim.identity().rotateTowards(turn.setFromUnitVectors(outward,normal),1.2*available*target);
      roll.slerp(aim,mix);
      const wrap=.39-.24*T.MathUtils.smoothstep(radius,.025,.10);
      index+=(wrap+.07*trigger-index)*holding;
      other+=(wrap+.07*squeeze-other)*holding;
      thumbClearance+=(.52*available-thumbClearance)*mix;
      const orientation=turn.multiplyQuaternions(roll,sample.orientation);
      rig.driven({point:sample.point,orientation},index,other,thumbClearance);
      rawShape=handLinks(rig,side,sample,index,other);
      const palm=rawShape.links[1].b;
      anchor=surface.clone().addScaledVector(normal,.014).sub(palm).clampLength(0,.135).multiplyScalar(holding);
    }else if(sample.controller&&rig?.model.visible){
      // A local grip leaves room in the fist for the wrist. A distant ray
      // or a tracked hand must never be pulled into a canned holding pose.
      const wrist=part?.endsWith('Hand')&&shells.find(h=>h.key===part);
      const distance=wrist?relative.fromArray(sample.point).sub(wrist.a).length():Infinity;
      const amount=1-T.MathUtils.smoothstep(distance,.065,.115);
      const mix=-Math.expm1(-elapsed/55);
      holding+=(amount-holding)*mix;
      aim.identity();
      if(amount>0){
        const outward=rig.back.clone().applyQuaternion(sample.orientation);
        // Use only the held wrist and controller. Looking around should
        // never reorient a held hand. Ease towards the near side of the cuff.
        const normal=Z.clone().applyQuaternion(sample.orientation).addScaledVector(outward,.65)
          .addScaledVector(relative,5).projectOnPlane(wrist.d).normalize();
        if(normal.lengthSq()>.9&&normal.dot(outward)>-.8){
          aim.rotateTowards(turn.setFromUnitVectors(outward,normal),.45*amount);
          anchor=normal.multiplyScalar(.052).sub(relative).clampLength(0,.055).multiplyScalar(holding*amount);
        }
      }
      roll.slerp(aim,mix);
      const open=load||!part&&!sample.pressed&&sample.contacts?.some(c=>c.link<4&&c.face==='palm'&&c.depth>.004);
      thumbClearance+=((open?1:0)-thumbClearance)*mix;
      if(holding>.003||thumbClearance>.003){
        index+=(.35-.7*trigger)*holding;
        other+=(.4-.75*squeeze)*holding;
        const orientation=turn.multiplyQuaternions(roll,sample.orientation);
        rig.driven({orientation,point:sample.point},index,other,thumbClearance,!!load?.base);
        rawShape=handLinks(rig,side,sample,index,other);
      }
    }
    const shape=rawShape;
    const meeting=sample.meeting;
    let targetPalm,match=0;
    if(meeting&&meeting.weight>.25&&view){
      const other=meeting.side,part=other+'Hand';
      const wrist=view.point(part),first=view.point(other+'IndexProximal'),last=view.point(other+'LittleProximal');
      if(wrist&&first&&last){
        // The joined palm and cuff are already constrained by the shared
        // pose. A generic sphere around the curled fingers would separate
        // the palms again. Keep the forearm and the rest of the body.
        shells=shells.filter(h=>h.key!==part&&h.key!==other+'Wrist');
        match=T.MathUtils.smoothstep(meeting.weight,.52,.95);
        if(match>0&&sample.controller&&rig?.model.visible){
          const knuckles=new T.Vector3(...first).lerp(new T.Vector3(...last),.5);
          const span=shape.links[3];
          const own=shape.links[0].a.clone().lerp(span.a.clone().lerp(span.b,.5),.82);
          targetPalm=new T.Vector3(...wrist).lerp(knuckles,.83).addScaledVector(meeting.back,.038).sub(own);
          match*=1-T.MathUtils.smoothstep(targetPalm.length(),.135,.24);
          targetPalm.clampLength(0,.125);
          anchor=targetPalm.clone().multiplyScalar(match);
        }
      }
    }
    if(!anchor&&part&&arm&&sample.hit?.directGrip){
      // Keep the closing palm next to the captured section. Limit the
      // visual reach, including when a joint hits its range of motion.
      const r=sample.hit.surfaceOnly?sample.hit.radius:sample.hit.zone==='shoulder'?.071:sample.hit.zone==='upperArm'?.052:.036;
      const distance=relative.fromArray(sample.point).sub(arm).length();
      if(distance>r+.025&&distance<.32){
        const gain=1-T.MathUtils.smoothstep(distance,.23,.32);
        anchor=relative.setLength(-Math.min(.09,distance-r-.025)*gain);
      }
    }
    const base=load?.base&&view?.point(load.base),joint=load?.joint&&view?.point(load.joint);
    if(base&&joint&&shape.back&&sample.controller){
      const a=new T.Vector3(...base);
      const axis=new T.Vector3(...joint).sub(a);
      const center=shape.links[1].b;
      const gap=load.joint.endsWith('Knee')?.083:.051;
      // Seat just below the loaded segment. The normal collision pass still
      // has final authority over the palm and each of the finger links.
      const under=relative.copy(axis).normalize();
      const t=T.MathUtils.clamp(center.clone().sub(a).dot(under),.11,.52*axis.length());
      anchor=a.addScaledVector(under,t).sub(center);
      anchor.addScaledVector(new T.Vector3(0,-1,0).projectOnPlane(under).normalize(),gap);
      const approach=shape.links[0].a.clone().sub(center).normalize();
      anchor.addScaledVector(approach,.013).clampLength(0,.12);
      shape.seat=under.clone();
      shape.approach=approach;
    }
    shape.anchor=anchor;
    root.position.copy(fitter.solve(sample,shape,shells,last,eye));
    if(rig?.model.visible&&sample.controller&&!meeting&&!contact&&
        (material?.surface||!part&&sample.contacts?.length)){
      const patches=shells.filter(h=>h.triangles?.length&&
        penetration(shape.links,[h],root.position,null,.016)>0);
      const center=relative.copy(shape.links[1].b).add(root.position);
      const delta=surfaceTrim(rig.model,patches,center);
      if(delta){
        trim.lerp(delta,-Math.expm1(-elapsed/21)).clampLength(0,delta.length());
        const proposed=root.position.clone().add(trim);
        const obstacles=shells.filter(h=>h.planes&&!h.triangles||h.key.endsWith('Hand'));
        if(!penetration(shape.links,obstacles,proposed))root.position.copy(proposed);
      }else trim.setScalar(0);
    }else trim.setScalar(0);
    if(sample.controller&&rig?.model.visible&&!meeting&&!contact&&!load&&
       (part?material?.surface&&material.normal:sample.contacts?.length)){
      fitter.settle(shape.links,shells,root.position,part?{...material,key:part}:null,Math.min(.05,elapsed*.001));
    }else fitter.patch=null;
    if(targetPalm){
      // Only share the small correction where the surfaces really meet.
      // Keep obstacle responses when the player has moved out of reach.
      const together=root.position.clone().lerp(targetPalm,match);
      const obstacles=shells.filter(h=>h.key!==meeting.side+'Forearm');
      if(penetration(shape.links,obstacles,together)<.001)root.position.copy(together);
    }
    if((part||sample.contacts?.length||sample.hit?.joined||touching?.(sample.key))&&(!sample.skeleton||sample.skeleton.wrist)){
      const {a,b}=shape.links[0];
      band.position.copy(a).lerp(b,.14);
      band.quaternion.setFromUnitVectors(Z,relative.subVectors(b,a).normalize());
      // Bridge only the colour over sub-frame hand jitter, never the force.
      if(!sample.contact?.continuing||!sample.contact?.pressure)blueUntil=-Infinity;
      if(sample.pushing)blueUntil=last+85;
      band.material.color.setHex(part?0xffb343:last<blueUntil?0x4294ff:0x34dbc6);
      band.visible=true;
    }
  }
  return {prepare,show,fit};
}
