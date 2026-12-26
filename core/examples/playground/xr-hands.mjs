// SPDX-License-Identifier: AGPL-3.0-only
import * as T from 'three';

const fingers=['index','middle','ring','pinky'].map(f=>['metacarpal','phalanx-proximal',
  'phalanx-intermediate','phalanx-distal','tip'].map(j=>f+'-finger-'+j));
const thumb=['thumb-metacarpal','thumb-phalanx-proximal','thumb-phalanx-distal','thumb-tip'];
export const jointNames=['wrist',...thumb,...fingers.flat()];
const X=new T.Vector3(1,0,0),Z=new T.Vector3(0,0,1);
const clamp=n=>T.MathUtils.clamp(n,0,1);
export const isController=k=>!k.hand&&(k.targetRayMode==='tracked-pointer'||!!k.gripSpace);

function pose(frame,space,ref,joint=false){
  if(!space)return null;
  try{return joint&&frame.getJointPose?frame.getJointPose(space,ref):frame.getPose(space,ref);}
  catch{return null;} // A just-removed input source can already have invalid spaces.
}

// Separate the visual pose from the interaction point. A missing grip may
// leave a perfectly usable pointing pose, but must not move an active grab.
export function readInput(frame,ref,space,key,state){
  const aim=pose(frame,key.targetRaySpace,ref);
  const ray=space.ray(aim?.transform);
  if(key.hand){
    const skeleton={};
    for(let i=0;i<jointNames.length;i++){
      const name=jointNames[i];
      const joint=key.hand.get?.(name)??key.hand[i];
      const p=pose(frame,joint,ref,true),t=p?.transform;
      if(t)skeleton[name]={point:space.point(t.position),orientation:space.orientation(t.orientation),
        estimated:!!p.emulatedPosition};
    }
    const tip=i=>skeleton[fingers[i][4]]?.point;
    const joints={wrist:skeleton.wrist?.point,index:tip(0),middle:tip(1),ring:tip(2),little:tip(3),
      thumb:skeleton['thumb-tip']?.point};
    const gesture=state.gesture.update(joints,frame.predictedDisplayTime??performance.now());
    if(!gesture&&!joints.wrist)return null;
    const tracked=!!gesture&&!skeleton['thumb-tip'].estimated&&!skeleton['index-finger-tip'].estimated;
    return {key,ray,joints,skeleton,point:joints.wrist,tracked,...gesture};
  }
  if(!isController(key))return null;
  const grip=pose(frame,key.gripSpace,ref);
  const t=grip?.transform??aim?.transform;
  if(!t)return null;
  const pad=key.gamepad?.mapping==='xr-standard'?key.gamepad.buttons??[]:[];
  const trigger=!!state.select||!!pad[0]?.pressed;
  const squeeze=!!state.squeeze||!!pad[1]?.pressed;
  const pressed=!!state.pulse||trigger||squeeze;
  const tracked=key.gripSpace?!!grip&&!grip.emulatedPosition:!!aim&&!aim.emulatedPosition;
  return {key,point:space.point(t.position),orientation:space.orientation(t.orientation),ray,
    pressed,controller:true,grip:!!grip,tracked,
    trigger:clamp(pad[0]?.value||(trigger||state.pulse&&!squeeze?1:0)),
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
  const wrist=bones.get('wrist'),index=bones.get('index-finger-tip');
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
  function driven(s,trigger,squeeze){
    model.quaternion.multiplyQuaternions(s.orientation,wristFromGrip);
    model.position.fromArray(s.point).sub(offset.copy(center).applyQuaternion(model.quaternion));
    wrist.node.position.copy(wrist.p);wrist.node.quaternion.copy(wrist.q);
    for(let i=0;i<4;i++){
      const rest=i===0 ? .03 : .075+.024*i,pressure=i===0?trigger:squeeze;
      fold(chains[i],curl,-sign*(rest+(1-rest)*pressure),adduct[i]*pressure);
    }
    fold(thumbChain,oppose,.055+.945*Math.max(trigger,.92*squeeze),.82*Math.max(trigger,squeeze));
    return true;
  }
  return {model,index:index.node,live,driven};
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
  return {group,update(s,trigger,squeeze){
    group.position.fromArray(s.point);group.quaternion.copy(s.orientation??s.skeleton?.wrist?.orientation??new T.Quaternion());
    for(let i=0;i<4;i++)digits[i].rotation.x=-.12-1.65*(i===0?trigger:squeeze);
  }};
}

export function handVisual(parent,side){
  const root=new T.Group(),basic=basicHand(side);
  root.name='xr-hand-'+side;root.visible=false;
  parent.add(root);root.add(basic.group);
  const finger=new T.Vector3();
  let rig,loading,last,owner,trigger=0,squeeze=0;
  function prepare(){
    if(!loading)loading=loadHand(side).then(value=>{
      rig=value;rig.model.visible=false;root.add(rig.model);
    }).catch(()=>{loading=null;});
  }
  function show(s,now){
    root.visible=!!s;
    if(!s){owner=null;return;}
    const a=owner===s.key?1-Math.exp(-Math.max(0,now-last)/45):1;
    owner=s.key;last=now;
    trigger+=((s.trigger??Number(!!s.pressed))-trigger)*a;
    squeeze+=((s.squeeze??0)-squeeze)*a;
    const detailed=rig&&(s.skeleton?rig.live(s.skeleton):rig.driven(s,trigger,squeeze));
    if(rig)rig.model.visible=!!detailed;
    basic.group.visible=!detailed;
    if(!detailed)basic.update(s,trigger,squeeze);
    return detailed?rig.index.getWorldPosition(finger):s.joints?.index?finger.fromArray(s.joints.index):null;
  }
  return {prepare,show};
}
