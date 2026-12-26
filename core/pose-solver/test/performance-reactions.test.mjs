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
