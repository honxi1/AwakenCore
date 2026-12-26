import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../src/scene/index.mjs';

// Reproducible inputs, no video, SDK, research worktree or custom loader.
function session() {
  const run=createScene();
  run({v:1,op:'init',trial:true,hoverReach:false,idleSeed:42});
  return (gait,commands=[],dt=1/60)=>run({v:1,op:'step',gait,commands,dt});
}

function walk(mode,speed,side='leftHand',end=510) {
  const step=session(), frames=[];
  let origin;
  for(let i=0;i<=end+110;i++) {
    const gait=typeof mode==='function'?mode(i):mode;
    const commands=i===30?[['grab',side]]:i>30 && i<=end?
      [['move',[origin[0],origin[1],origin[2]+speed*(i-30)/60]]]:
      i===end+1?[['release',false]]:[];
    const {frame,falls}=step(gait,commands);
    assert.equal(falls,0);
    if(i===30) origin=frame.grip.target;
    if(i>=30 && i<=end) assert.equal(frame.grip.part,side);
    frames.push(frame);
  }
  assert.equal(frames.at(-1).state,'idle');
  return frames;
}

test('invalid gait cannot apply a partial input, defaults preserve the old solver',()=>{
  const step=session();
  assert.equal(step('other',[['grab','leftHand']]).error,'invalid_request');
  assert.equal(step('A',[],0).clock,0);
  const old=walk(undefined,1,'leftHand',160);
  assert.deepEqual(walk('A',1,'leftHand',160),old);
});

for(const [hand,speed] of [['leftHand',1],['rightHand',.75]]){
  test('cooperative '+hand+' walk changes cadence and free arm, retains grip and settles',()=>{
    const [base,lower,full]=['A','B','C'].map(g=>walk(g,speed,hand));
    const free=hand==='leftHand'?'rightHand':'leftHand';
    const count=f=>f[490].steps-f[220].steps;
    assert.ok(count(lower)<count(base));
    assert.equal(count(full),count(lower));
    let arm=0,roll=0;
    for (let i=220;i<490;i++){
      assert.deepEqual(full[i].grip.target,base[i].grip.target);
      assert.equal(full[i].steps,lower[i].steps);
      const p=full[i].pose;
      arm=Math.max(arm,Math.abs(p[free][2]-lower[i].pose[free][2]));
      roll=Math.max(roll,Math.abs(p.gaitRoll??0));
      const delta=p.leftHip.map((x,j)=>x-p.rightHip[j]);
      assert.ok(Math.abs(Math.hypot(...delta)-.192)<.0001);
      assert.ok(Math.abs(delta[1]-.192*Math.sin(p.gaitRoll))<.0001);
    }
    assert.ok(arm>.02 && roll>.02);
    assert.equal(full.at(-1).pose.gaitYaw,undefined);
    assert.ok(full.at(-1).steps-full[510].steps<=3);
  });
}

test('omitting gait after C returns to A on the next step',()=>{
  const explicit=walk(i=>i<300?'C':'A',1,'leftHand',420);
  const omitted=walk(i=>i<300?'C':undefined,1,'leftHand',420);
  assert.ok(explicit.slice(240,300).some(f=>Math.abs(f.pose.gaitYaw)>.001));
  assert.deepEqual(omitted,explicit);
});

test('switches retain a continuous live grip, anchors and time',()=>{
  const frames=walk(i=>i<180?'A':i<340?'B':i<440?'C':'A',1);
  assert.equal(frames[175].pose.gaitYaw,undefined);
  assert.ok(Math.abs(frames[315].pose.gaitYaw)>.001);
  assert.equal(frames[505].pose.gaitYaw,undefined);
  for(const i of [180,340,440]){
    const a=frames[i-1],b=frames[i];
    assert.ok(b.time>a.time && b.steps>=a.steps);
    for (const key of ['leftAnkle','rightAnkle','hips','leftHand','rightHand'])
      assert.ok(Math.hypot(...b.pose[key].map((x,j)=>x-a.pose[key][j]))<.12);
  }
  const step=session();
  for(const mode of 'ABCBA'){
    const {frame}=step(mode,mode==='A' && !step.started?
      [['pin','leftHand',[.31,2,0]],['pin','rightHand',[-.31,2,0]]]:[]);
    step.started=true;
    assert.equal(frame.anchors.length,2);
    assert.equal(frame.pose.gaitRoll,undefined);
  }
});

test('short tug, hard reversal and touch stay on the original controller',()=>{
  const [a,b,c]=[session(),session(),session()];
  for(let i=0;i<245;i++){
    const z=i<120 ? (i-30)/60 : 1.5-(i-120)*.045;
    const cmds=i===2?[['touch','head']]:i===30?[['grab','leftHand']]:
      i>30&&i<160?[['move',[.30,.93,z]]]:i===160?[['release',false]]:[];
    const expected=a('A',cmds);
    assert.ok(expected.frame);
    assert.deepEqual(b('B',cmds),expected);
    assert.deepEqual(c('C',cmds),expected);
  }
});
