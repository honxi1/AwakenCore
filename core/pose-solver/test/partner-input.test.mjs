import test from 'node:test';
import assert from 'node:assert/strict';
import {createPartnerInput,applyAvoidance,Avoidance,Invitation} from '../src/interaction/partner-input.mjs';
import {createScene} from '../src/scene/index.mjs';

function setup(){
  const a=new Avoidance();
  let now=0;
  const tick=(x,body=0,options={},blocked=false)=>{
    a.step({now:now+=40,scale:100,fear:true,aversion:true,pointer:[x,0],...options},[body,0],.04,blocked);
    return a.phase;
  };
  return {a,tick};
}

test('no flight from a parked pointer, a tiny tremor, zoom or retreat',()=>{
  const {a,tick}=setup();
  for(let n=0;n<90;n++)assert.equal(tick(0,70-n),'');
  for(let n=0;n<40;n++)assert.equal(tick(n%2,20),'');
  for(let n=0;n<40;n++)assert.equal(tick(-n,20),'');
  assert.equal(tick(0,20,{scale:200}),'');
  assert.equal(a.evade,0);
});

test('single approach moves away, brakes at an edge and cannot build into a chase',()=>{
  for(const sign of [-1,1]){
    const {a,tick}=setup();
    for(let n=56;n>=0;n-=4){
      tick(sign*n);
      assert.notEqual(a.phase,'run');
      if(a.evade)assert.equal(Math.sign(a.evade),-sign);
      if(n===40)assert.equal(a.phase,'dodge');
    }
    for(let n=0;n<80;n++)tick(0);
    assert.equal(a.phase,'');
    tick(sign*60);
    assert.equal(tick(sign*40,0,{walkRoom:[0,0]}),'corner');
    assert.equal(Math.abs(a.evade),0);
  }
});

test('continued pursuit runs, aversion is optional and decays after a pause',()=>{
  for(const aversion of [false,true]){
    const {a,tick}=setup();
    for(let n=0;n<28;n++)tick(-38+n*4,n*4,{aversion});
    assert.equal(a.phase,'run');
    assert.ok(a.evade>1);
    assert.equal(a.disgust>.5,aversion);
    for(let n=0;n<120;n++)tick(70,108,{aversion});
    assert.equal(a.phase,'');
    assert.equal(a.pressure,0);
  }
});

test('press, menu, or switching off immediately drops movement and expression',()=>{
  for(const [opts,blocked] of [[{},true],[{pointer:null},false],[{fear:false},false]]){
    const {a,tick}=setup();
    for(let n=0;n<28;n++)tick(-38+n*4,n*4);
    assert.ok(a.disgust>.5);
    assert.equal(tick(71,108,opts,blocked),'');
    assert.equal(a.disgust+a.evade,0);
    assert.equal(tick(0),'');
  }
});

function fixture() {
  const invitation=new Invitation();
  const scene={canOffer:true,attention:{visible:true,partner:{}}};
  const interaction={active:false,hover:null};
  const input={invite:true,proactive:true,events:[]};
  function step(now, commands=[]) {
    const partner=invitation.step({...input,now},interaction,scene,commands,false);
    return {commands,partner};
  }
  return {scene,interaction,input,step};
}

test('one quiet invitation, no force, no retry until a real contact', () => {
  const {scene,step}=fixture();
  scene.attention.partner.initiative='quiet';
  assert.deepEqual(step(30100).commands,[['offer',null]]);
  assert.equal(step(49000).partner.take,false);
  assert.deepEqual(step(89000).commands,[]);
  const touch=step(91000,[['grab','rightHand']]);
  assert.deepEqual(touch.commands,[['grab','rightHand'],['interact',false]]);
  assert.equal(touch.partner.take,false);
  assert.deepEqual(step(121200).commands,[['offer','rightHand']]);
});

test('hover asks once, waits for a visible face and shares the quiet cooldown', () => {
  const {scene,interaction,step}=fixture();
  interaction.hover='rightHand';
  step(10);
  assert.deepEqual(step(1109).commands,[]);
  scene.attention.visible=false;
  assert.deepEqual(step(1200).commands,[]);
  scene.attention.visible=true;
  assert.deepEqual(step(1300).commands,[['offer','rightHand']]);
  assert.deepEqual(step(18000).commands,[]);
  interaction.hover=null;
  scene.attention.partner.initiative='quiet';
  assert.deepEqual(step(30100).commands,[]);
});

test('forearm near a wrist cannot offer a hand or seed a preferred hand',()=>{
  const {interaction,step,scene}=fixture();
  interaction.surface={zone:'forearm'};interaction.hover='rightHand';
  step(0);
  assert.deepEqual(step(1230).commands,[]);
  interaction.press={zone:'forearm'};
  step(1500,[['grab','rightHand']]);
  interaction.hover=null;interaction.press=null;
  scene.attention.partner.initiative='quiet';
  assert.deepEqual(step(32000).commands,[['offer',null]]);
});

test('manual invitation survives opt-out, hidden pet cancels and never grabs', () => {
  const {input,scene,step}=fixture();
  scene.attention.partner.initiative='quiet';
  step(30000);
  scene.offer={phase:'wait'};
  input.proactive=false;
  assert.deepEqual(step(32000).commands,[['cancelOffer']]);
  scene.offer=null;
  input.action='offer';
  assert.deepEqual(step(40000).commands,[['offer','leftHand']]);
  input.action='';
  scene.offer={phase:'wait'};
  assert.deepEqual(step(41000).commands,[]);
  input.events=[{type:'suspend'}];
  assert.deepEqual(step(42000).commands,[['interact',false],['cancelOffer']]);
});

test('interaction or a blocked reach takes priority over a simultaneous quiet signal', () => {
  const {scene,interaction,step}=fixture();
  scene.attention.partner.initiative='quiet';
  interaction.active=true;
  assert.deepEqual(step(32000).commands,[]);
  interaction.active=false;
  scene.canOffer=false;
  assert.deepEqual(step(32100).commands,[]);
  scene.canOffer=true;
  assert.deepEqual(step(32200,[['touch','head']]).commands,[['touch','head'],['interact',false]]);
});

function actor(){
  const run=createScene(),control=createPartnerInput({hoverMs:750});
  let scene=run({v:1,op:'init',trial:true,idleSeed:42,hoverReach:false});
  const dt=.04;
  return (now,opts={})=>{
    const commands=opts.commands??[];
    const out=control.step({scene,dt,now,commands,bearing:0,invite:true,proactive:true,...opts});
    scene=run({v:1,op:'step',dt,commands,observer:[0,1.6,3.6],view:[0,0,0],
      partner:out.partner,restYaw:out.restYaw});
    assert.ok(scene.frame,scene.error);
    return {scene,commands,...out};
  };
}

test('a busy dialogue cannot bank hover time, consume initiative or duplicate commands',()=>{
  const tick=actor(),interaction={hover:'leftHand',surface:{zone:'palm'}};
  const partner={enabled:true,busy:true,take:true};
  const a=tick(0,{interaction,partner,commands:[['notice','leftHand']]});
  assert.ok(a.partner.busy && !a.partner.take);
  partner.busy=false;
  partner.take=false;
  const b=tick(900,{interaction,partner});
  assert.equal(b.partner.take,false);
  assert.equal(b.scene.offer,null);
  assert.equal(tick(1649,{interaction,partner}).scene.offer,null);
  const offer=tick(1650,{interaction,partner});
  assert.deepEqual(offer.commands,[['offer','leftHand']]);
  assert.equal(offer.scene.frame.state,'offer');
  assert.equal(offer.scene.frame.grip,null);
  assert.deepEqual(tick(1720,{commands:[['grab','leftHand'],['interact',false]]}).commands,
    [['grab','leftHand'],['interact',false]]);
  assert.deepEqual(actor()(0,{action:'wave',commands:[['gesture','wave']]}).commands,[['gesture','wave']]);
  assert.equal(actor()(0,{action:'nod'}).scene.frame.state,'nod');
  assert.deepEqual(actor()(0,{action:'offer',commands:[['offer','rightHand']]}).commands,[['offer','rightHand']]);
});

test('throttled browser frames preserve approach and leave clears the last sample',()=>{
  const tick=actor();
  const approach=(t,x,events=[])=>tick(t,{events,dt:.04,scale:100,fear:true,pointer:[x,0],center:[0,0]});
  assert.equal(approach(72000,70).avoidance.phase,'');
  assert.equal(approach(73000,46).avoidance.phase,'dodge');
  assert.equal(approach(74000,32,[{type:'leave'}]).avoidance.phase,'');
  assert.equal(approach(75000,24,[{type:'cancel'}]).avoidance.phase,'');
  assert.equal(approach(76000,12).avoidance.phase,'');
});

test('pursuit steps are replayable as data and yield to the next grip',()=>{
  const tick=actor();
  const input={fear:true,aversion:true,scale:100,walkRoom:[2,2]};
  let last;
  for(let k=0;k<28;k++){
    last=tick(k*40,{...input,pointer:[k*4-38,0],center:[k*4,0]});
  }
  assert.equal(last.avoidance.phase,'run');
  assert.ok(last.scene.frame.position[0]>.45 && last.scene.frame.steps>0);
  const saved=JSON.parse(JSON.stringify(last.avoidance));
  const pose=last.scene.frame.pose;
  const apply=s=>applyAvoidance({pose,weights:{}},s);
  assert.deepEqual(apply(saved),apply(last.avoidance));
  assert.ok(apply(saved).weights.BRW_Angry>.1);
  const held=tick(1120,{...input,commands:[['grab','rightHand']],pointer:[74,0],center:[112,0]});
  assert.equal(held.scene.frame.grip.part,'rightHand');
  assert.equal(held.avoidance.phase,'');
  assert.equal(held.partner.evade,undefined);
});

test('scene validates room and seed before changing a healthy actor',()=>{
  const scene=createScene();
  scene({v:1,op:'init',trial:true,idleSeed:0});
  const tick={v:1,op:'step',dt:.1};
  scene(tick);
  for(const idleSeed of [1.5,-1,2**32,null,'1']){
    assert.equal(scene({v:1,op:'init',trial:true,idleSeed}).error,'invalid_request');
  }
  assert.equal(scene({v:1,op:'init',idleSeed:0}).error,'invalid_request');
  for(const walkRoom of [[0],[0,-1],null,[0,Infinity],[,0]]){
    const partner={enabled:true,busy:false,take:true,walkRoom};
    assert.equal(scene({...tick,partner}).error,'invalid_request');
  }
  assert.ok(Math.abs(scene(tick).clock-.2)<1e-9);
});
