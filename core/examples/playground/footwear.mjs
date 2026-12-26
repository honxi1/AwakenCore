// SPDX-License-Identifier: AGPL-3.0-only
import * as T from 'three';

const pos=node=>node.getWorldPosition(new T.Vector3());
const ease=t=>T.MathUtils.smootherstep(t,0,1);
const sides=['left','right'];
export const footwearMesh=mesh=>mesh.isSkinnedMesh&&[mesh.material].flat().some(m=>/shoes_/i.test(m.name));

// The Vita asset has a single skinned shoes primitive. Split its triangle
// indices once, in the reference pose, without modifying the shared skin.
export function fitShoes(group,legs){
  const loose=new T.Group(),parts=[],boots={};
  for(const {side} of legs)boots[side]={off:false,t:0,park:null};
  const point=new T.Vector3();
  const pivots=legs.map(l=>pos(l.foot));
  group.traverse(mesh=>{
    if(!footwearMesh(mesh)||!mesh.geometry.index)return;
    const geometry=mesh.geometry;
    const ref=[],indices=[[],[]],original=geometry.index;
    for(let i=0;i<geometry.attributes.position.count;i++)
      ref.push(mesh.getVertexPosition(i,new T.Vector3()).applyMatrix4(mesh.matrixWorld));
    for(let i=0;i<original.count;i+=3){
      const a=original.getX(i),p=ref[a];
      const side=p.distanceToSquared(pivots[0])<p.distanceToSquared(pivots[1])?0:1;
      indices[side].push(a,original.getX(i+1),original.getX(i+2));
    }
    if(indices.some(list=>!list.length))return;
    const mat=[mesh.material].flat()[0];
    mesh.geometry=geometry.clone();
    // Avoid GPU buffer churn on repeated toggles. Outlines may have their own group.
    const variants=indices.map(list=>new T.Uint16BufferAttribute(list,1));
    parts.push({mesh,variants,full:mesh.geometry.index});
    for(const [i,side] of sides.entries()){
      const ids=Array.from(new Set(indices[i]));
      const map=new Map(ids.map((n,k)=>[n,k]));
      const geo=new T.BufferGeometry();
      geo.setIndex(indices[i].map(n=>map.get(n)));
      const xyz=new T.Float32BufferAttribute(new Float32Array(3*ids.length),3);
      geo.setAttribute('position',xyz);
      const uv=geometry.attributes.uv;
      geo.setAttribute('uv',new T.Float32BufferAttribute(ids.flatMap(n=>[uv.getX(n),uv.getY(n)]),2));
      const proxy=new T.Mesh(geo,new T.MeshBasicMaterial({color:mat.color,map:mat.map,side:T.DoubleSide}));
      proxy.frustumCulled=false;proxy.visible=false;
      loose.add(proxy);
      const base=Math.min(...ids.map(n=>ref[n].y));
      const local=ids.map(n=>ref[n].clone().sub(pivots[i]).setY(ref[n].y-base+.001));
      (boots[side].pieces??=[]).push({mesh,proxy,xyz,ids,local});
    }
  });
  for(const leg of legs){
    const full=leg.surface,foot=full.filter(p=>!p.outsole);
    const depth=surface=>Math.max(...surface.map(v=>-v.point.y));
    const height=depth(full)-depth(foot);
    leg.drop=0;
    Object.assign(boots[leg.side],{full,foot,height:Number.isFinite(height)?T.MathUtils.clamp(height,0,.09):0});
  }
  function showWorn(){
    const hidden=sides.map(k=>boots[k].off||boots[k].t>0);
    for(const {mesh,variants,full} of parts){
      mesh.visible=!hidden.every(Boolean);
      const index=hidden[0]?variants[1]:hidden[1]?variants[0]:full;
      mesh.geometry.setIndex(index);
      for(const g of mesh.geometry.groups)g.count=index.count;
    }
  }
  function toggle(which='shoes'){
    if(!parts.length)return;
    const off=which==='shoes'?sides.every(k=>!boots[k].off):!boots[which].off;
    for(const [i,leg] of legs.entries()){
      if(which!=='shoes'&&which!==leg.side)continue;
      const b=boots[leg.side];
      if(off&&!b.park){
        b.park=pos(leg.foot).setY(0);
        b.park.x+=i===0 ? .29 : -.29;
        b.park.z+=.11;
      }
      b.off=off;
    }
    showWorn();
  }
  return {
    available:parts.length>0,loose,toggle,
    off:side=>boots[side].off,
    parked:side=>boots[side].off&&boots[side].park?.toArray(),
    // Build the limb targets from measured support depth. Do not apply an
    // extra drop to a suspended ankle or feed corrections back to the solver.
    step(dt){
      for(const leg of legs){
        const b=boots[leg.side],last=b.t;
        b.t=T.MathUtils.clamp(last+(b.off?1:-1)*dt/.43,0,1);
        leg.drop=b.height*ease((b.t-.18)/.72);
        leg.surface=b.t>.25?b.foot:b.full;
        if(last!==b.t)b.dirty=true;
        if(last>0&&!b.t){b.park=null;showWorn();}
      }
    },
    draw(){
      for(const b of Object.values(boots)){
        if(!b.dirty)continue;
        b.dirty=false;
        const t=ease(b.t);
        for(const {mesh,proxy,ids,xyz,local} of b.pieces){
          proxy.visible=t>0;
          if(!t)continue;
          for(let j=0;j<ids.length;j++){
            const end=point.copy(local[j]).add(b.park);
            if(t<1){
              const p=mesh.getVertexPosition(ids[j],new T.Vector3()).applyMatrix4(mesh.matrixWorld);
              end.lerp(p,1-t);end.z+=Math.sin(t*Math.PI)*.14;
              end.y=Math.max(.002,end.y+Math.sin(t*Math.PI)*.046);
            }
            xyz.setXYZ(j,end.x,end.y,end.z);
          }
          xyz.needsUpdate=true;
        }
      }
    }
  };
}
