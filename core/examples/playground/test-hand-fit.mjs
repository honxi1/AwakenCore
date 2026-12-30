// SPDX-License-Identifier: AGPL-3.0-only
// node --test core/examples/playground/test-hand-fit.mjs (Node 22.15+)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire,registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';

// Use the solver's existing Three dependency in place of the page's import map.
const require=createRequire(new URL('../../pose-solver/package.json',import.meta.url));
const {Vector3:V,Group,Bone,Quaternion,Euler}=require('three');
const three=pathToFileURL(require.resolve('three')).href;
const hook=registerHooks({resolve(id,context,next){
  return id==='three'?{url:three,shortCircuit:true}:next(id,context);
}});
const {HandFit,bodyShells,handLinks,penetration,scalp}=await import('./hand-fit.mjs');
const {PalmRest}=await import('./xr-hands.mjs');
hook.deregister();

const zero=new V(),eye=new V(0,1,1.2);
const cap=(a,r,b=a)=>{
  const d=b.clone().sub(a);
  return {a,d,r,inv:d.lengthSq()?1/d.lengthSq():0};
};
const close=(a,b,tol=1e-6)=>assert.ok(Math.abs(a-b)<tol,JSON.stringify({a,b,tol}));
function probe(){
  const fit=new HandFit(),key={};
  return {fit,key,tick(time,p,shells,k=key,r=.01){
    const raw={ready:true,point:p.toArray(),key:k};
    const shape={links:[{a:p,b:p,r}],digits:[]};
    const offset=fit.solve(raw,shape,shells,time,eye);
    assert.deepEqual(raw.point,p.toArray());
    assert.ok(offset.toArray().every(Number.isFinite));
    return {shown:p.clone().add(offset),depth:penetration(shape.links,shells,offset)};
  }};
}

test('a stable controller stroke aligns either palm to the turned garment, never the input',()=>{
  for(const hz of [36,72,90,120])for(const side of ['left','right']){
    const rest=new PalmRest();
    const rot=new Quaternion().setFromEuler(new Euler(.17,1.1,-.31));
    const axis=new V(1,0,0).applyQuaternion(rot),front=new V(0,0,1).applyQuaternion(rot);
    const center=new V(.2,1.2,-.3),point=center.clone().addScaledVector(front,.10);
    const h=cap(center.clone().addScaledVector(axis,-.05),.1,center.clone().addScaledVector(axis,.05));
    h.key='chest';
    const s={controller:true,ready:true,orientation:rot,point:point.clone().addScaledVector(front,.09).toArray()};
    const contact={time:0,data:{since:0,zone:'chest',depth:.004,point:point.toArray(),normal:front.toArray()},
      target:{facing:front.toArray()}};
    const original=JSON.stringify(s);
    let shown,last=0;
    for(let i=0;i<hz;i++){
      contact.time=i*1000/hz;
      shown=rest.pose({...s,contact},{},[h],side,1000/hz);
      const amount=shown?.amount??0;
      assert.ok(amount>=last&&amount-last<.38);last=amount;
      if(i===0)assert.equal(amount,0);
    }
    const facing=new V(0,1,0).applyQuaternion(shown.orientation);
    const along=new V(0,0,-1).applyQuaternion(shown.orientation);
    assert.ok(facing.dot(front)>.999&&along.dot(axis)*(side==='left'?1:-1)>.20);
    close(shown.anchor.dot(front),-.063,.0001);
    close(shown.anchor.dot(axis),0,.0001);
    assert.equal(JSON.stringify(s),original);
    for(let i=0;i<hz/2;i++){
      const pose=rest.pose(s,{},[h],side,1000/hz);
      assert.ok((pose?.amount??0)<=last);
      last=pose?.amount??0;
    }
    assert.equal(last,0);
  }
});

test('rolling through a half-turn follows one arc during both alignment and release',()=>{
  const h=Object.assign(cap(zero,.1,new V(.08,0,0)),{key:'chest'});
  const z=new V(0,0,1);
  for(const side of ['left','right'])for(const hz of [36,45,60,72,90,120]){
    const rest=new PalmRest(),sign=side==='left'?1:-1;
    const c={data:{since:0,zone:'chest',depth:.01,point:[0,0,.1],normal:[0,0,1]},
      target:{facing:[0,0,1]}};
    const s={controller:true,ready:true,point:[0,0,.16]};
    // Cross the opposite of the garment pose about halfway through each
    // blend. Alternate quaternion signs to mimic equivalent tracking data.
    const opposite=Math.PI-sign*Math.atan(.37);
    let previous;
    for(let i=0;i<hz*1.2;i++){
      const t=i/hz;
      const roll=opposite+sign*2.5*Math.min(t-.09,.88-t,.12);
      const q=new Quaternion().setFromAxisAngle(z,roll);
      if(i%2)q.set(-q.x,-q.y,-q.z,-q.w);
      const contact=t<.8?{...c,time:t*1000}:null;
      const shown=rest.pose({...s,orientation:q,contact},{},[h],side,1000/hz)?.orientation??q;
      if(previous)assert.ok(previous.angleTo(shown)<34/hz,'rotation jumped on '+side+' at '+hz+' Hz, '+t);
      if(t>.6&&t<.8)assert.ok(new V(0,1,0).applyQuaternion(shown).dot(z)>.999);
      previous=shown;
    }
    assert.equal(rest.weight,0);
  }
});

test('sub-millimetre contact tremor stays quiet and withdrawal releases without a first-frame snap',()=>{
  const h=Object.assign(cap(zero,.1,new V(.08,0,0)),{key:'chest'});
  for(const hz of [36,45,60,72,90,120])for(const gap of [.0005,.003]){
    const rest=new PalmRest(),dt=1000/hz;
    let time=0;
    function tick(distance){
      time+=dt;
      const contact={time,continuing:true,anchor:[0,0,.109+distance],target:{facing:[0,0,1]},
        data:{since:0,zone:'chest',source:'index',depth:Math.max(0,-distance),point:[0,0,.1],normal:[0,0,1]}};
      const s={controller:true,ready:true,orientation:new Quaternion(),point:[0,0,.2+distance],contact};
      rest.pose(s,{},[h],'right',dt);
      return rest.weight;
    }
    for(let i=0;i<hz;i++)tick(-.0005);
    for(let i=0;i<hz;i++){
      assert.ok(tick(-.0005*Math.cos(8*Math.PI*i/hz))>.999,'lost contact at '+hz+' Hz');
    }
    const start=tick(-.0005),first=tick(gap);
    if(gap>.002)assert.ok(first<start&&start-first<(dt/85)**2);
    else close(first,start);
    for(let i=0;i<hz*.45;i++)tick(gap);
    assert.equal(rest.weight,0);
  }
});

test('a held button or hovering finger cannot preload the next open-palm alignment',()=>{
  const h=Object.assign(cap(zero,.1,new V(.08,0,0)),{key:'chest'});
  for(const mode of ['squeeze','trigger','hover']){
    const rest=new PalmRest();
    const s={controller:true,ready:true,orientation:new Quaternion(),point:[0,0,.19]};
    const tick=(time,open)=>{
      const contact={time,continuing:true,target:{facing:[0,0,1]},data:{since:0,zone:'chest',
        depth:open||mode!=='hover'?.004:0,point:[0,0,.1],normal:[0,0,1]}};
      const pressed=!open&&mode!=='hover';
      return rest.pose({...s,contact,pressed,gripping:pressed&&mode==='squeeze'},{},[h],'left',14);
    };
    for(let i=0;i<60;i++)assert.equal(tick(i*14,false),undefined);
    assert.equal(tick(840,true),undefined);
    for(let i=1;i<32;i++)tick(840+i*14,true);
    assert.ok(rest.weight>.99);
  }
});

test('an isolated tap, other site, physical finger tracking or grip cannot latch a palm rest',()=>{
  const h=Object.assign(cap(zero,.1,new V(.08,0,0)),{key:'chest'});
  const c={time:200,data:{since:0,zone:'chest',depth:.002,point:[0,0,.1],normal:[0,0,1]},target:{facing:[0,0,1]}};
  const s={controller:true,ready:true,orientation:new Quaternion(),point:[0,0,.14],contact:c};
  const rest=new PalmRest(),pose=(patch={},held=false)=>rest.pose({...s,...patch},{},[h],'right',16,held);
  for(const patch of [{controller:false},{skeleton:{}},{trigger:.6},{gripping:true},{pressed:true},
    {contact:{...c,swept:true}},{contact:{...c,time:12}},{contact:{...c,data:{...c.data,depth:0}}},
    ...['collar','belly','cheek','waist','forearm'].map(zone=>({contact:{...c,data:{...c.data,zone}}}))]){
    assert.equal(pose(patch),undefined);
  }
  for(let i=0;i<30;i++)pose();
  assert.ok(rest.weight>.99);
  assert.equal(pose({},'leftHand'),undefined);
  assert.equal(rest.weight,0);
  pose();assert.equal(pose({ready:false}),undefined);
  pose();assert.equal(pose({point:[1,0,0],contact:null}),undefined);
});

test('a hand may press into a head and slide around it without dragging tangent or accumulating drift',()=>{
  for(const hz of [60,72,90]){
    const {tick}=probe(),shell=[cap(zero,.145)];
    let drift=0;
    for(let i=0;i<hz*3;i++){
      const angle=Math.min(1.2,i/hz);
      const p=new V(Math.sin(angle),0,Math.cos(angle));
      const {shown,depth}=tick(i*1000/hz,p.clone().multiplyScalar(.105),shell);
      close(depth,0,.0001);
      close(shown.length(),.155,.0005);
      drift=Math.max(drift,shown.distanceTo(p.multiplyScalar(.155)));
    }
    assert.ok(drift<.004,'sideways drift in metres '+drift);
  }
});

test('fast motion into a thin arm stays on the entry side, including a palm crossing a segment',()=>{
  const {tick}=probe(),arm=cap(new V(-.18,0,0),.036,new V(.18,0,0));
  const shells=[arm];
  tick(0,new V(0,0,.10),shells);
  for(let i=1;i<=22;i++){
    const {shown,depth}=tick(i*14,new V(0,0,-.08),shells);
    assert.ok(shown.z>=.0459,'went through to '+shown.z);
    close(depth,0,.0001);
  }
  const palm=[{a:new V(0,-.07,.02),b:new V(0,.07,.02),r:.022}];
  close(penetration(palm,shells),.038);
  const fit=new HandFit(),s={point:[0,0,.02],key:{},ready:true};
  const o=fit.solve(s,{links:palm,digits:[]},shells,14,eye);
  assert.ok(o.z>0);close(penetration(palm,shells,o),0);
});

test('a controller rolling against a moving seam stays bounded and retracts to the clear input',()=>{
  const pivot=new V(0,0,.088),key={};
  for(const sign of [-1,1]){
    const fit=new HandFit();
    let rolled=0;
    for(let i=0;i<260;i++){
      const point=pivot.clone();
      const t=Math.min(i,180);
      point.z+=Math.min(Math.max(i-180,0),24)*.014;
      const axis=new V(Math.cos(t*.14),Math.sin(t*.14),0);
      const links=[-.027,-.009,.009,.027].map(x=>{
        const a=point.clone().addScaledVector(axis,x),b=a.clone().add(new V(.055*sign,.088,-.045));
        return {a,b,r:.015};
      });
      const shapes=[cap(new V(0,0,-.058),.15),cap(new V(.118*sign,.06,.029+.01*Math.sin(t*.12)),.043)];
      const shape={links,digits:[],model:new Group(),back:new V(0,0,-1)};
      const s={key,controller:true,ready:true,point:point.toArray()};
      const offset=fit.solve(s,shape,shapes,i*1000/72,eye);
      close(fit.correction.length(),1,1e-6);
      const angle=fit.correction.angleTo(new Quaternion());
      assert.ok(angle<=.55001);rolled=Math.max(angle,rolled);
      assert.ok(penetration(links,shapes,offset)<.001);
      assert.deepEqual(s.point,point.toArray());
    }
    assert.ok(rolled>.015);
    close(fit.offset.length(),0,.0001);
    close(fit.correction.angleTo(new Quaternion()),0,.0001);
  }
});

test('a lateral forearm cannot trap a free hand when the tracking point is clear',()=>{
  const {tick}=probe(),arm=cap(new V(0,-.4,0),.04,new V(0,.4,0));
  arm.key='rightForearm';
  const p=new V(-.09,0,0);
  tick(0,new V(.095,0,0),[arm]);
  let last;
  for(let i=1;i<40;i++){
    const {shown,depth}=tick(i*14,p,[arm]);
    close(depth,0,.0001);
    if(last)assert.ok(shown.distanceTo(last)<.035);
    last=shown;
  }
  close(last.distanceTo(p),0,.0001);
});

test('a wrist reacquired between spread fingers clears even when the eye is along the arm',()=>{
  const wrist=cap(new V(0,-.16,0),.028,new V(0,.16,0));
  wrist.key='rightWrist';
  for(const viewer of [eye,new V(0,1,0)])for(const gap of [.024,.029,.032,.036]){
    const links=[-gap,gap].map(x=>{const a=new V(x,0,0);return {a,b:a,r:.01};});
    const raw={key:{},point:[0,0,0],ready:true},f=new HandFit();
    for(let i=0;i<12;i++){
      const offset=f.solve(raw,{links,digits:[]},[wrist],14*i,viewer);
      close(penetration(links,[wrist],offset),0,.0001);
      assert.ok(offset.z>0&&offset.length()<.06);
    }
  }
});

test('a finger clearing a closing forearm and torso gap stays in the contact plane',()=>{
  const arm=cap(new V(-.046,0,0),.036),torso=cap(new V(.106,0,0),.100);
  for(const x of [0,-.001,-.002]){
    const {tick}=probe();
    const p=new V(x,0,.005);
    const {shown,depth}=tick(0,p,[arm,torso]);
    close(depth,0,.0001);
    // The two sphere normals both lie in XZ. Escaping towards the viewer
    // would lift the entire hand even though there is space straight ahead.
    close(shown.y,0);
    assert.ok(shown.distanceTo(p)<.012);
  }
});

test('resting in the seam between two rounded surfaces does not alternate between normals',()=>{
  for(const hz of [60,72,90]){
    const {tick}=probe(),p=new V(.006,0,.020);
    const shells=[cap(new V(-.021,0,0),.044),cap(new V(.021,0,0),.044)];
    let last;
    for(let i=0;i<hz*2;i++){
      const {shown,depth}=tick(i*1000/hz,p,shells,undefined,.014);
      close(depth,0,.0001);
      if(i>hz/2)assert.ok(last.distanceTo(shown)<.0005,'visible chatter while resting');
      last=shown;
    }
    // Clearing the obstruction releases the hand even at zero input speed.
    for(let i=0;i<hz/3;i++)last=tick((hz*2+i)*1000/hz,p,[]).shown;
    close(last.distanceTo(p),0,.0001);
  }
});

test('a contact at the centre, a tracking gap and device replacement cannot leak offsets to the next hand',()=>{
  const {tick,fit}=probe(),sphere=[cap(zero,.145)];
  const {shown}=tick(0,zero,sphere);
  close(shown.length(),.155,.0005);
  const p=new V(0,0,.24);
  close(tick(350,p,sphere).shown.distanceTo(p),0);
  tick(366,new V(0,0,.10),sphere);
  close(tick(382,p,sphere,{}).shown.distanceTo(p),0);
  tick(400,new V(0,0,.11),sphere);
  fit.solve({ready:false},null,null,416,eye);
  close(fit.offset.length(),0);
  assert.ok(fit.bends.every(v=>v===0));
});

test('two independent hands can contact the same moving surface and release at different times',()=>{
  const left=probe(),right=probe();
  for(let i=0;i<48;i++){
    const y=Math.sin(i*.12)*.02,shells=[cap(new V(0,y,0),.145)];
    const a=left.tick(i*16,new V(i<14?-.126:-.26,y,0),shells);
    const b=right.tick(i*16,new V(.127,y,0),shells);
    assert.ok(a.shown.x<=-.1549&&b.shown.x>=.1549);
    if(i>30)close(a.shown.x,-.26,.0001);
    close(a.depth+b.depth,0,.0001);
  }
});

test('a tilted crown follows the visible head, without adding grab or soft touch targets',()=>{
  const node=new Group();node.rotateZ(-Math.PI/2);node.updateMatrixWorld();
  const view={point:name=>({head:[0,1.6,.1],neck:[0,1.53,.1],leftHand:[-.2,1,0]})[name]??null};
  const avatar={vita:true,raw:()=>node},s=scalp(view,avatar);
  close(s.center[0],.106);close(s.center[1],1.6);
  const shells=bodyShells(view,avatar);
  const hand=shells.find(t=>t.key==='leftHand');
  assert.ok(hand.r<.04);
  assert.ok(shells.every(t=>!t.part&&!t.zone&&!t.action));
});

function hand(){
  const model=new Group();
  const add=(x,z,name)=>{
    const b=new Bone();b.name=name;
    b.position.set(x,0,z);model.add(b);return b;
  };
  const paths=Array.from({length:5},(_,i)=>[.09,.055,.03,.012].map((z,j)=>
    add(i===4?-.068:(i-1.5)*.021,z,i+'-'+j)));
  const palm=[add(0,.16,'wrist'),paths[0][0],paths[3][0]];
  return {model,paths,palm};
}

test('skin sampling is cached, follows turning and ignores a detached accessory',()=>{
  const head=new Group(),group=new Group();
  group.add(head);head.position.set(0,1.55,0);
  let calls=0;
  const face=Object.assign(new Group(),{
    isSkinnedMesh:true,material:{name:'Face_00_SKIN'},geometry:{attributes:{position:{count:96}}},
    getVertexPosition(i,v){
      calls++;
      return v.set(i&1 ? .03 : -.03,i&2 ? .045 : .012,i&4 ? .105 : .075);
    }
  });
  head.add(face);
  head.add(Object.assign(new Group(),{isSkinnedMesh:true,material:{name:'Ribbon'},
    getVertexPosition(){assert.fail('decorative mesh included in contact');}}));
  group.updateMatrixWorld();
  const avatar={vita:true,raw:()=>head,group};
  const view={point:key=>key==='head'?head.position.toArray():null};
  const touch=origin=>scalp(view,avatar).contact({origin,axis:[0,0,0],radius:.01},0);
  const hit=touch([0,1.58,.109]);
  assert.ok(hit.depth>0&&hit.normal[2]>.9);
  assert.ok(bodyShells(view,avatar).find(s=>s.key==='head').planes.length);
  assert.equal(calls,96);
  head.rotation.y=Math.PI/2;group.updateMatrixWorld();
  assert.equal(touch([0,1.58,.109]),null);
  assert.ok(touch([.109,1.58,0]).normal[0]>.9);
  assert.equal(calls,96);
});

test('only the contacting digit yields, preserving segment lengths and the input pose',()=>{
  const fit=new HandFit(),rig=hand();
  const finger=rig.paths[0],rest=finger.map(n=>n.position.clone());
  const surfaces=[cap(new V(-.0315,.008,0),.016)];
  const raw=Object.freeze({key:{},point:Object.freeze([0,0,.12]),ready:true});
  const shape=handLinks(rig,'right',raw,0,0);
  assert.ok(penetration(shape.links,surfaces)>.01);
  const correction=fit.solve(raw,shape,surfaces,0,eye);
  assert.ok(fit.bends[0]>0);
  assert.deepEqual([...fit.bends.slice(1)],[0,0,0,0]);
  close(penetration(shape.links,surfaces,correction),0,.0001);
  assert.ok(finger[3].position.y<0);
  for(let j=1;j<4;j++){
    close(finger[j].position.distanceTo(finger[j-1].position),rest[j].distanceTo(rest[j-1]));
  }
  assert.deepEqual(raw.point,[0,0,.12]);
});

test('a clenched hand and incomplete or estimated fingers receive no extra curl',()=>{
  for(const mode of ['clenched','partial','estimated']){
    const fit=new HandFit(),rig=hand(),sample={ready:true,point:[0,0,.12],key:{}};
    const pressure=Number(mode==='clenched');
    if(!pressure){
      sample.skeleton=Object.fromEntries(rig.paths.flat().map(b=>[b.name,{}]));
      if(mode==='partial')delete sample.skeleton['0-1'];
      else sample.skeleton['0-1'].estimated=true;
    }
    const shape=handLinks(rig,'right',sample,pressure,pressure);
    const shells=[cap(new V(-.0315,.008,0),.016)];
    const offset=fit.solve(sample,shape,shells,0,eye);
    assert.ok(fit.bends.every(a=>a===0));assert.ok(offset.length()>.01);
    close(penetration(shape.links,shells,offset),0,.0001);
  }
});

test('a loaded controller palm follows a curved surface by phalanx, leaving the raw source and lengths intact',()=>{
  const fit=new HandFit(),source=Object.freeze({key:{},controller:true,ready:true,point:Object.freeze([0,0,.12])});
  const shells=[cap(new V(-.043,-.041,.088),.029,new V(.043,-.041,.088))];
  let touched=0;
  for(let i=0;i<15;i++){
    const rig=hand(),shape=handLinks(rig,'right',source,0,0);
    const lengths=shape.links.map(l=>l.a.distanceTo(l.b));
    const offset=fit.solve(source,shape,shells,i*14,eye);
    assert.ok(penetration(shape.links,shells,offset)<.0001);
    for(const [j,l] of shape.links.entries())close(l.a.distanceTo(l.b),lengths[j]);
    touched=Math.max(touched,fit.wraps.filter(a=>a.some(x=>x>.01)).length);
  }
  assert.ok(touched>=2);
  assert.deepEqual(source.point,[0,0,.12]);
  fit.reset();
  assert.ok(fit.wraps.every(a=>a.every(x=>x===0)));
});


test('a face contact follows the turned and tilted skull, including side, chin and forehead boundaries',()=>{
  const head=new Group(),group=new Group();
  group.add(head);head.position.set(-.25,1.55,.18);
  const skin=Object.assign(new Group(),{
    isSkinnedMesh:true,material:{name:'Face_00_SKIN'},geometry:{attributes:{position:{count:80}}},
    getVertexPosition(i,v){return v.set(i&1?.083:-.083,i&2?.10:-.035,i&4?.111:.046);}
  });
  head.add(skin);
  const avatar={vita:true,group,raw:()=>head};
  const view={point:key=>key==='head'?head.position.toArray():null,faceAxes:()=>({
    origin:head.position.clone(),eyeY:.07,
    front:new V(0,0,1).applyQuaternion(head.quaternion),
    up:new V(0,1,0).applyQuaternion(head.quaternion),
    left:new V(1,0,0).applyQuaternion(head.quaternion)
  })};
  for(const yaw of [0,1.2,Math.PI,-1.4]){
    head.rotation.set(.32,yaw,-.28);
    group.updateMatrixWorld();
    const s=scalp(view,avatar);
    const touch=(x,y,prior)=>s.contact({
      origin:head.localToWorld(new V(x,y,.115)).toArray(),axis:[0,0,0],radius:.009
    },0,prior);
    for(const side of [-1,1]){
      const a=touch(.041*side,.022);
      assert.equal(a.zone,'cheek');assert.equal(a.side,side);
      assert.equal(touch(-.004*side,.022,a).side,side);
      assert.equal(touch(-.024*side,.022,a).side,-side);
      assert.equal(touch(.041*side,.051,a).zone,'cheek');
      assert.equal(touch(.041*side,.064,a).zone,'forehead');
    }
    assert.equal(touch(0,-.019).zone,'chin');
    assert.equal(touch(0,.022).side,undefined);
    assert.equal(touch(0,.068).zone,'forehead');
  }
});

test('display contact follows a small opening at either the palm or a finger and lets go across a gap',()=>{
  for(const hz of [60,72,90,120])for(const i of [1,7,18]){
    const fit=new HandFit(),o=new V();
    const links=Array.from({length:19},()=>({a:new V(1,0,0),b:new V(1,0,0),r:.01}));
    links[i]={a:new V(0,.061,0),b:new V(.02,.061,0),r:.01};
    const shell=Object.assign(cap(new V(),.05),{key:'arm'});
    const raw=JSON.stringify(links);
    fit.settle(links,[shell],o,null,1/hz);
    shell.a.y=-.006;
    fit.settle(links,[shell],o,null,1/hz);
    assert.ok(o.y<0&&o.length()<=.35/hz);
    assert.equal(penetration(links,[shell],o),0);
    shell.a.y=-.04;o.setScalar(0);
    fit.settle(links,[shell],o,null,1/hz);
    assert.equal(o.length(),0);
    assert.equal(fit.patch,null);
    assert.equal(JSON.stringify(links),raw);
  }
});

test('a held surface follows tangential motion without crossing an adjacent obstacle',()=>{
  const fit=new HandFit(),p=new V(),n=new V(0,1,0);
  const links=[{}, {a:new V(-.04,.011,0),b:new V(.04,.011,0),r:.01}];
  const material={normal:n,surface:new V(),key:'sleeve'};
  fit.settle(links,[],p,material,1/72);
  material.surface.x=.006;
  fit.settle(links,[],p,material,1/72);
  assert.ok(p.x>0&&p.y<0);
  const block=cap(new V(.0601,.011,0),.01);
  links[0]=links[1];p.setScalar(0);
  material.surface.x=.012;
  fit.settle(links,[block],p,material,1/72);
  assert.equal(penetration(links,[block],p),0);
  fit.reset();
  assert.equal(fit.patch,null);
});
