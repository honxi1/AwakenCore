// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '@awaken-core/pose-solver/scene';
import {createEmbodiedPerformance} from '@awaken-core/pose-solver/interaction';
import {initial,supportInputs} from '../../examples/research/support-cases.mjs';

// The visitor's left hand may be on the actor's right. Let the remaining
// contact end on the ground, then use non-bearing fingertip contacts.
function recover({cross=false,segment='UpperArm',condition='withdraw'}={}){
  const solve=createScene(),init=solve(initial),role=createEmbodiedPerformance(init);
  let ticket,frame,incident;
  function step(input,tracking){
    const q=role.prepare(input,{tracking}),result=solve(q);
    assert.ok(result.frame,result.error);
    const beat=role.step(q,result,{tracking});
    frame=result.frame;
    const shown=role.present({pose:frame.pose,weights:{}}).pose;
    const moving=['left','right'].filter(k=>Math.hypot(
      ...shown[k+'Hand'].map((x,i)=>x-frame.pose[k+'Hand'][i]))>.0001);
    return {beat,moving,state:frame.state};
  }
  for(const s of supportInputs(init.frame.pose,{condition,options:{cross,segment}})){
    if(s.phase==='hold'&&!ticket){
      ticket=role.begin();
      assert.ok(role.accept(ticket,{text:'',intent:{target:'self',goal:'stay',expression:'open'}}));
    }
    const {beat}=step(s.input,s.tracking);
    if(beat.edge==='recovered'){incident=beat.feedback.event;break;}
  }
  assert.ok(incident?.recovered);
  function tick(site,bone,commands=[],dt=1/72){
    const q={v:1,op:'step',dt,commands};
    if(site)q.surfaces={right:[{site,point:[...frame.pose[bone]],link:8,face:'tip',normal:[0,0,1],depth:.004}]};
    const r=step(q);
    assert.equal(r.beat.feedback.now.count,0);
    return r;
  }
  return {tick,side:incident.affected,role};
}

test('leg contact leaves the affected arm free and the opposite hand does not substitute',()=>{
  for(const cross of [false,true]){
    const a=recover({cross}),k=cross?'right':'left';
    assert.equal(a.side,k);
    for(const [site,bone] of [['Foot','Ankle'],['Thigh','Hip'],['Calf','Knee']])
      assert.deepEqual(a.tick(k+site,k+bone).moving,[k]);
    assert.deepEqual(a.tick(k+'Hand',k+'Hand').moving,[]);
    assert.deepEqual(a.tick().moving,[]);
    a.role.close();
  }
});

test('a new arm or shoulder contact owns the transition into a gesture',()=>{
  for(const [site,bone] of [['leftUpperArm','leftShoulder'],['leftForearm','leftElbow'],
      ['leftWrist','leftHand'],['shoulders','leftShoulder']]){
    const a=recover();
    let r;
    for(let i=0;i<65;i++){r=a.tick();if(r.state==='idle')break;}
    assert.equal(r.state,'idle');
    assert.deepEqual(a.tick(null,null,[['gesture','wave']]).moving,['left']);
    assert.deepEqual(a.tick(site,bone).moving,[]);
    assert.deepEqual(a.tick().moving,[]);
    a.role.close();
  }
});

test('bilateral or unlocalized losses keep both free arms and respect the shoulder span',()=>{
  for(const options of [{condition:'drop'},{segment:'hips'}]){
    const a=recover(options);
    assert.equal(a.side,options.segment?null:'both');
    assert.deepEqual(a.tick().moving,['left','right']);
    assert.deepEqual(a.tick('shoulders','rightShoulder').moving,[]);
    a.role.close();
  }
});

test('explicit shoulder touches retire a fading arm while hovering or touching a knee leaves it free',()=>{
  for(const cross of [false,true]){
    const a=recover({cross}),k=a.side;
    let r;
    for(let i=0;i<65;i++){r=a.tick();if(r.state==='idle')break;}
    assert.equal(r.state,'idle');
    a.role.begin();
    const command=(...c)=>a.tick(null,null,[c]).moving;
    assert.deepEqual(command('notice',k+'Shoulder'),[k]);
    assert.deepEqual(command('touch',k+'Knee'),[k]);
    assert.deepEqual(command('touch',cross?'leftShoulder':'rightShoulder'),[k]);
    assert.deepEqual(command('touch',k+'Shoulder'),[]);
    assert.deepEqual(a.tick().moving,[]);
    a.role.close();
  }
});

test('a contact at zero amplitude can retire an arm before any rotation is visible',()=>{
  for(const [site,point] of [['shoulders','leftShoulder'],['leftUpperArm','leftElbow'],['leftFoot','leftAnkle']]){
    const a=recover();
    assert.deepEqual(a.tick(site,point,[],0).moving,[]);
    const expected=site==='leftFoot'?['left']:[];
    for(let i=0;i<8;i++)assert.deepEqual(a.tick().moving,expected,site);
    a.role.close();
  }
});
