import test from 'node:test';
import assert from 'node:assert/strict';
import {PortraitMotion} from '../src/performance/portrait.mjs';
import {createPerformance} from '../src/performance/index.mjs';
import {standingFrame} from '../../examples/performance/frame.mjs';

function sample(side=1) {
  const pose={hips:[0,.92,0],spine:[0,1.08,0],chest:[0,1.31,0],neck:[0,1.44,0],head:[0,1.59,0],
    yaw:0,headPitch:0,headYaw:0,gaze:{x:0,y:0,blink:0},leftAnkle:[.1,.082,0],rightAnkle:[-.1,.082,0]};
  for(const [name,sign] of [['left',1],['right',-1]]){
    pose[name+'Shoulder']=[.19*sign,1.34,0];
    pose[name+'Elbow']=[.24*sign,1.12,.02];
    pose[name+'Hand']=[.28*sign,.91,.08];
  }
  const performance={phase:'pull',side,delta:[side*.02,0,0],reach:0,blink:.3,
    look:[.4*side,.15],focus:.8,squint:.5,yaw:.2*side,pitch:.1,roll:.1*side,brow:.7,pout:.6,soft:0};
  return {frame:{state:'idle',pose},dt:1/60,scene:{performance}};
}

test('the same plain cheek response moves the eyes, face and shoulders but leaves support intact',()=>{
  for(const sign of [-1,1]){
    const portrait=new PortraitMotion();
    const s=sample(sign),pose=s.frame.pose,base=structuredClone(pose);
    const out={pose,weights:{MTH_Down:.72}};
    assert.equal(portrait.layer(out,s),s.scene.performance);
    assert.equal(portrait.playing,true);
    assert.equal(portrait.blocked,false);
    assert.ok(out.pose.head[0]*sign<0);
    assert.ok(out.pose.gaze.x*sign>0);
    assert.equal(out.pose.gaze.blink,.3);
    assert.equal(out.weights.MTH_Down,.72);
    assert.equal(out.weights.BRW_Sorrow,.7);
    for(const part of ['hips','leftAnkle','rightAnkle'])assert.equal(out.pose[part],pose[part]);
    assert.deepEqual(pose,base);
    s.scene={};
    assert.equal(portrait.layer({pose},s),null);
    assert.equal(portrait.playing,true);
    for(let i=0;i<80;i++)portrait.layer({pose},s);
    assert.equal(portrait.playing,false);
  }
});

test('a second contact changes ownership immediately while head angles hand over in time',()=>{
  const hit=(type,side,x=0)=>({type,zone:'cheek',side,delta:[side*x,0,0]});
  for(const hz of [30,60,120])for(const next of [-1,0,1]){
    const play=createPerformance();
    play({v:1,op:'reset',seed:173});
    const swap=.4*hz;
    let last;
    for(let n=0;n<=.7*hz;n++){
      const events=n===0?[hit('down',1),hit('move',1,.05)]:[];
      if(n===swap){
        events.push(hit('up',1,.05));
        if(next)events.push(hit('down',next));
      }
      const other=!next && n===swap;
      const r=play({v:1,op:'step',frame:standingFrame(n/hz),dt:1/hz,
        contact:{events,interrupt:other},events:other?[{type:'down'}]:[]});
      if(n===swap-1)assert.ok(r.pose.headYaw<-.09);
      if(n===swap)assert.equal(r.portrait.fx?.side??0,next);
      if(n>=swap)for(const key of ['headYaw','headPitch','roll'])
        assert.ok(Math.abs(r.pose[key]-last[key])*hz<2,`${key} at ${n}/${hz}`);
      last=r.pose;
    }
    assert.ok(Math.abs(last.headYaw)<1e-6);
  }
});

test('a same-side release and immediate pull can hand over and then be cancelled',()=>{
  for(const stop of ['cancel','brace','offer']){
    const play=createPerformance();
    play({v:1,op:'reset',seed:173});
    const hit=(type,x=0)=>({type,zone:'cheek',side:1,delta:[x,0,0]});
    let last;
    for(let n=0;n<27;n++){
      const frame=standingFrame(n/60);
      const events=n===0?[hit('down'),hit('move',.05)]:[];
      if(n===24)events.push(hit('up',.05),hit('down'),hit('move',.021));
      if(n===25){
        if(stop==='cancel')events.push({type:'cancel'});
        if(stop==='brace')frame.pose.leftBrace=.5;
        if(stop==='offer')frame.pose.offer={weight:0};
      }
      const r=play({v:1,op:'step',frame,dt:1/60,contact:{events}});
      if(n===24){
        assert.equal(r.portrait.fx.phase,'pull');
        assert.ok(Math.abs(r.pose.headYaw-last)<.01);
      }
      if(n>=25)assert.equal(r.pose.headYaw,frame.pose.headYaw);
      last=r.pose.headYaw;
    }
  }
});

test('a stationary first cheek press follows its own blink to rest without another handoff',()=>{
  const play=createPerformance();
  play({v:1,op:'reset',seed:173});
  for(let n=0;n<30;n++){
    const events=n===0?[{type:'down',zone:'cheek',side:1,delta:[0,0,0]}]:[];
    const frame=standingFrame(n/60);
    const {pose,portrait:{fx}}=play({v:1,op:'step',frame,dt:1/60,contact:{events}});
    assert.equal(pose.headYaw,frame.pose.headYaw+fx.yaw);
    assert.equal(pose.headPitch,frame.pose.headPitch+fx.pitch);
    assert.equal(pose.roll,frame.pose.roll+fx.roll);
  }
});

test('a new press lets a grooming nod settle without acquiring a cheek gesture',()=>{
  for(const hz of [30,60,120])for(const stop of ['down','cancel']){
    const play=createPerformance();
    play({v:1,op:'reset',seed:173});
    let previous;
    const swap=.6*hz;
    for(let n=0;n<=hz;n++){
      const frame=standingFrame(n/hz);
      const r=play({v:1,op:'step',frame,dt:1/hz,
        contact:{comfort:n<swap,interrupt:n===swap},events:n===swap?[{type:stop}]:[]});
      const nod=r.pose.headPitch-frame.pose.headPitch;
      if(n===swap-1)assert.ok(nod>.03);
      if(n>=swap){
        assert.equal(r.portrait.fx,null);
        assert.equal(r.portrait.playing,false);
        if(stop==='cancel')assert.equal(nod,0);
        else assert.ok(nod>=0 && nod<=previous && (previous-nod)*hz<.5);
      }
      previous=nod;
    }
    assert.equal(previous,0);
  }
});

test('an incoming offer owns the arms even before its weight rises, unlike a grooming smile',()=>{
  for(const offer of [{},{weight:0},{weight:0,smile:.4},{weight:.5}]){
    const s=sample(),portrait=new PortraitMotion(),base=s.frame.pose;
    const smile={...base,offer:{weight:0,smile:.4}};
    const out={pose:smile,weights:{}};
    assert.equal(portrait.layer(out,s),s.scene.performance);
    assert.notDeepEqual(out.pose.leftHand,base.leftHand);
    s.scene={};
    s.frame.pose={...base,offer};
    const next={pose:s.frame.pose};
    assert.equal(portrait.layer(next,s),null);
    assert.equal(next.pose,s.frame.pose);
    assert.ok(portrait.blocked && !portrait.playing);
    s.frame.pose=base;
    portrait.layer({pose:base},s);
    assert.ok(!portrait.blocked && !portrait.playing);
  }
});

test('a physical owner, active gesture, or input loss clears residual shoulder tilt immediately',()=>{
  for(const reason of [{frame:{grip:{part:'leftHand'}}},{events:[{type:'cancel'}]},
      {guarded:true},{owner:{temper:{protest:{}}}},{owner:{contact:{action:{}}}}]){
    const s=sample(),portrait=new PortraitMotion();
    const pose=s.frame.pose;
    portrait.layer({pose},s);
    const out={pose};
    assert.equal(portrait.layer(out,{...s,...reason,frame:{...s.frame,...reason.frame}},reason.owner),null);
    assert.equal(out.pose,pose);
    assert.equal(portrait.blocked,true);
    assert.equal(portrait.playing,false);
  }
});
