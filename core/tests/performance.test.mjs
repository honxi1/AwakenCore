import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../pose-solver/src/index.mjs';
import {createPerformance} from '../pose-solver/src/performance/index.mjs';
import {Acting} from '../pose-solver/src/performance/acting.mjs';
import {catalog} from '../pose-solver/src/performance/performance.mjs';

const down=(side=1,previewed=false)=>({zone:'cheek',type:'down',side,previewed,delta:[0,0,0]});
const move=(x,side=1)=>({...down(side),type:'move',delta:[x,0,0]});
const up=(x=0,side=1)=>({...move(x,side),type:'up'});
const init={v:1,op:'init',performance:true,trial:true};

test('a host can retire the displayed arms once without clearing the outgoing face',()=>{
  const {frame}=createScene()(init);
  const {pose}=frame;
  function interrupt(retireArms){
    const actor=new Acting();
    const s={t:0,frame,interaction:{},scene:{},dt:1/60,events:[]};
    actor.play(catalog.get('stretch'),s);
    s.t=1.4;
    const raised=actor.update(pose,s);
    assert.ok(raised.pose.leftHand[1]>pose.leftHand[1]+.5);
    actor.interrupt();
    s.interaction={active:true,retireArms};
    s.t+=s.dt;
    return actor.update(pose,s);
  }
  const standalone=interrupt(undefined),hosted=interrupt(true);
  assert.deepEqual(hosted.pose.leftHand,pose.leftHand);
  assert.deepEqual(hosted.pose.rightHand,pose.rightHand);
  assert.ok(standalone.pose.leftHand[1]>pose.leftHand[1]+.5);
  assert.ok(Object.values(hosted.weights).some(x=>x>0));
  assert.deepEqual(hosted.weights,standalone.weights);
  const perform=createPerformance();
  const invalid={v:1,op:'step',dt:0,frame,interaction:{retireArms:'yes'}};
  assert.equal(perform(invalid).error,'invalid_request');
});
function rig(hz=60){
  const scene=createScene();
  assert.equal(scene(init).performance,null);
  const tick=(performance={},commands=[])=>scene({v:1,op:'step',dt:1/hz,commands,performance});
  const sample=(events=[],more={})=>tick({...more,events}).performance;
  return {tick,sample,scene,run:(n,p)=>Array.from({length:n},()=>sample([],p))};
}

test('optional performance streams stay out of the original protocol and physics recordings',()=>{
  const old=createScene(),current=rig();
  assert.ok(!('performance' in old({...init,performance:false})));
  const req={v:1,op:'step',dt:.05,capture:true,commands:[['touch','head']]};
  assert.equal(old({...req,performance:{}}).error,'invalid_request');
  const a=old(req),{performance,...b}=current.scene({...req,performance:{events:[down(),move(.06)]}});
  assert.equal(performance.phase,'pull');
  assert.deepEqual(b,a);
  const saved=performance.delta[0];
  performance.delta[0]=500;
  assert.ok(current.sample().delta[0]>saved && current.sample().delta[0]<=.02);
});

test('the optional module and legacy cheek channel agree without writing into body samples',()=>{
  const body=createScene(),perform=createPerformance(),legacy=rig();
  body({...init,performance:false});
  const phases=new Set();
  for(let i=0;i<210;i++){
    const events=i===0?[down(),move(.065)]:i===12?[up(.065)]:[];
    const dt=1/60,request={v:1,op:'step',dt,capture:true};
    const reply=body(request);
    assert.ok(!('performance' in reply));
    const original=structuredClone(reply);
    const {attention,turning,lift,offer,frame}=reply;
    const out=perform({v:1,op:'step',dt,frame,scene:{attention,turning,lift,offer},contact:{events}});
    assert.equal(out.error,undefined);
    assert.deepEqual(out.portrait.fx,legacy.sample(events));
    if(out.portrait.fx)phases.add(out.portrait.fx.phase);
    assert.deepEqual(reply,original);
  }
  assert.ok(phases.has('pull') && phases.has('rub'));
});

test('tap, light pull and cancellation cannot schedule a hand',()=>{
  for(const events of [[down(),up()],[down(),move(.021),up()],[down(),move(.12),{type:'cancel'}]]){
    const a=rig();
    const trace=[a.sample(events),...a.run(180)];
    assert.ok(trace.every(x=>!x?.reach));
    assert.equal(trace.at(-1),null);
    assert.equal(a.sample([],{hoverSide:1}),null);
  }
});

test('both cheeks keep peak displacement through a return and lead with the eyes',()=>{
  for(const side of [1,-1]){
    const a=rig();
    const first=a.sample([down(side),move(.12*side,side)]);
    assert.equal(first.phase,'pull');
    const held=a.run(42).at(-1);
    assert.equal(held.side,side);
    assert.ok(held.squint>.8 && held.squint>held.blink && held.delta[0]*side>.01);
    a.sample([move(0,side)]);
    a.run(17);
    const trace=[a.sample([up(0,side)]),...a.run(210)];
    const at=key=>trace.findIndex(x=>x && x[key]>.14);
    assert.ok(at('focus')>=0 && at('focus')<at('reach') && at('reach')<at('rub'));
    assert.ok(trace.filter(x=>x?.rub).every(x=>x.side===side && x.reach>.9 && !Math.hypot(...x.delta)));
    assert.deepEqual([...new Set(trace.map(x=>x?.phase))],['flinch','reach','rub','lower','lookBack',undefined]);
  }
});

test('contact strength changes the duration, response to approach decays on the correct side',()=>{
  const duration=x=>{
    const a=rig();
    a.sample([down(),move(x),up()]);
    return a.run(240).filter(p=>p?.rub>.25).length;
  };
  assert.ok(duration(.14)>duration(.036)*1.4);
  const a=rig();
  const b=rig();
  for(const r of [a,b]){
    r.sample([down(),move(.09),up()]);
    r.run(202);
    assert.equal(r.sample([],{hoverSide:-1}),null);
  }
  const wary=a.run(30,{hoverSide:1}).at(-1);
  assert.equal(wary.phase,'wary');
  assert.ok(wary.yaw<0 && wary.look[0]>0);
  assert.equal(b.run(114,{comfort:true}).at(-1).phase,'soothe');
  assert.equal(b.run(100).at(-1),null);
  assert.equal(b.sample([],{hoverSide:1}),null);
  assert.equal(a.scene(init).performance,null);
  assert.equal(a.sample([],{hoverSide:1}),null);
  assert.ok(rig().sample([down()]).blink>rig().sample([down(1,true)]).blink);
});

test('a physical owner or a new contact preempts rubbing and never resumes it',()=>{
  for(const [commands,control] of [[[['grab','leftHand']],{}],[[['grab','rightKnee']],{}],
    [[['suspend']],{}],[[['touch','chest']],{}],[[],{blocked:true}],[[],{interrupt:true}]]){
    const a=rig();
    a.sample([down(),up(.09)]);
    assert.ok(a.run(58).at(-1).rub>0);
    assert.equal(a.tick(control,commands).performance,null);
    assert.equal(a.tick({},[['release',false]]).performance,null);
    assert.ok(a.run(96).every(p=>!p));
  }
});

test('invalid contact batches cannot advance time, apply commands or mutate the actor',()=>{
  const a=rig(),b=rig();
  const events=[down(),move(.12)];
  for(const r of [a,b])r.sample(events);
  for(const p of [{events:[...events,,up()]},{events:[move(NaN)]},{events:[move(2,0)]},
    {events:Array(129).fill(down())},{events:[{...down(),delta:[0,,0]}]},{hoverSide:7},null]){
    assert.equal(a.tick(p,[['grab','hips']]).error,'invalid_request');
  }
  assert.deepEqual(a.tick(),b.tick());
});

test('arm trajectory and facial recovery agree at shared wall times from 30 to 120 Hz',()=>{
  const poses=[];
  for(const hz of [30,60,120]){
    const a=rig(hz);
    a.sample([down(),move(.09)]);
    a.run(hz-1);
    const trace=[a.sample([up(.09)]),...a.run(3*hz-1)];
    poses.push([.1,.4,.9,1.2,1.8,2.1,2.5].map(t=>trace[Math.round(t*hz)-1]));
  }
  for(const other of poses.slice(1))for(const [i,x] of poses[0].entries())
    for(const k of ['reach','rub','squint','blink','brow','pitch','yaw'])
      assert.ok(Math.abs(x[k]-other[i][k])<1e-5,k);
});
