import test from 'node:test';
import assert from 'node:assert/strict';
import {createPerformance} from '@awaken-core/pose-solver/performance';
import {standingFrame} from '../../examples/performance/frame.mjs';

const tick=(n,more={})=>({v:1,op:'step',dt:1/60,frame:standingFrame(n/60),...more});
const json=x=>JSON.parse(JSON.stringify(x));
const contact=(type,distance=0)=>({type,zone:'cheek',side:1,delta:[distance,0,0]});

test('independent hosts can reuse a base pose and edit the returned display pose',()=>{
  const a=createPerformance(),b=createPerformance(),neutral=createPerformance();
  const input=tick(0,{interaction:{tap:{part:'hips',zone:'waist',since:0}}});
  const saved=json(input);
  const shown=a(input);
  assert.equal(shown.cue,'touch-waist');
  assert.deepEqual(b(input),shown);
  shown.pose.leftHand[0]=100;
  shown.pose.head[0]=200;
  shown.pose.gaze.blink=10;
  shown.weights.BRW_Angry=1;
  assert.deepEqual(input,saved);
  input.frame.pose.leftElbow[0]=-100;
  for(let n=1;n<=40;n++){
    const r=a(tick(n));
    assert.deepEqual(r,b(tick(n)));
    const plain=neutral(tick(n));
    if(n===15){
      assert.ok(Math.abs(r.pose.leftElbow[0]-plain.pose.leftElbow[0])>.05);
      assert.ok(r.weights.BRW_Surprised>.25);
      assert.equal(plain.weights.BRW_Surprised,undefined);
      assert.deepEqual(r.pose.leftAnkle,plain.pose.leftAnkle);
    }
  }
});

test('a reserialized tap is one contact and repeated taps stay unguarded',()=>{
  const run=createPerformance();
  for(let n=0;n<24;n++){
    const r=run(json(tick(n,{interaction:{tap:{part:'leftShoulder',zone:'shoulder',since:0}}})));
    assert.equal(r.status.guarded,false);
  }
  const repeat={part:'leftShoulder',zone:'shoulder',since:400};
  assert.equal(run(tick(24,{interaction:{tap:repeat}})).status.guarded,false);
  assert.deepEqual(run({v:1,op:'reset'}),{v:1,ok:true});
  assert.deepEqual(run(tick(0)),createPerformance()(tick(0)));
});

test('a held press has one start across JSON frames, stays shy without anger, and releases smoothly',()=>{
  const run=createPerformance(),cues=[];
  for(let n=0;n<240;n++){
    const press={part:'chest',zone:'chest',since:0};
    const r=run(json(tick(n,{interaction:n<160?{press}:{}})));
    if(r.cue)cues.push(r.cue);
    assert.equal(r.status.guarded,false);
    assert.equal(r.weights.BRW_Angry??0,0);
  }
  assert.deepEqual(cues,['touch-cover']);
});

test('holding still on hair sustains touch-rest pet state with closed eyes and releases smoothly',()=>{
  const run=createPerformance(),cues=[];
  let held;
  for(let n=0;n<180;n++){
    const press={part:'head',zone:'hair',since:0,side:1};
    const r=run(json(tick(n,{interaction:n<90?{press}:{}})));
    if(r.cue)cues.push(r.cue);
    if(n===70)held=r;
  }
  assert.ok(cues.includes('touch-rest'));
  assert.ok(held.status.pet>.8);
  assert.ok(held.pose.gaze.blink>.75);
  assert.ok(held.pose.headPitch>.2);
  const settled=run(tick(220));
  assert.ok(settled.status.pet<.05);
});

test('one-pass cheek pull and recovery need neither a skin mesh nor a second solver',()=>{
  const run=createPerformance(),phases=new Set();
  for(let n=0;n<200;n++){
    const events=n===0?[contact('down'),contact('move',.06)]:n===10?[contact('up',.06)]:[];
    const r=run(tick(n,{contact:{events}}));
    const fx=r.portrait.fx;
    if(fx)phases.add(fx.phase);
    if(n===4)assert.ok(fx.delta[0]>0 && r.pose.headYaw!==0);
    if(n===199)assert.equal(fx,null);
  }
  for(const phase of ['pull','reach','rub','lookBack'])assert.ok(phases.has(phase),phase);
});

test('grabbing preempts a cheek action and preserves the controlled wrist',()=>{
  const run=createPerformance();
  run(tick(0,{contact:{events:[contact('down'),contact('move',.09)]}}));
  const frame=standingFrame(.1);
  frame.state='hold';
  frame.grip={part:'leftHand',target:frame.pose.leftHand,wrist:true};
  const r=run(tick(6,{frame}));
  assert.ok(r.portrait.blocked);
  assert.equal(r.portrait.fx,null);
  assert.deepEqual(r.pose.leftHand,frame.pose.leftHand);
  assert.equal(run(tick(7)).portrait.fx,null);
});

test('a fall carries through standing, turning, and optional dusting without protest on the public API',()=>{
  const run=createPerformance({random:()=>0});
  const cues=[];
  for(let n=0;n<300;n++){
    const frame=standingFrame(n/60);
    if(!n){
      frame.state='hold';
      frame.grip={part:'leftHand',wrist:true,target:frame.pose.leftHand};
    }else if(n<60){
      frame.state=n<30?'lying':'rise';
      frame.recovery={};
    }
    const result=run(tick(n,{frame,scene:{turning:n>=60 && n<130}}));
    assert.equal(result.status.protest,null);
    assert.equal(result.status.anger,0);
    assert.equal(result.status.guarded,false);
    if(result.cue)cues.push(result.cue);
  }
  assert.deepEqual(cues,['dust-off']);
});

test('bad frames, out-of-order samples, and bad contact batches do not spend a tick',()=>{
  const run=createPerformance(),reference=createPerformance();
  const bad={v:1,error:'invalid_request'};
  const initial=tick(10,{interaction:{tap:{part:'hips',zone:'waist',since:150}}});
  assert.deepEqual(run(initial),reference(initial));
  const broken=tick(12);
  broken.frame.pose.rightAnkle[1]=NaN;
  const partial=tick(12);
  delete partial.frame.pose.leftElbow;
  for(const r of [null,{},tick(9),broken,partial,tick(12,{dt:.5}),tick(12,{view:{scale:0}}),
    tick(12,{contact:{events:[contact('down'),{type:'move',side:0}]}}),
    tick(12,{interaction:{press:{since:0,part:'unknown'}}})]){
    assert.deepEqual(run(r),bad);
  }
  for(let n=11;n<=30;n++)assert.deepEqual(run(tick(n)),reference(tick(n)));
});

test('hover needs no projection, with optional points it can track a face',()=>{
  const run=createPerformance();
  for(let n=0;n<40;n++){
    const r=run(tick(n,{interaction:{hover:'head',surface:{zone:'hair'},cursor:{x:15,y:5}},
      scene:{attention:{visible:true}},events:[{type:'move',x:15,y:5}],
      view:{scale:160,points:n<10?{}:{head:[0,0]}}}));
    if(n===8)assert.equal(r.pose.gaze.x,0);
    if(n===39)assert.ok(r.pose.gaze.x>.15);
  }
});

test('a host can sample its own swing track on the free side and protect the held wrist',()=>{
  const run=createPerformance();
  for(const side of ['left','right']){
    run({v:1,op:'reset'});
    const frame=standingFrame(.2);
    frame.velocity=[0,0,1.3];
    frame.state='walk';
    const part=frame.pose.held=side+'Hand';
    frame.grip={part,target:frame.pose[part],wrist:true,guidance:{mode:'together'}};
    const r=run(tick(12,{frame}));
    assert.equal(r.accent.name,'swing');
    assert.equal(r.accent.side,side==='left'?-1:1);
    assert.ok(r.accent.progress>0 && r.accent.progress<1 && r.accent.weight>0);
    assert.deepEqual(r.pose[part],frame.pose[part]);
    frame.recovery={};
    assert.equal(run(tick(12,{frame})).accent,null);
  }
});
