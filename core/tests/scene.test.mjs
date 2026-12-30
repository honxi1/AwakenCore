import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../pose-solver/src/index.mjs';
import {createScene as legacyScene} from '../native/scene.mjs';

const init={v:1,op:'init',trial:true};
const step={v:1,op:'step',dt:1/60};
const invalid={v:1,error:'invalid_request'};
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const raised=(s=1)=>({shoulder:[s*.10,1.50,-.10],elbow:[s*.16,1.72,-.13],hand:[s*.24,1.94,-.16]});

test('0.2.0 scene import and public JS entry share the same implementation',()=>{
  assert.equal(legacyScene,createScene);
});

test('a caller editing the display or a captured sample cannot steer a live actor',()=>{
  const scene=createScene(), control=createScene();
  const display=scene(init);
  control(init);
  display.frame.pose.hips[0]=99;
  display.frame.velocity[2]=55;
  display.frame.pose.gaze.blink=1;
  const zero={...step,dt:0};
  assert.deepEqual(scene(zero),control(zero));
  const grab={...step,dt:.1,capture:true,commands:[['grab','leftHand']]};
  const current=scene(grab), expected=control(grab);
  current.frame.grip.target[0]=42;
  current.frame.pose.grasp.weight=7;
  assert.deepEqual(current.samples,expected.samples);
  current.samples[0].grip.target[1]=-1;
  current.samples[0].pose.gaze.part='leftShoulder';
  assert.deepEqual(current.samples.slice(1),expected.samples.slice(1));
  assert.deepEqual(scene(step),control(step));
});

test('incomplete input never advances the scene or applies a partial gesture',()=>{
  const scene=createScene();
  const original=scene(init);
  for(const patch of [
    {commands:[['grab','leftHand'],,]},
    {commands:[['grab','leftHand'],['move',[0,,1]]]},
    {observer:new Array(3)}, {view:[0,0,,]},
  ]){
    assert.deepEqual(scene({...step,...patch}),invalid);
    assert.deepEqual(scene({...step,dt:0}),original);
  }
});

test('a scene rejects whole invalid batches before applying the first input',()=>{
  const scene=createScene();
  assert.deepEqual(scene(step),invalid);
  const idle=scene(init);
  for(const bad of [{dt:-1},{dt:.101},{v:2},{observer:[0,Infinity,1]},
      {commands:[['grab','leftHand'],['move',[0,NaN,1]]]},
      {commands:[['grab','leftHand'],['gesture','eval']]},
      {commands:Array(129).fill(['grab','leftHand'])}]) {
    assert.deepEqual(scene({...step,...bad}),invalid);
  }
  const next=scene({...step,dt:0});
  assert.equal(next.clock,idle.clock);
  assert.equal(next.frame.grip,null);
});

test('a displayed arm is optional, wrist-only and validated before the batch runs',()=>{
  const scene=createScene(), original=scene(init), arm=raised();
  for(const bad of [
    ['touch','leftHand',arm],['grab','leftElbow',arm],['grab','leftHand',arm,0],
    ['grab','leftHand',null],['grab','leftHand',{...arm,elbow:arm.hand}],
    ['grab','leftHand',{...arm,shoulder:[0,,0]}],
    ['grab','rightHand',{...arm,hand:[0,NaN,0]}],
    ['grab','leftHand',{...arm,shoulder:[0,5,0]}],
    ['grab','leftHand',{...arm,hand:[.16,1.72,-.131]}],
    ['grab','leftHand',{...arm,anchor:{}}],
  ]){
    assert.deepEqual(scene({...step,commands:[['touch','head'],bad]}),invalid);
    assert.deepEqual(scene({...step,dt:0}),original);
  }
  const legacy=scene({...step,commands:[['grab','leftHand']]});
  assert.ok(!('handoff' in legacy.frame.grip));
  assert.deepEqual(legacy.frame.grip.target,original.frame.pose.leftHand);
});

test('handoff uses both visible link directions at the physical shoulder, even before a substep',()=>{
  const scene=createScene();
  const left={upper:.23,fore:.22,thigh:.42,shin:.45},right={...left,upper:.30,fore:.25};
  scene({...init,rig:{left,right}});
  scene(step);
  const before=scene({...step,dt:1/240}).frame;
  const arm={shoulder:[1,1,2],elbow:[1,1.28,2],hand:[1,1.28,2.24]};
  const result=scene({...step,dt:0,commands:[['grab','rightHand',arm]]}).frame;
  const [x,y,z]=result.pose.rightShoulder;
  assert.equal(result.grip.handoff,true);
  assert.ok(distance(result.pose.rightElbow,[x,y+right.upper,z])<.001);
  assert.ok(distance(result.pose.rightHand,[x,y+right.upper,z+right.fore])<.001);
  assert.deepEqual(result.pose.rightHand,result.grip.target);
  for(const k of ['leftElbow','leftHand','hips','rightShoulder','leftAnkle','rightAnkle'])
    assert.deepEqual(result.pose[k],before.pose[k]);
  arm.hand[2]+=99;
  assert.deepEqual(scene({...step,dt:0}).frame.grip.target,result.grip.target);
});

test('an unpulled raised wrist can become a rigid pin without moving either shoe',()=>{
  for(const [part,hz] of [['leftHand',60],['rightHand',30],['rightHand',120]]){
    const scene=createScene(), initial=scene(init).frame.pose;
    const advance=(...commands)=>scene({...step,dt:1/hz,commands});
    let r=advance(['grab',part,raised(part==='leftHand'?1:-1)]);
    const target=r.frame.grip.target;
    let prior;
    for(let i=1;i<1.4*hz;i++){
      if(i===.6*hz)prior=r.frame.pose;
      r=i===.6*hz ? advance(['lift',part,[0,0,0]]) : advance();
      assert.equal(r.frame.grip.rigid,i>=.6*hz);
      assert.equal(r.frame.steps,0);
      assert.equal(r.falls,0);
      assert.equal(r.frame.tension,0);
      assert.ok(distance(r.frame.pose[part],target)<.002);
      if(prior)assert.ok(distance(r.frame.pose.hips,prior.hips)<.002);
      for(const foot of ['leftAnkle','rightAnkle'])
        assert.ok(distance(r.frame.pose[foot],initial[foot])<.001);
    }
    for(let i=0;i<1.5*hz;i++){
      const wrist=r.frame.pose[part];
      r=i===0 ? advance(['release',false]) : advance();
      assert.equal(r.frame.grip,null);
      assert.ok(distance(wrist,r.frame.pose[part])<6/hz);
    }
    assert.equal(r.frame.state,'idle');
    assert.ok(r.frame.pose[part][1]<target[1]-.5);
  }
});

test('a real pull moves a handed-off pin and can still lift the body',()=>{
  const scene=createScene();
  scene(init);
  const advance=(...commands)=>scene({...step,dt:1/120,commands});
  let r=advance(['grab','leftHand',raised()]);
  for(let i=0;i<72;i++)r=advance();
  r=advance(['lift','leftHand',[0,0,0]]);
  const [x,y,z]=r.frame.grip.target;
  for(let i=1;i<=90;i++){
    const prior=r.frame.pose;
    r=advance(['move',[x,y+i*.005,z]]);
    assert.ok(r.frame.grip.rigid);
    assert.ok(distance(r.frame.pose.leftHand,r.frame.grip.target)<.006);
    assert.ok(distance(r.frame.pose.hips,prior.hips)<.05);
  }
  assert.equal(r.frame.state,'suspended');
  assert.ok(r.frame.pose.hips[1]>1.1);
});

test('a rear wrist stays behind the shoulder until motion, then eases out on release',()=>{
  const scene=createScene();
  scene(init);
  const arm={shoulder:[.14,1.40,.02],elbow:[.18,1.19,-.13],hand:[.2,.99,-.26]};
  const advance=(...commands)=>scene({...step,dt:1/120,commands});
  let r=advance(['grab','leftHand',arm]);
  const target=r.frame.grip.target;
  const {leftShoulder,leftElbow,leftHand}=r.frame.pose;
  const span=distance(leftShoulder,leftElbow)+distance(leftElbow,leftHand);
  for(let i=0;i<50;i++){
    r=advance();
    // Breathing can move a fully extended arm just outside its reach.
    const shortfall=Math.max(0,distance(r.frame.pose.leftShoulder,target)-span);
    assert.ok(distance(r.frame.pose.leftHand,target)<shortfall+.002);
  }
  const prior=r.frame.pose.leftHand;
  r=advance(['release',false]);
  assert.equal(r.frame.grip,null);
  r=advance();
  assert.ok(distance(prior,r.frame.pose.leftHand)<.005);
  for(let i=0;i<120;i++)r=advance();
  assert.ok(r.frame.pose.leftHand[2]>target[2]+.15);
});

test('an accepted hand offer retains its own contact, even if the host supplies an arm',()=>{
  const run=extra=>{
    const scene=createScene();
    scene(init);
    const advance=(...commands)=>scene({...step,observer:[0,1.5,3],commands});
    advance(['offer','leftHand']);
    for(let i=0;i<60;i++)advance();
    return advance(['grab','leftHand',...extra]);
  };
  const legacy=run([]);
  assert.ok(legacy.frame.grip.offered);
  assert.deepEqual(run([raised()]),legacy);
});

test('recording retains distinct substeps, without exporting input or solver objects',()=>{
  const scene=createScene();
  scene(init);
  const result=scene({...step,dt:.1,capture:true,commands:[['grab','leftHand']]});
  assert.equal(result.samples.length,12);
  for (let i=0;i<result.samples.length;i++) {
    const s=result.samples[i];
    assert.equal(s.grip.part,'leftHand');
    assert.ok(Math.abs(s.time-(i+1)/120)<1e-7);
    assert.ok(s.pose.hips.every(Number.isFinite));
    assert.ok(!('input' in s.grip || 'partner' in s.attention || 'rig' in s));
  }
  const before=JSON.stringify(result.samples);
  const next=scene({...step,commands:[['release',false]]});
  assert.equal(next.samples,undefined);
  assert.equal(next.frame.grip,null);
  assert.equal(JSON.stringify(result.samples),before);
});

test('reset, camera and offer state are local to each instance',()=>{
  const a=createScene(),b=createScene();
  a(init); b(init);
  const aware=a({...step,dt:0,observer:[0,1.5,3]});
  assert.ok(aware.canOffer && aware.attention.visible);
  const active=a({...step,commands:[['offer',null]]});
  assert.ok(active.offer);
  assert.equal(b(step).offer,null);
  assert.equal(b(step).canOffer,false);
  const reset=a(init);
  assert.equal(reset.clock,0);
  assert.equal(reset.offer,null);
  assert.equal(reset.canOffer,false);
});

test('world-space push validates atomically, lasts one step and never adds a second grip',()=>{
  const a=createScene(),b=createScene();
  const setup={...init,idleSeed:42};
  a(setup);b(setup);
  const commands=[['grab','leftHand']];
  for(const push of [null,{},[0,0],[0,,0],[1,.01,0],[1,0,NaN],[1,0,Infinity],[7,0,7]]){
    assert.deepEqual(a({...step,commands,push}),invalid);
  }
  assert.deepEqual(a(step),b(step));
  const push=[-4,0,5];
  assert.deepEqual(a({...step,push,commands}),b({...step,commands}));
  assert.deepEqual(a({...step,push}),b(step));
  for(const cmd of [['release',false],['suspend']]){
    assert.deepEqual(a({...step,push,commands:[cmd]}),b({...step,commands:[cmd]}));
  }
  a(setup);
  const first=a({...step,push}).frame;
  assert.ok(first.velocity[0]<0&&first.velocity[2]>0);
  assert.equal(first.grip,null);
  push.fill(0);
  const next=a(step).frame;
  assert.ok(Math.hypot(...next.velocity)<Math.hypot(...first.velocity));
  for(let k=0;k<60;k++)a(step);
  assert.ok(Math.hypot(...a(step).frame.velocity)<.001);
});
