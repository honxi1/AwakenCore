// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '@awaken-core/pose-solver/scene';
import {createEmbodiedPerformance} from '@awaken-core/pose-solver/interaction';
import {initial,supportInputs} from '../../examples/research/support-cases.mjs';

const gap=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
const intent={target:'self',goal:'stay',expression:'open'};
function actor(){
  const solve=createScene(),first=solve(initial),role=createEmbodiedPerformance(first);
  let ticket,last;
  function talk(){
    ticket=role.begin();
    assert.ok(role.accept(ticket,{text:'等一下。',intent}));
    assert.ok(role.playback(ticket,{count:2}));
  }
  function tick({input,tracking},render=true){
    const q=role.prepare(input,{tracking});
    assert.equal(q,input);
    const result=solve(q);
    assert.ok(result.frame,result.error);
    const beat=role.step(q,result,{tracking});
    if(beat.stop)assert.ok(role.playback(ticket,{count:2,interrupted:true}));
    const {pose,state}=result.frame;
    const acted={pose,weights:{}};
    const shown=render?role.present(acted):acted;
    const offset=gap(pose.leftHand,shown.pose.leftHand);
    last={beat,acted,shown,offset,state};
    return last;
  }
  return {role,first,talk,tick,get last(){return last;},get ticket(){return ticket;}};
}

// Reach a real grounded release with one free arm and no external gesture.
function recovering(render=true){
  const a=actor();
  for(const frame of supportInputs(a.first.frame.pose,{condition:'withdraw'})){
    if(frame.phase==='hold'&&!a.ticket)a.talk();
    const {beat,state}=a.tick(frame,render);
    if(beat.feedback.event?.recovered&&state==='idle'&&beat.arms?.left>.4)return a;
  }
  assert.fail('expected a visible recovery');
}
const frame=(commands=[],dt=1/72,tracking={})=>({input:{v:1,op:'step',dt,commands},tracking});

test('a question, cancellation and ordinary gestures retire the actual display once per clock',()=>{
  for(const mode of ['begin','cancel','wave','nod']){
    const a=recovering(),{role,last}=a,commands=[];
    assert.ok(last.offset>.02);
    if(mode==='begin')role.begin();
    else if(mode==='cancel')assert.ok(role.cancel(a.ticket));
    else commands.push(['gesture',mode]);
    const start=a.tick(frame(commands,0));
    if(commands.length)assert.equal(start.state,mode);
    assert.ok(start.offset>.9*last.offset);
    const before=structuredClone(start.acted);
    for(let i=0;i<3;i++)assert.deepEqual(role.present(start.acted),start.shown);
    assert.deepEqual(start.acted,before);
    let previous=start.offset;
    for(let i=0;i<18;i++){
      const {shown,acted,offset}=a.tick(frame());
      assert.ok(Math.abs(previous-offset)<.012);
      for(const [p,q] of [['leftShoulder','leftElbow'],['leftElbow','leftHand']]){
        assert.ok(Math.abs(gap(shown.pose[p],shown.pose[q])-gap(acted.pose[p],acted.pose[q]))<1e-9);
      }
      previous=offset;
    }
    assert.equal(previous,0);
    role.close();
  }
});

test('an invisible release, tracking loss or physical ownership cannot leave a retiring arm',()=>{
  for(const mode of ['unshown','lost','guarded','grab','pin','suspend','close']){
    const a=recovering(mode!=='unshown'),{role,last}=a;
    if(mode==='close'){
      role.close();
      assert.equal(role.present(last.acted),last.acted);
      continue;
    }
    const commands=[];
    if(mode==='grab')commands.push(['grab','leftHand']);
    if(mode==='pin')commands.push(['pin','leftHand',[...last.acted.pose.leftHand]]);
    if(mode==='suspend')commands.push(['suspend']);
    if(mode==='guarded'){
      const hidden={...last.acted,status:{guarded:true}};
      assert.equal(role.present(hidden),hidden);
    }
    if(mode!=='lost'&&mode!=='guarded')role.begin();
    const next=a.tick(frame(commands,1/72,mode==='lost'?{left:false}:{}));
    assert.equal(next.offset,0,mode);
    assert.equal(a.tick(frame()).offset,0,mode);
    role.close();
  }
});

test('a finished wish cannot supply the expression for a different support episode',()=>{
  const a=actor();
  for(const sample of supportInputs(a.first.frame.pose,{condition:'land'})){
    if(sample.phase==='hold'&&!a.ticket){
      a.talk();
      assert.ok(a.role.playback(a.ticket,{count:4,done:true}));
    }
    a.tick(sample);
  }
  for(let i=0;i<72;i++)a.tick(frame());
  const {speech,attempt}=a.role.feedback();
  assert.equal(attempt.result,'reached');
  assert.equal(speech.status,'completed');
  const events=[];
  for(const sample of supportInputs(a.last.acted.pose,{condition:'withdraw'})){
    const r=a.tick(sample);
    if(r.beat.edge)events.push(r.beat.edge);
    assert.equal(r.shown,r.acted);
  }
  assert.deepEqual(events,['disturbed','recovered']);
  assert.deepEqual(a.role.feedback().speech,speech);
  assert.deepEqual(a.role.feedback().attempt,attempt);
  a.role.close();
});
