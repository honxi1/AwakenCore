// SPDX-License-Identifier: AGPL-3.0-only
// A small union of convex patches follows the visible skin and clothing.
// Sample indexed vertices once per model. During XR only the bones and
// supporting planes move. Neither the camera nor a screen ray is involved.
import {Vector3 as V,Quaternion,Matrix4,Triangle} from 'three';
const cache=new WeakMap();
const directions=[];
for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++)for(let z=-1;z<=1;z++){
  if(x||y||z)directions.push(new V(x,y,z).normalize());
}

function bodyPart(name){
  const side=name.includes('_L_')?'left':name.includes('_R_')?'right':null;
  if(/Skirt/.test(name))return 'hips';
  if(/Bust|UpperChest/.test(name))return 'chest';
  if(/_Neck$/.test(name))return 'neck';
  if(/_Chest$/.test(name))return 'trunk';
  if(/_Spine$/.test(name))return 'spine';
  if(/_Hips$/.test(name))return 'hips';
  if(!side)return;
  if(/_Shoulder$/.test(name))return 'shoulders';
  if(/_UpperArm$/.test(name))return side+'UpperArm';
  if(/LowerArm|Sleeve/.test(name))return side+'Forearm';
  if(/_Hand$/.test(name))return side+'Hand';
  if(/_UpperLeg$/.test(name))return side+'Thigh';
  if(/_LowerLeg$/.test(name))return side+'Calf';
  if(/_Foot$|_ToeBase$/.test(name))return side+'Foot';
}

// Clothing on a limb narrows along the bone. World-aligned planes alone
// bridge the taper and can leave a finger a centimetre off a sleeve.
// Estimate its principal axis once, in bone space, then fit shallow slopes.
function supports(key,points){
  if(!/Arm$|Forearm$|Thigh$|Calf$/.test(key))return directions;
  let axis=points.reduce((a,b)=>a.lengthSq()>b.lengthSq()?a:b).clone().normalize();
  for(let i=0;i<6;i++){
    const next=new V();
    for(const p of points)next.addScaledVector(p,axis.dot(p));
    if(next.lengthSq()<1e-12)return directions;
    axis=next.normalize();
  }
  const u=(Math.abs(axis.y)<.8?new V(0,1,0):new V(1,0,0)).cross(axis).normalize();
  const v=axis.clone().cross(u);
  const set=[...directions];
  for(let i=0;i<12;i++){
    const t=i*Math.PI/6;
    for(const slope of [0,-.21,.21])
      set.push(u.clone().multiplyScalar(Math.cos(t)).addScaledVector(v,Math.sin(t)).addScaledVector(axis,slope).normalize());
  }
  return set;
}

function measure(avatar){
  const buckets=new Map(),world=new V();
  avatar.group.traverse(mesh=>{
    if(!mesh.isSkinnedMesh||!mesh.visible||!mesh.skeleton)return;
    const name=[mesh.material].flat()[0]?.name??'';
    if(!/Body_\d+_SKIN|Tops_\d+_CLOTH|Shoes_\d+_CLOTH/.test(name))return;
    // Several primitives share one POSITION stream. Iterating the whole
    // array would include hidden geometry and unrelated decorations.
    const {attributes,index}=mesh.geometry;
    const {skinWeight,skinIndex}=attributes;
    if(!skinWeight||!skinIndex)return;
    const seen=new Set(),vertices=[];
    for(let j=0;j<(index?.count??attributes.position.count);j++){
      const i=index?index.getX(j):j;
      if(seen.has(i))continue;
      seen.add(i);
      let weight=0,bone;
      for(let k=0;k<4;k++){
        const w=skinWeight.getComponent(i,k);
        if(w<=weight)continue;
        weight=w;bone=mesh.skeleton.bones[skinIndex.getComponent(i,k)];
      }
      if(!bone)continue;
      const key=bodyPart(bone.name);
      if(!key)continue;
      mesh.getVertexPosition(i,world).applyMatrix4(mesh.matrixWorld);
      if(!buckets.has(bone))buckets.set(bone,{
        bone,key,points:[],triangles:[],inverse:new Matrix4().copy(bone.matrixWorld).invert()
      });
      const bucket=buckets.get(bone);
      const point=world.clone().applyMatrix4(bucket.inverse);
      if(point.lengthSq()>=.72**2)continue;
      bucket.points.push(point);
      vertices[i]={mesh,i,bucket,p:new V()};
    }
    for(let j=0;j+2<(index?.count??attributes.position.count);j+=3){
      const a=vertices[index?index.getX(j):j],b=vertices[index?index.getX(j+1):j+1],
        c=vertices[index?index.getX(j+2):j+2];
      if(!a||!b||!c)continue;
      const t={a,b,c,face:new Triangle(a.p,b.p,c.p)};
      a.bucket.triangles.push(t);
      if(b.bucket!==a.bucket)b.bucket.triangles.push(t);
      if(c.bucket!==a.bucket&&c.bucket!==b.bucket)c.bucket.triangles.push(t);
    }
  });
  const patches=[];
  for(const {bone,key,points,triangles} of buckets.values()){
    if(points.length<5)continue;
    const center=points.reduce((v,p)=>v.add(p),new V()).multiplyScalar(1/points.length);
    let radius=0;
    for(const p of points)radius=Math.max(radius,p.sub(center).length());
    if(!(radius>.008&&radius<.46))continue;
    const planes=supports(key,points).map(local=>{
      let extent=-Infinity;
      for(const p of points)extent=Math.max(extent,p.dot(local));
      return {local,n:new V(),extent:extent+.001};
    });
    patches.push({bone,key,triangles,id:bone.uuid,center,r:radius+.019,planes,last:new Quaternion(0,0,0,0)});
  }
  return patches;
}

const turn=new Quaternion(),zero=new V();
export function skinPatches(avatar){
  if(!avatar?.vita||!avatar.group)return [];
  if(!cache.has(avatar))cache.set(avatar,measure(avatar));
  return cache.get(avatar).map(({bone,key,triangles,id,center,r,planes,last})=>{
    turn.setFromRotationMatrix(bone.matrixWorld).normalize();
    if(!turn.equals(last)){
      for(const plane of planes)plane.n.copy(plane.local).applyQuaternion(turn);
      last.copy(turn);
    }
    // Keep an immutable orientation for inter-frame relative velocity.
    return {key,id,r,planes,triangles,rotation:last.clone(),a:center.clone().applyMatrix4(bone.matrixWorld),d:zero,inv:0};
  });
}

// The contact envelope is deliberately conservative. Trim just the visible
// gap against the deformed garment on a loaded hand. Only triangles in a
// nearby patch are skinned, leaving both input and the collision solver alone.
const samples=new WeakMap();
function landmarks(model){
  if(!samples.has(model)){
    const hand=[];
    model.traverse(mesh=>{
      if(!mesh.visible||!mesh.isSkinnedMesh)return;
      const cells=new Set(),{attributes,index}=mesh.geometry;
      for(let j=0;j<(index?.count??attributes.position.count);j++){
        const i=index?index.getX(j):j;
        const p=new V().fromBufferAttribute(attributes.position,i);
        const cell=[p.x,p.y,p.z].map(x=>Math.round(x/.007)).join();
        if(!cells.has(cell)){hand.push({mesh,i,p});cells.add(cell);}
      }
    });
    samples.set(model,hand);
  }
  return samples.get(model);
}
let serial=0;
function update(v){
  if(v.serial===serial)return;
  v.mesh.getVertexPosition(v.i,v.p).applyMatrix4(v.mesh.matrixWorld);
  v.serial=serial;
}

// A small hand-local grid keeps the narrow phase proportional to the
// nearby triangles. A cell holds a linked list of actual hand vertices.
const closest=new V(),toward=new V(),center=new V();
const dim=20,row=dim*dim,cells=new Int32Array(row*dim);
const cell=x=>Math.floor(x/.02+dim*.5);
export function surfaceTrim(model,patches,origin){
  if(!patches.length)return null;
  serial++;
  // SkinnedMesh refreshes the inverse bind transform in updateMatrixWorld.
  // Updating only the bones would read back the previous frame's offset.
  model.parent?.updateWorldMatrix(true,false);
  model.updateMatrixWorld(true);
  const points=landmarks(model);
  cells.fill(-1);
  for(let i=0;i<points.length;i++){
    const v=points[i];
    update(v);
    const x=cell(v.p.x-origin.x),y=cell(v.p.y-origin.y),z=cell(v.p.z-origin.z);
    if(x<0||y<0||z<0||x>=dim||y>=dim||z>=dim)continue;
    const id=x+y*dim+z*row;
    v.next=cells[id];cells[id]=i;
  }
  const best=new V();
  let gap=.018;
  for(const {triangles} of patches)for(const t of triangles){
    if(t.serial===serial)continue;
    t.serial=serial;
    update(t.a);update(t.b);update(t.c);
    const {face}=t;
    face.getMidpoint(center);
    const rad=Math.sqrt(Math.max(center.distanceToSquared(face.a),center.distanceToSquared(face.b),
      center.distanceToSquared(face.c)));
    if(center.distanceToSquared(origin)>(.147+rad)**2)continue;
    const pad=gap+rad;
    const x=center.x-origin.x,y=center.y-origin.y,z=center.z-origin.z;
    const x0=Math.max(0,cell(x-pad)),x1=Math.min(dim-1,cell(x+pad));
    const y0=Math.max(0,cell(y-pad)),y1=Math.min(dim-1,cell(y+pad));
    const z0=Math.max(0,cell(z-pad)),z1=Math.min(dim-1,cell(z+pad));
    for(let k=z0;k<=z1;k++)for(let j=y0;j<=y1;j++)for(let i=x0;i<=x1;i++){
      for(let m=cells[k*row+j*dim+i];m!==-1;m=points[m].next){
        const {p}=points[m];
        if(center.distanceToSquared(p)>(rad+gap)**2)continue;
        face.closestPointToPoint(p,closest);
        const d=closest.distanceTo(p);
        if(d>=gap)continue;
        if(d<.002)return null;
        gap=d;
        best.subVectors(closest,p);
        face.getNormal(toward);
        if(toward.dot(best)>0)best.setScalar(0);
      }
    }
  }
  if(gap>=.018||best.lengthSq()===0)return null;
  return best.setLength(Math.min(.0105,gap-.0017));
}
