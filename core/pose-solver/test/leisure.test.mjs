import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../src/scene/index.mjs';

function desktop(idleSeed=42,walkRoom=[1,1]){
  const scene=createScene();
  scene({v:1,op:'init',trial:true,idleSeed,hoverReach:false});
  return (...commands)=>scene({v:1,op:'step',dt:.1,commands,restYaw:.13,view:[.13,.06,0],
    observer:[.46,1.6,3.56],partner:{enabled:true,busy:false,take:true,walkRoom}});
}
const activity=r=>r.attention.partner.activity;
const distance=(a,b)=>Math.hypot(...a.map((v,k)=>v-b[k]));
function waitFor(step,kind){
  for(let i=0;i<2000;i++){
    const r=step();
    if(activity(r)===kind)return r.frame;
  }
  assert.fail('Missing '+kind);
}

test('a stroll picks the free side of the desktop, plants feet and never fabricates a grip',()=>{
  for(const room of [[.6,0],[0,.6],[.1,.1]]){
    const tick=desktop(42,room);
    let r;
    for(let i=0;i<260;i++){
      r=tick();
      assert.ok(!r.frame.grip&&!r.frame.recovery);
      const x=r.frame.position[0];
      assert.ok(x>=-room[0]-.01&&x<=room[1]+.01);
    }
    assert.equal(r.frame.state,'idle');
    if(room[0]===.1)assert.equal(r.frame.steps,0);
    else assert.ok(r.frame.steps>=2);
  }
});

test('a resting squat bends both knees over planted ankles; a hand can interrupt it',()=>{
  const tick=desktop(),start=waitFor(tick,'squat');
  let r;
  for(let i=0;i<24;i++){
    r=tick();
    for(const key of ['leftAnkle','rightAnkle'])assert.ok(distance(r.frame.pose[key],start.pose[key])<.001);
  }
  assert.ok(start.pose.hips[1]-r.frame.pose.hips[1]>.34);
  r=tick(['grab','leftHand']);
  assert.equal(r.frame.grip.part,'leftHand');
  assert.notEqual(activity(r),'squat');
  assert.equal(r.frame.recovery,null);
});

test('dozing closes the eyes, then an approaching pointer wakes her without contact',()=>{
  const tick=desktop();
  waitFor(tick,'nap');
  let r;
  for(let i=0;i<24;i++)r=tick();
  assert.ok(r.frame.pose.gaze.blink>.98);
  tick(['notice','rightHand']);
  for(let i=0;i<3;i++)r=tick();
  assert.ok(r.frame.pose.gaze.blink<.2);
  assert.equal(r.frame.pose.gaze.phase,'approach');
  assert.equal(r.frame.grip,null);
});

test('choices reproduce by seed, vary by visit, and leave time between hand checks',()=>{
  function sample(seed){
    let last='',prior=-Infinity,quiet=0;
    const step=desktop(seed),actions=[];
    for(let i=0;i<6000;i++){
      const r=step(),k=activity(r);
      if(r.attention.partner.initiative==='quiet'){quiet++;assert.ok(r.clock>=180);}
      if(last!==k && !['attend','rest','look_around'].includes(k)){
        actions.push(k);
        if(k==='check_hand'){assert.ok(r.clock>=115 && r.clock-prior>=209.9);prior=r.clock;}
      }
      last=k;
    }
    assert.equal(quiet,1);
    return actions;
  }
  const a=sample(42);
  assert.deepEqual(a,sample(42));
  assert.notDeepEqual(a,sample(333));
});


const init={v:1,op:'init',trial:true};
const step={v:1,op:'step',dt:1/60};
const invalid={v:1,error:'invalid_request'};
test('stationary idle keeps quiet activities without squatting, stepping or drifting',()=>{
  const scene=createScene();
  assert.deepEqual(scene({...init,idleSeed:42,stationaryIdle:1}),invalid);
  assert.deepEqual(scene({...init,trial:false,stationaryIdle:true}),invalid);
  const input={...step,dt:.1,restYaw:0,observer:[0,1.6,1.2],
    partner:{enabled:false,busy:false,take:false,walkRoom:[1.2,1.2]}};
  for(const idleSeed of [42,0,0xffffffff]){
    const start=scene({...init,idleSeed,stationaryIdle:true,hoverReach:false}).frame;
    const seen=new Set();
    for(let i=0;i<2400;i++){
      const r=scene(input);
      seen.add(activity(r));
      assert.deepEqual(r.frame.position,start.position);
      assert.equal(r.frame.steps,0);
      assert.ok(r.frame.pose.hips[1]>start.pose.hips[1]-.05);
    }
    assert.ok(!seen.has('squat')&&!seen.has('stroll'));
    assert.ok(seen.has('look_around')&&seen.has('stretch'));
  }
});

test('stationary idle leaves physical pushes, wrist guidance and release unchanged',()=>{
  const scene=createScene(),legacy=createScene();
  const setup={...init,idleSeed:42,hoverReach:false};
  scene({...setup,stationaryIdle:true});
  legacy(setup);
  function tick(extra={}){
    const input={...step,...extra};
    const r=scene(input);
    assert.deepEqual(r,legacy(input));
    return r.frame;
  }
  for(let i=0;i<48;i++)tick({push:[5,0,0]});
  assert.ok(tick().position[0]>.2);
  for(let i=0;i<90;i++)tick();
  const [x,y,z]=tick({commands:[['grab','leftHand']]}).grip.target;
  for(let i=1;i<=120;i++)tick({commands:[['move',[x,y,z+i/60]]]});
  assert.ok(tick({commands:[['release',false]]}).position[2]>.5);
  for(let i=0;i<110;i++)tick();
  assert.equal(tick().state,'idle');
});

test('pointer attention can leave both wrists at rest without disabling invitations',()=>{
  const desktop=createScene(), legacy=createScene(), idle=createScene();
  assert.deepEqual(desktop({...init,hoverReach:0}),invalid);
  for(const part of ['leftHand','rightHand']){
    desktop({...init,hoverReach:false});
    legacy(init);
    idle(init);
    for(let i=0;i<120;i++){
      const input={...step,observer:[.466,1.6,3.56]};
      const rest=idle(input).frame.pose;
      if(!i)input.commands=[['notice',part]];
      const a=desktop(input),b=legacy(input);
      assert.equal(a.frame.pose.gaze.phase,'approach');
      assert.deepEqual(a.frame.pose[part],rest[part]);
      if(i===119)assert.ok(distance(b.frame.pose[part],rest[part])>.05);
    }
    assert.equal(desktop({...step,commands:[['offer',part]]}).offer.part,part);
    desktop(init);
    const reset=desktop({...step,dt:.1,commands:[['notice',part]]});
    idle(init);
    assert.ok(distance(reset.frame.pose[part],idle({...step,dt:.1}).frame.pose[part])>.015);
  }
});
