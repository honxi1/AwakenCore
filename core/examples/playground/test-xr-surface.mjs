// SPDX-License-Identifier: AGPL-3.0-only
// node --test core/examples/playground/test-xr-surface.mjs (Node 22.15+)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire,registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';

// Use the solver's existing Three dependency in place of the page's import map.
const require=createRequire(new URL('../../pose-solver/package.json',import.meta.url));
const {Vector3:V,Quaternion,Group,Bone,BufferAttribute,Triangle}=require('three');
const three=pathToFileURL(require.resolve('three')).href;
const hook=registerHooks({resolve(id,context,next){
  return id==='three'?{url:three,shortCircuit:true}:next(id,context);
}});
const {SurfaceStream}=await import('./xr-surface.mjs');
const {skinPatches,surfaceTrim}=await import('./body-surface.mjs');
const {bodyShells,penetration}=await import('./hand-fit.mjs');
const {createScene}=await import('../../pose-solver/src/scene/index.mjs');
hook.deregister();

const hand='left',key={handedness:hand},input={freeHand:s=>!s.pressed};
const shell=(key='leftWrist',x=0,z=0,r=.028)=>({key,a:new V(x,.95,z),d:new V(0,.1,0),inv:100,r});
const probe=(point,segment=0)=>({segment,source:segment<4?'palm':'index',radius:.012,origin:point,axis:[0,.02,0]});
const sample=(z,extra={})=>({key,hand,ready:true,point:[0,1,z],back:[0,0,1],surface:[probe([0,1,z])],...extra});
const streamOf=(shells=[shell()])=>{
  const stream=new SurfaceStream();
  return (now,s,...more)=>stream.sample(now,[s,...more],shells,input);
};

test('a load uses the uncorrected palm, never a stale, pressed or untracked sample',()=>{
  const stream=new SurfaceStream();
  const s=sample(.032,{palm:{a:[0,1,.032],b:[.02,1,.032]}});
  const packet=stream.sample(0,[s],[shell()],input);
  assert.deepEqual(stream.palms([s],packet),{left:{point:[.01,1,.032],back:[0,0,1]}});
  assert.equal(stream.palms([{...s,back:null}],packet),undefined);
  assert.equal(stream.palms([{...s,contacts:[]}],packet),undefined);
  s.pressed=true;
  assert.equal(stream.commit([s],input,packet),undefined);
  assert.equal(stream.palms([s],packet),undefined);
});

test('a finger passing diagonally outside a convex corner does not touch either face',()=>{
  const h={...shell('leftForearm',0,0,.07),a:new V(0,1,0),d:new V(),inv:0,id:'sleeve',
    planes:[[1,0,0],[0,0,1],[-1,0,0],[0,0,-1]].map(p=>({n:new V(...p),extent:.02}))};
  const check=dist=>{
    const origin=[dist,1,0],axis=[-dist,0,dist];
    return streamOf([h])(0,sample(0,{surface:[{...probe(origin),axis}]}));
  };
  assert.equal(check(.073),undefined);
  const c=check(.05).left[0];
  assert.equal(c.site,'leftForearm');
  assert.ok(c.point[0]<.032&&c.point[2]<.032);
  assert.ok(c.depth>0&&c.depth<.01);
});

test('the same physical point can be touched by the palm, dorsum, side or tip',()=>{
  for(const [back,face] of [[[0,0,1],'palm'],[[0,0,-1],'back'],[[1,0,0],'edge']]){
    const s=sample(.032,{back});
    const packet=streamOf()(0,s);
    assert.equal(packet.left[0].face,face);
    assert.ok(Math.abs(packet.left[0].point[2]-.028)<1e-7);
    assert.deepEqual(packet.left[0].normal,[0,0,1]);
    assert.equal(packet.left[0].impact,undefined);
  }
  const s=sample(.032,{surface:[{...probe([0,1,.032],6),axis:[0,0,.02]}]});
  assert.equal(streamOf()(0,s).left[0].face,'tip');
});

test('all nineteen links per hand survive the true scene boundary without a primary pointer',()=>{
  const stream=streamOf(),solve=createScene();
  solve({v:1,op:'init',trial:true});
  const a=sample(.036,{surface:Array.from({length:19},(_,i)=>probe([0,1,.036],i))});
  const b=sample(-.033,{key:{handedness:'right'},hand:'right',
    surface:Array.from({length:19},(_,i)=>probe([0,1,-.033],i))});
  const surfaces=stream(0,b,a);
  const out=solve({v:1,op:'step',dt:1/72,surfaces});
  assert.equal(out.surfaces.left.count,19);assert.equal(out.surfaces.right.count,19);
  assert.equal(out.frame.grip,null);
  assert.ok(out.surfaces.left.force[2]<0&&out.surfaces.right.force[2]>0);
  const next=stream(15,{...a,pressed:true},b);
  assert.ok(!next.left&&next.right);
  assert.equal(stream(30,sample(.21)),undefined);
});

test('a fast passage between frames strikes once from the entry side at 30, 60, 72, 90 and 120 Hz',()=>{
  for(const hz of [30,60,72,90,120])for(const sign of [-1,1]){
    const tick=streamOf();
    const strikes=[];
    for(let j=0;j<Math.ceil(.09*hz);j++){
      const z=sign*(.058-j*3.7/hz);
      const packet=tick(j*1000/hz,sample(z));
      for(const c of packet?.left??[])if(c.impact)strikes.push(c);
    }
    assert.equal(strikes.length,1,String(hz));
    assert.ok(Math.abs(strikes[0].normal[2]-sign)<1e-9);
    assert.ok(Math.abs(strikes[0].impact-3.7)<1e-6);
    if(hz===30)assert.equal(strikes[0].swept,true);
  }
});

test('loss, source replacement, teleport, rotation and slow or tangential contact do not strike',()=>{
  for(const [dt,start,end] of [
    [14,sample(.25),sample(.033)],
    [130,sample(.18),sample(.03)],
    [16,sample(.065),sample(.033,{key:{handedness:hand}})],
    [16,sample(.041),sample(.032)],
    [16,sample(.065),sample(.033,{point:[0,1,.065]})],
    [16,sample(.048),sample(.039,{point:[.028,1,.039]})]
  ]){
    const tick=streamOf();tick(0,start);
    assert.equal(tick(dt,end).left[0].impact,undefined);
  }
  const tick=streamOf();
  tick(0,sample(.07));tick(16,sample(.045,{ready:false}));
  assert.equal(tick(32,sample(.03)).left[0].impact,undefined);
});

test('a co-moving bone does not generate friction and a steady hand cannot create a second strike',()=>{
  const shells=[shell()],tick=streamOf(shells);
  tick(0,sample(.061));
  const a=tick(16,sample(.031));
  assert.ok(a.left[0].impact);
  shells[0]=shell('leftWrist',.012);
  const b=tick(32,sample(.031,{point:[.012,1,.031],surface:[probe([.012,1,.031])]}));
  assert.ok(Math.hypot(...b.left[0].velocity)<1e-6);
  assert.equal(b.left[0].impact,undefined);
  for(let i=3;i<25;i++)assert.equal(tick(i*16,sample(.02)).left[0].impact,undefined);
});

test('a palm carried by a rotating sleeve does not slip against the same material point',()=>{
  const shells=[],tick=streamOf(shells);
  for(let j=0;j<7;j++){
    const rotation=new Quaternion().setFromAxisAngle(new V(0,1,0),j*.18);
    const n=new V(0,0,1).applyQuaternion(rotation);
    const point=new V(0,1,0).addScaledVector(n,.055).toArray();
    shells[0]={...shell('leftUpperArm',0,0,.15),id:'skin',a:new V(0,1,0),rotation,
      planes:[{n,extent:.05}],inv:0,d:new V()};
    const c=tick(14*j,sample(0,{point,back:n.toArray(),surface:[probe(point)]})).left[0];
    if(j)assert.ok(Math.hypot(...c.velocity)<1e-6);
  }
});

test('grips may use a measured surface and do not receive an additional pressure or stale speed',()=>{
  const s=sample(.03,{pressed:true}),stream=new SurfaceStream(),shells=[shell()];
  const gate={...input,canAcquire:()=>true,blocked:new Set()};
  const candidate=stream.sample(0,[s],shells,gate,true);
  assert.equal(s.contacts.length,1);
  assert.equal(stream.commit([s],gate,candidate),undefined);
  assert.equal(s.contacts,undefined);
  const fresh=stream.sample(16,[sample(.014)],shells,gate,true);
  assert.equal(fresh.left[0].velocity,undefined);
  stream.clear();
  assert.equal(stream.sample(32,[sample(.011)],shells,gate).left[0].impact,undefined);
});

test('indexed skin is sampled once, follows its bone and excludes unreferenced vertices',()=>{
  const group=new Group(),bone=new Bone();
  bone.name='J_Bip_L_LowerArm';group.add(bone);
  let calls=0;
  const skinWeight=new BufferAttribute(new Float32Array(36),4);
  const skinIndex=new BufferAttribute(new Uint16Array(36),4);
  for(let i=0;i<9;i++)skinWeight.setX(i,1);
  const mesh=Object.assign(new Group(),{isSkinnedMesh:true,material:{name:'Body_00_SKIN'},skeleton:{bones:[bone]},
    geometry:{attributes:{skinWeight,skinIndex},index:new BufferAttribute(new Uint16Array([0,1,2,3,4,5,6,7,1]),1)},
    getVertexPosition(i,p){calls++;assert.ok(i<8);return p.set(i&1?.03:-.03,i&2?.06:-.06,i&4?.03:-.03);}});
  group.add(mesh);group.updateMatrixWorld();
  const avatar={group,vita:true};
  const a=skinPatches(avatar);
  assert.equal(a.length,1);assert.equal(a[0].key,'leftForearm');
  assert.equal(calls,8);
  const at=(x,y)=>[{a:new V(x,y,0),b:new V(x,y,0),r:.004}];
  assert.ok(penetration(at(0,.052),a)>0);
  bone.rotation.z=Math.PI/2;bone.position.x=.5;group.updateMatrixWorld();
  const b=skinPatches(avatar);
  assert.equal(calls,8);assert.ok(penetration(at(.552,0),b)>0);
  assert.equal(penetration(at(.5,.052),b),0);
  assert.equal(penetration(at(0,0),b),0);
});

test('the final garment fit uses the current display transform and cannot attract a distant hand',()=>{
  const mesh=(...points)=>{
    const position=new BufferAttribute(new Float32Array(points.flat()),3);
    return Object.assign(new Group(),{isSkinnedMesh:true,geometry:{attributes:{position}},
      getVertexPosition(i,p){return p.fromBufferAttribute(position,i);}});
  };
  const cloth=mesh([-.038,-.042,0],[.038,-.042,0],[0,.042,0]);
  const [a,b,c]=[0,1,2].map(i=>({i,p:new V(),mesh:cloth}));
  const patches=[{triangles:[{a,b,c,face:new Triangle(a.p,b.p,c.p)}]}];
  const palm=mesh([0,0,0]),root=new Group();root.add(palm);
  root.position.z=.009;
  const trim=surfaceTrim(palm,patches,new V());
  assert.ok(trim.z<-.006&&trim.z>-.009);
  assert.equal(root.position.z,.009);
  for(const z of [.04,-.008,.001]){
    root.position.z=z;
    assert.equal(surfaceTrim(palm,patches,new V()),null);
  }
});

test('a hand with no finger bones falls back to a single shell, measured digits stay distinct',()=>{
  const points={leftHand:[0,1,0],leftIndexProximal:[-.03,1,.065],leftLittleProximal:[.03,1,.065],
    leftMiddleProximal:[0,1,.07],leftIndexIntermediate:[-.03,1,.107],leftIndexDistal:[-.03,1,.127]};
  const view={point:name=>points[name]};
  const shells=bodyShells(view);
  assert.equal(shells.filter(h=>h.key==='leftHand').length,5);
  const point=new V(-.03,1,.139);
  assert.ok(penetration([{a:point,b:point,r:.003}],shells)>.005);
  delete points.leftIndexProximal;
  assert.equal(bodyShells(view).filter(h=>h.key==='leftHand').length,1);
});
