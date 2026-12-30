import test from 'node:test';
import assert from 'node:assert/strict';
import {Reactions} from '../src/performance/reactions.mjs';

function fixture() {
  const pose={hips:[0,.92,0],spine:[0,1.08,0],chest:[0,1.31,0],neck:[0,1.44,0],head:[0,1.59,0],
    yaw:0, headYaw:0,headPitch:0,roll:0,gaze:{x:0,y:0,wide:0,blink:0}};
  for(const [name,sign] of [['left',1],['right',-1]]){
    pose[name+'Shoulder']=[.19*sign,1.34,0];
    pose[name+'Elbow']=[.24*sign,1.12,.02];
    pose[name+'Hand']=[.28*sign,.91,.08];
    pose[name+'Ankle']=[.12*sign,.08,0];
  }
  const scene={frame:{state:'idle',pose},attention:{visible:true}};
  const view={project:()=>[0,0],scale:280};
  const input={};
  const reactions=new Reactions();
  const step=(t,dt=.02)=>reactions.update(scene,pose,input,view,t,dt);
  return {scene,pose,input,reactions,step};
}

test('visible approach leads with the eyes, then the head, and decays on leave',()=>{
  const {scene,pose,input,step}=fixture();
  input.hover='head';
  input.cursor={x:28,y:-12};
  scene.attention.visible=false;
  assert.equal(step(0),pose);
  scene.attention.visible=true;
  const first=step(20);
  assert.ok(first.gaze.x>0 && first.gaze.y<0);
  assert.equal(first.headYaw,0);
  assert.equal(first.headPitch,0);
  let result;
  for(let t=40;t<=420;t+=20)result=step(t);
  assert.ok(result.headYaw>.09 && result.headPitch<-.08);
  input.cursor=input.hover=null;
  for(let t=440;t<=1600;t+=20)result=step(t);
  assert.equal(result,pose);
});

test('a stroke softens the face without changing the SDK frame, fading even if held still',()=>{
  const {input,pose,step}=fixture();
  const snapshot=structuredClone(pose);
  let result;
  for(let t=10;t<=500;t+=10){
    input.press={part:'head',stroke:{time:t,side:1}};
    result=step(t,.01);
  }
  assert.ok(result.headPitch>.21 && result.headYaw>.09);
  assert.ok(result.gaze.blink>.8 && result.offer.smile>.7);
  assert.deepEqual(pose,snapshot);
  for(let t=520;t<=2400;t+=20)result=step(t);
  assert.equal(result,pose);
});

test('a later press does not bring back the direction of a faded stroke',()=>{
  for(const hz of [30,60,120])for(const held of [false,true]){
    const actors=[fixture(),fixture()];
    const tick=n=>actors.map(({step})=>step(n*1000/hz,1/hz));
    for(let n=0;n<hz/2;n++){
      for(const [j,{input}] of actors.entries())
        input.press={part:'head',zone:'hair',moved:true,stroke:{time:n*1000/hz,side:j?-1:1}};
      tick(n);
    }
    if(!held)for(const a of actors)a.input.press=null;
    const [left,right]=tick(hz/2);
    assert.ok(left.roll>.2 && right.roll<-.2); // keep the release, even on the first free frame
    for(let n=hz/2+1;n<3*hz;n++)tick(n);
    for(const a of actors)a.input.press={part:'head',zone:'hair',since:3000,side:-1};
    for(let n=3*hz;n<=4*hz;n++){
      const [a,b]=tick(n);
      assert.ok(Math.abs(a.headYaw-b.headYaw)<.001 && Math.abs(a.roll-b.roll)<.001,
        `${hz} Hz at frame ${n} after ${held?'pause':'release'}`);
    }
    const [a,b]=tick(4*hz+1);
    assert.ok(a.headYaw<-.04 && b.headYaw<-.04);
  }
});

test('restarting at the centre cannot amplify a stroke still fading from one side',()=>{
  const {input,step}=fixture();
  const stroke=t=>({part:'head',zone:'hair',stroke:{time:t,side:1}});
  let last;
  for(let t=0;t<500;t+=20){
    input.press=stroke(t);
    last=step(t);
  }
  input.press=null;
  assert.deepEqual(step(500,0),last);
  last=step(500);
  input.press={part:'head',zone:'hair',since:520,side:0};
  for(let t=520;t<980;t+=20)last=step(t);
  assert.ok(last.headYaw>0 && last.roll>0);
  for(let t=980;t<1500;t+=20){
    const next=step(t);
    assert.ok(next.headYaw<=last.headYaw && next.roll<=last.roll);
    last=next;
  }
  assert.ok(last.gaze.blink>.8);
});

test('a new centred stroke cannot amplify the previous tilt or depth across a release',()=>{
  for(const gap of [.02,0,null]){
    const actors=[fixture(),fixture()];
    const stroke=(since,side)=>({part:'head',zone:'hair',since,
      stroke:{time:since,side,depth:.75*side}});
    const sample=(t,dt)=>actors.map(a=>a.step(t,dt));
    const difference=([a,b])=>[a.headYaw-b.headYaw,a.roll-b.roll,a.headPitch-b.headPitch];
    for(const [i,a] of actors.entries())a.input.press=stroke(0,i?-1:1);
    let last=sample(0,.02);
    if(gap!==null){
      for(const a of actors)a.input.press=null;
      const released=sample(gap*1000,gap);
      if(!gap)assert.deepEqual(released,last);
      last=released;
    }
    for(const a of actors)a.input.press=stroke(40,0);
    for(let t=40;t<=180;t+=20){
      const next=sample(t,.02);
      const before=difference(last);
      for(const [axis,value] of difference(next).entries())
        assert.ok(value>0 && value<before[axis],`gap ${gap}, axis ${axis}, t=${t}`);
      last=next;
    }
  }
});

test('repeated pokes do not trigger defensive guarding or recoil',()=>{
  for(const side of ['left','right']){
    const {input,pose,reactions,step}=fixture();
    const snapshot=structuredClone(pose);
    input.tap={part:side+'Shoulder',since:0};
    step(0);
    step(100);
    assert.equal(reactions.guarded,false);
    input.tap={part:side+'Shoulder',since:340};
    step(340);
    const after=step(770);
    assert.equal(reactions.guarded,false);
    assert.equal(after,pose);
    assert.deepEqual(pose,snapshot);
  }
});

test('holding still on hair sustains rest-petting with closed eyes and releases smoothly',()=>{
  const {input,pose,step}=fixture();
  let result;
  for(let t=10;t<=1000;t+=10){
    input.press={part:'head',zone:'hair',since:0,side:1};
    result=step(t,.01);
  }
  assert.ok(result.headPitch>.21);
  assert.ok(result.gaze.blink>.8 && result.offer.smile>.7);
  input.press=null;
  for(let t=1020;t<=3000;t+=20)result=step(t);
  assert.equal(result,pose);
});

test('isolated taps, recovery, support, grip and an offer do not produce a defensive arm',()=>{
  const {input,scene,step,reactions,pose}=fixture();
  input.tap={part:'head',since:0};
  step(0);
  input.tap={part:'head',since:1300};
  step(1300);
  assert.equal(reactions.guarded,false);
  input.press={part:'head',stroke:{time:1350,side:-1}};
  for(const flags of [{state:'walk'}, {state:'suspended'}, {recovery:{}}, {grip:{part:'leftHand'}}]){
    scene.frame={pose,state:'idle',...flags};
    assert.equal(step(1400),pose);
  }
  scene.frame={pose,state:'idle'};
  for(const flags of [{support:.5},{brace:.4},{rigid:{}},{offer:{weight:.7}},{expression:{pain:1}}]){
    Object.assign(pose,flags);
    assert.equal(step(1420),pose);
    for(const key of Object.keys(flags))delete pose[key];
  }
});

test('host projections can be supplied as plain points or omitted while off screen',()=>{
  const {scene,pose,input,reactions}=fixture();
  input.hover='head';
  input.cursor={x:28,y:-12};
  let now=0;
  const step=view=>reactions.update(scene,pose,input,view,now+=20,.02);
  for(const view of [null,{scale:280,project:()=>null},{scale:280,points:{}},
      {scale:280,points:{head:[null,1]}},{scale:0,points:{head:[1,2]}}])
    assert.equal(step(view),pose);
  const plain=JSON.parse(JSON.stringify({scale:280,points:{head:[2,2]}}));
  const first=step(plain);
  assert.ok(first.gaze.x>0 && first.gaze.y<0);
  assert.equal(first.headYaw,0);
  for(let i=0;i<70;i++)step({scale:280,project:()=>null});
  assert.equal(step(null),pose);
});
