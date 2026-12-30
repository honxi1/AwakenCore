// SPDX-License-Identifier: AGPL-3.0-only
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {HandFeedback} from './xr-haptics.mjs';
import {handPressure,combinedPressure} from './hand-contact.mjs';

function rig(){
  const feedback=new HandFeedback(),log=[];
  const input={blocked:new Set(),contacts:new Map()};
  function pad(handedness){
    const port={pulse:(p,d)=>{log.push([handedness,p,d]);return Promise.resolve(true);},
      reset:()=>{log.push([handedness,'stop']);}};
    return {key:{handedness,gamepad:{connected:true,hapticActuators:[port]}},controller:true,ready:true};
  }
  const left=pad('left'),right=pad('right');
  const tick=(n,rows=[left,right])=>feedback.update(n,rows,input);
  const put=(s,v=[0,0,0],depth=.015)=>input.contacts.set(s.key,{data:{velocity:v,normal:[0,1,0],depth}});
  return {feedback,input,log,left,right,tick,put};
}

test('a weight transfer gives one short pulse only to the loaded free hand',()=>{
  const {feedback,input,log,left,right}=rig();
  for(const s of [left,right]){
    s.hand=s.key.handedness;
    s.contacts=[{normal:[0,-1,0],depth:.03,velocity:[0,0,0]}];
  }
  for(let t=0;t<700;t+=14)feedback.update(t,[left,right],input,t<140?{}:{right:{vertical:190}});
  assert.deepEqual(log.filter(row=>row[2]===27),[['right',.32,27]]);
});

test('resuming ordinary pressure during one inward palm stroke only buzzes once',()=>{
  const {input,left,log,tick}=rig(),dir=[0,0,-1];
  function step(n,z,peak,palmMeter=false){
    left.point=[0,0,z];
    input.push=peak>.04?dir:undefined;
    input.contacts.set(left.key,{data:{depth:.05,normal:[0,0,1]},palmMeter,
      pressure:{peak,dir,force:input.push?1:0}});
    tick(n,[left]);
  }
  step(0,.15,.045,true);
  step(14,.135,0);
  step(28,.12,.015);
  step(42,.105,.03);
  step(56,.09,.045);
  assert.deepEqual(log,[['left',.34,26]]);
  step(70,.12,0);
  step(84,.08,.04);
  step(98,.07,.05);
  assert.deepEqual(log,[['left',.34,26],['left',.34,26]]);
});

test('a held palm snapshots reused input arrays and feels the next push after retreat',()=>{
  for(const reuse of ['position','direction','both']){
    const {input,left,log,tick}=rig(),point=[0,0,.18],first=[0,0,-1];
    let now=0;
    function step(z,peak,start=false){
      point[2]=z;
      left.point=reuse==='direction'?[...point]:point;
      const dir=start?first:[0,0,-1];
      input.push=peak>.04?dir:undefined;
      input.contacts.set(left.key,{data:{depth:.05,normal:[0,0,1]},palmMeter:start,
        pressure:{peak,dir,force:input.push?1:0}});
      tick(now+=14,[left]);
    }
    step(.18,.045,true);
    if(reuse!=='position')first[2]=1;
    for(let i=0;i<80;i++)step(.18,.045);
    step(.165,0);
    step(.15,.015);
    step(.135,.030);
    step(.12,.045);
    assert.equal(log.filter(r=>r[2]===26).length,1,reuse);
    step(.15,0);
    step(.135,.015);
    step(.12,.030);
    step(.105,.045);
    assert.equal(log.filter(r=>r[2]===26).length,2,reuse);
  }
});

test('tiny drift before a palm handoff stays quiet, deliberate withdrawal rearms feedback',()=>{
  for(const [x,z,pulses] of [[.002,0,1],[0,.001,1],[0,.024,2],[.044,0,2]]){
    const {input,left,log,tick}=rig(),dir=[0,0,-1];
    let now=0;
    function step(u,v,peak,palm=false){
      left.point=[u,0,v];
      input.push=peak>.04?dir:undefined;
      input.contacts.set(left.key,{data:{depth:.05,normal:[0,0,1]},palmMeter:palm,
        pressure:{peak,dir,force:input.push?1:0}});
      tick(now+=14,[left]);
    }
    step(0,.18,.045,true);
    for(let i=1;i<=24;i++)step(x*i/24,.18+z*i/24,.045);
    for(const d of [0,.015,.030,.045])step(x,.18+z-d,d);
    assert.equal(log.filter(row=>row[2]===26).length,pulses);
  }
});

function pressureRig(rightDirection=-1){
  const r=rig(),{input,left,right,tick}=r;
  function frame(now,l,r,depth=.05){
    for(const [s,z,dir] of [[left,l,1],[right,r,rightDirection]]){
      if(z===undefined){input.contacts.delete(s.key);continue;}
      const previous=input.contacts.get(s.key);
      const data={velocity:[0,0,0],normal:[0,0,-dir],depth};
      const hit={target:{radius:.06},data,continuing:!!previous};
      hit.pressure=handPressure({...s,point:[0,0,z*dir]},hit,previous,now);
      input.contacts.set(s.key,hit);
    }
    input.push=combinedPressure(input.contacts.values());
    tick(now);
    return input.push;
  }
  return {...r,frame};
}

test('one pulse per push across pauses, a finger-to-palm gap and withdrawal',()=>{
  const {frame,log}=pressureRig();
  frame(0,0);frame(16,.025);
  assert.equal(frame(32,.04),undefined);
  assert.deepEqual(log,[['left',.22,20]]);
  assert.ok(frame(48,.045));
  frame(64,.06);
  assert.equal(frame(80,.068,undefined,0),undefined);
  assert.ok(frame(96,.078));
  for(let i=0;i<40;i++)frame(112+i*16,.078+Math.floor(i/2)*.001);
  assert.deepEqual(log,[['left',.22,20],['left',.34,26]]);
  frame(752,.065);frame(768,.09);
  assert.equal(log.length,2);
  assert.ok(frame(784,.114));
  assert.deepEqual(log.slice(2),[['left',.34,26]]);
});

test('opposed pressure buzzes only a net contributor, aligned pushes buzz both once',()=>{
  const {frame,log}=pressureRig();
  frame(0,0,0);frame(16,.03,.03);
  assert.equal(frame(32,.05,.05),undefined);
  assert.deepEqual(log,[['left',.22,20],['right',.22,20]]);
  assert.ok(frame(48,.065,.055)[2]>0);
  assert.deepEqual(log.slice(2),[['left',.34,26]]);
  assert.ok(frame(64,.072,.081)[2]<0);
  assert.deepEqual(log.slice(3),[['right',.34,26]]);
  const same=pressureRig(1);
  same.frame(0,0,0);same.frame(16,.03,.03);
  same.frame(32,.05,.05);same.frame(48,.075,.075);
  assert.deepEqual(same.log.slice(2),[['left',.34,26],['right',.34,26]]);
});

test('gripping wins over pressure and absent actuators stay optional during a push',()=>{
  const {frame,log,left,right,input,feedback}=pressureRig(1);
  right.key.gamepad={};
  frame(0,0,0);frame(16,.03,.03);
  input.owner={key:left.key,touch:false};
  frame(32,.05,.05);frame(48,.06,.06);
  assert.deepEqual(log,[['left',.22,20],['left',.46,34]]);
  assert.equal(feedback.requests,2);
  assert.equal(feedback.failures,0);
});

test('grip and touch use the owning pad, switching to a pair does not repeat either grip',()=>{
  const {input,log,left,right,tick,put}=rig();
  tick(0);assert.deepEqual(log,[]);
  input.owner={key:left.key,touch:false};put(right);
  tick(16);tick(32,[right,left]);
  assert.deepEqual(log,[['left',.46,34],['right',.22,20]]);
  input.owner=null;input.contacts.clear();
  input.pair={contacts:new Map([[left.key,{}],[right.key,{}]])};
  tick(48);tick(64);tick(90);
  input.pair.contacts.delete(right.key);tick(128);tick(164);
  assert.deepEqual(log,[['left',.46,34],['right',.22,20],['right',.46,34]]);
});

test('only tangential travel produces texture, with a travel minimum and a hard rate limit',()=>{
  const {feedback,input,log,right,tick,put}=rig();
  for(let n=0;n<90;n++){
    put(right,[.012,.54,0]);tick(10*n);
  }
  assert.equal(log.length,1);
  put(right,[.32,0,0]);
  for(let n=90;n<103;n++)tick(n*10);
  assert.equal(log.length,1);
  for(let n=103;n<193;n++)tick(n*10);
  assert.ok(log.length>=6&&log.length<=8);
  assert.ok(log.slice(1).every(([side,p,d])=>side==='right'&&p<.22&&d<=14));
  const count=feedback.requests;
  put(right,[1,0,0],0);
  for(let n=193;n<225;n++)tick(n*10);
  input.contacts.clear();tick(2250);
  assert.equal(feedback.requests,count);
});

test('no repeated buzzing from sub-millimetre tremor or a fresh gamepad wrapper every frame',()=>{
  const {left,log,put,tick}=rig();
  for(let i=0;i<144;i++){
    left.key.gamepad={...left.key.gamepad};
    put(left,[i%2 ? .12 : -.12,0,0]);tick(i*14);
  }
  assert.deepEqual(log,[['left',.22,20]]);
});

test('releasing a wrist onto the same arm does not sound like a second touch',()=>{
  const {input,left,tick,put,log}=rig();
  input.owner={key:left.key,touch:false};
  tick(0);tick(128);
  input.owner=null;put(left);tick(144);tick(160);
  assert.deepEqual(log,[['left',.46,34]]);
  input.contacts.clear();tick(176);
  put(left);tick(192);
  assert.deepEqual(log.at(-1),['left',.22,20]);
});

test('late haptic failure is counted once, unless the effect was superseded or cancelled',async()=>{
  for(const mode of ['active','superseded','lost']){
    const {feedback,input,left,tick,put}=rig();
    let reject;
    left.key.gamepad={get vibrationActuator(){throw Error('unavailable');},
      hapticActuators:[{pulse:(p,d)=>d===20?new Promise((_,no)=>{reject=no;}):true}]};
    put(left);tick(0);tick(32);
    assert.equal(feedback.requests,1);
    if(mode==='lost')feedback.remove(left.key);
    if(mode==='superseded'){input.owner={key:left.key,touch:false};tick(48);}
    reject(Error('late denial'));await Promise.resolve();
    assert.equal(feedback.failures,Number(mode==='active'));
  }
});

test('bare hands, hover, room tools and missing actuators produce no pulses',()=>{
  const {feedback,input,log,left,right,tick,put}=rig();
  left.key.hand=new Map();left.controller=false;
  right.key.gamepad={};
  put(left);put(right);tick(0);
  assert.deepEqual(log,[]);assert.equal(feedback.requests,0);
  input.contacts.clear();input.owner={key:left.key,touch:true};
  tick(40);assert.equal(feedback.available,false);
});

test('support dual-rumble and cancel an in-flight effect on every loss path',()=>{
  for(const loss of ['removed','blur','not ready','blocked','disconnected','hidden']){
    const {feedback,input,log,left,tick,put}=rig();
    left.key.gamepad={vibrationActuator:{effects:['dual-rumble'],
      playEffect:(mode,p)=>{log.push([mode,p]);return Promise.resolve('complete');},
      reset:()=>{log.push('stop');return Promise.reject(Error('device gone'));}}};
    put(left);tick(0);
    assert.equal(log[0][0],'dual-rumble');assert.equal(log[0][1].duration,20);
    assert.ok(log[0][1].strongMagnitude>0&&log[0][1].weakMagnitude<.5);
    if(loss==='removed')feedback.remove(left.key);
    if(loss==='blur')feedback.clear();
    if(loss==='not ready'){left.ready=false;tick(4);}
    if(loss==='blocked'){input.blocked.add(left.key);tick(4);}
    if(loss==='disconnected'){left.key.gamepad.connected=false;tick(4);}
    if(loss==='hidden')tick(4,[]);
    assert.equal(log[1],'stop');feedback.clear();assert.equal(log.length,2);
  }
});

test('denied or broken haptics never abort input and can fall back on a later event',async()=>{
  for(const failure of ['reject','throw','false']){
    const {feedback,input,log,left,tick,put}=rig();
    left.key.gamepad={hapticActuators:[{pulse(){
      if(failure==='reject')return Promise.reject(Error('unsupported'));
      if(failure==='throw')throw Error('unavailable');
      return Promise.resolve(false);
    }}],vibrationActuator:{playEffect:mode=>log.push(mode)}};
    put(left);tick(0);await Promise.resolve();
    assert.equal(feedback.failures,1);
    input.contacts.clear();input.owner={key:left.key,touch:false};
    tick(30);tick(42);
    assert.deepEqual(log,['dual-rumble']);
    feedback.clear();assert.equal(feedback.devices.size,0);
  }
});
