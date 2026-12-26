import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '@awaken-core/pose-solver/scene';
import {createTransitionStream} from '@awaken-core/pose-solver/research';

function fixture(options={}){
  const scene=createScene();
  const init={v:1,op:'init',trial:true,idleSeed:42,hoverReach:false,...options};
  const initial=scene(init);
  const stream=createTransitionStream({episode:'lift-A',engine:'test',init,initial,video:'side.mp4'});
  function step(commands=[],dt=1/30,tag){
    const input={v:1,op:'step',dt,commands,capture:true};
    return stream.step(input,scene(input),tag);
  }
  return {scene,init,initial,stream,step};
}

test('records actual scene packets and video indices without inventing a new physics tick',()=>{
  const {step}=fixture();
  const rows=[step([['grab','leftHand']],0,{videoFrame:0,mark:'grab'}),
    step([['move',[.5,1,0]]],1/240),step([],1/240),step([],1/60,{videoFrame:2})];
  const jsonl=rows.map(row=>JSON.stringify(row)).join('\n');
  assert.deepEqual(jsonl.split('\n').map(line=>JSON.parse(line)),rows);
  assert.deepEqual(rows.map(r=>r.physicsSteps),[0,0,1,2]);
  assert.deepEqual(rows.map(r=>r.video?.frame??null),[0,null,null,2]);
  assert.equal(rows[0].video.id,'side.mp4');
  assert.equal(rows[0].mark,'grab');
  const replay=createScene();
  assert.equal(replay(rows[0].init).clock,0);
  assert.equal(rows[0].after.grip.part,'leftHand');
  assert.deepEqual(rows[1].input.commands,[['move',[.5,1,0]]]);
  assert.deepEqual(rows[1].after.grip.target,[.5,1,0]);
  for(const [index,row] of rows.entries()){
    assert.equal(row.schema,'awaken-transition/v1');
    assert.equal(row.index,index);
    assert.equal(row.episode,'lift-A');
    assert.equal(row.source,'simulation');
    assert.equal(row.humanLabel,false);
    assert.equal(row.review,'pending');
    const result=replay(row.input);
    assert.equal(result.samples.length,row.physicsSteps);
    assert.deepEqual(result.frame.pose.leftHand,row.after.pose.leftHand);
    if(index)assert.deepEqual(row.before,rows[index-1].after);
    if(index<3)assert.equal(row.jointVelocity,null);
  }
  const r=rows.at(-1);
  assert.equal(r.time,.025);
  assert.equal(r.after.clock,.025);
  assert.ok(Math.abs(r.after.poseTime-1/60)<1e-12);
  const dx=r.after.pose.leftHand[0]-r.before.pose.leftHand[0];
  assert.equal(r.jointVelocity.leftHand[0],dx/(r.after.poseTime-r.before.poseTime));
});

test('mask uses the prior frame, preserving multiple pins, rope length and independent grip',()=>{
  const {step}=fixture();
  const pins=step([['pin','leftHand',[.25,1,0]],['pin','rightHand',[-.25,1,0],{rope:.1}]]);
  assert.ok(pins.actionMask.freeParts.includes('leftHand'));
  assert.equal(pins.actionMask.unpinAll,false);
  assert.deepEqual(pins.after.anchors.map(a=>a.rope),[0,.1]);
  const hold=step([['grab','hips']]);
  assert.deepEqual(hold.actionMask.unpin,['leftHand','rightHand']);
  assert.ok(!hold.actionMask.freeParts.includes('leftHand'));
  assert.ok(hold.actionMask.freeParts.includes('hips'));
  assert.equal(hold.actionMask.move,false);
  assert.equal(hold.after.grip.part,'hips');
  const release=step([['release',false],['unpin','leftHand']]);
  assert.equal(release.actionMask.move,true);
  assert.equal(release.actionMask.release,true);
  assert.equal(release.actionMask.lift,null);
  assert.deepEqual(release.actionMask.grab,[]);
  assert.deepEqual(release.after.anchors.map(a=>a.part),['rightHand']);
  assert.deepEqual(step([['unpinAll']]).after.anchors,[]);
});

test('support distinguishes model weights, near-floor estimates and a suspended body',()=>{
  const {step}=fixture();
  const hold=step([['grab','hips']]);
  assert.ok(hold.before.support.left.footNearFloorEstimate);
  assert.equal(hold.before.support.left.handSupport,0);
  assert.equal(hold.before.support.left.handBrace,0);
  const lift=step([['lift','hips',[0,0,0]]]);
  assert.equal(lift.actionMask.lift,'hips');
  for(let n=1;n<=20;n++)step([['move',[0,.93+.05*n,0]]]);
  const high=step();
  assert.equal(high.after.state,'suspended');
  assert.equal(high.after.support.airborne,true);
  for(const side of ['left','right']){
    assert.equal(high.after.support[side].footNearFloorEstimate,false);
    assert.equal(high.after.support[side].handSupport,null);
  }
  assert.doesNotMatch(JSON.stringify(high),/force|impulse|torque/i);
});

test('detaches metadata, inputs and outputs, preserving only public scene data',()=>{
  const {scene,initial,init,stream}=fixture();
  const mesh={};mesh.owner=mesh;
  initial.frame.pose.head[1]=99;
  init.idleSeed=7;
  const input={dt:.05,commands:[['grab','leftHand'],['move',[.35,.96,.14]]],
    partner:{enabled:true,busy:false,take:false,walkRoom:[.2,.3],mesh},mesh};
  const result=scene({v:1,op:'step',...input});
  result.frame.pose.mesh=mesh;
  const row=stream.step(input,result);
  assert.equal(row.init.idleSeed,42);
  assert.ok(row.before.pose.head[1]<2);
  assert.deepEqual(row.input.partner.walkRoom,[.2,.3]);
  assert.doesNotMatch(JSON.stringify(row),/mesh/);
  const saved=structuredClone(row.after);
  result.frame.pose.head[1]=99;
  input.commands[1][1][0]=99;
  assert.equal(row.input.commands[1][1][0],.35);
  assert.deepEqual(row.after,saved);
  row.after.grip.target[0]=99;
  row.init.idleSeed=8;
  const next=stream.step({dt:.01},scene({v:1,op:'step',dt:.01}));
  assert.deepEqual(next.before,saved);
  assert.equal(next.init.idleSeed,42);
  assert.equal(next.input.capture,false);
});

test('invalid packets cannot advance the stream or corrupt frame correspondence',()=>{
  const {scene,stream,step}=fixture();
  step([],1/60,{videoFrame:4});
  const input={v:1,op:'step',dt:1/60};
  const reply=scene(input);
  assert.throws(()=>stream.step(input,reply,{videoFrame:3}),/video frame/);
  assert.throws(()=>stream.step(input,reply,{videoFrame:4.5}),/video frame/);
  assert.throws(()=>stream.step(input,{...reply,clock:reply.clock-1/240}),/clock/);
  assert.throws(()=>stream.step(input,{...reply,samples:[]}),/sample count/);
  assert.throws(()=>stream.step({...input,dt:NaN},reply),/request/);
  assert.throws(()=>stream.step(input,{v:1,error:'invalid_request'}),/observation/);
  const bad=structuredClone(reply);
  bad.frame.pose.head[2]=Infinity;
  assert.throws(()=>stream.step(input,bad),/observation/);
  const valid=stream.step(input,reply,{videoFrame:5});
  assert.equal(valid.index,1);
  assert.equal(valid.time,1/30);
  assert.equal(valid.video.frame,5);
});

test('eligibility follows the actor configuration and video frames require a source',()=>{
  const scene=createScene(),init={trial:false},initial=scene({v:1,op:'init',...init});
  const stream=createTransitionStream({episode:'plain',engine:'test',init,initial});
  const reply=scene({v:1,op:'step',dt:0});
  assert.throws(()=>stream.step({dt:0},reply,{videoFrame:0}),/video frame/);
  const row=stream.step({dt:0},reply);
  assert.ok(!row.actionMask.grab.includes('leftAnkle'));
  assert.ok(row.actionMask.grab.includes('rightHand'));
  assert.equal(row.video,null);
  assert.equal(row.index,0);
});
