import test from 'node:test';
import assert from 'node:assert/strict';
import {resistMotion} from '../src/performance/resist-motion.mjs';

const span=(v,w)=>Math.hypot(...v.map((x,j)=>x-w[j]));
const sides=['left','right'];
function sample(part='leftHand',airborne=false){
  const y=airborne?1.73:.93;
  const pose={hips:[0,y,0],neck:[0,y+.52,0],head:[0,y+.66,0],held:part,
    rigid:{part,airborne},ragdoll:airborne?1:0};
  for(const s of sides){
    const k=s==='left'?1:-1;
    pose[s+'Shoulder']=[.19*k,y+.42,0];
    pose[s+'Elbow']=[.265*k,y+.20,-.03];
    pose[s+'Hand']=[.28*k,y,.08];
    pose[s+'Hip']=[.096*k,y,0];
    pose[s+'Knee']=[.11*k,y-.39,.10];
    pose[s+'Ankle']=[.11*k,y-.848,0];
    pose[s+'Toe']=[.125*k,y-.893,.15];
  }
  const frame={pose,state:airborne?'suspended':'locked',grip:{part},velocity:[0,0,0]};
  const effort={age:.36,weight:.82,strain:.85,side:part.startsWith('right')?-1:1,part,airborne};
  return {pose,frame,effort,step:(age=effort.age)=>resistMotion(pose,frame,{...effort,age})};
}

test('free arm resists in torso coordinates, while the grip and both feet stay put',()=>{
  for(const part of ['leftHand','rightShoulder','leftElbow']){
    const {pose,frame,effort,step}=sample(part);
    for(const state of ['hold','walk','locked']){
      frame.state=state;
      const save=structuredClone(pose);
      const out=step(),held=effort.side>0?'left':'right',free=held==='left'?'right':'left';
      assert.ok(span(out[free+'Hand'],pose[free+'Hand'])>.14);
      assert.equal(out[held+'Hand'],pose[held+'Hand']);
      assert.equal(out[held+'Elbow'],pose[held+'Elbow']);
      for(const s of sides)for(const key of ['Hip','Knee','Ankle','Toe'])
        assert.equal(out[s+key],pose[s+key]);
      const turn=([x,y,z])=>[z+3,y,-x-5];
      const turned=Object.fromEntries(Object.entries(pose).map(([k,v])=>[k,Array.isArray(v)?turn(v):v]));
      const q=resistMotion(turned,{...frame,pose:turned},effort);
      assert.ok(span(turn(out[free+'Hand']),q[free+'Hand'])<1e-9);
      assert.deepEqual(pose,save);
    }
  }
});

test('a suspended body tucks one knee then the other and preserves the SDK reach',()=>{
  const {pose,step}=sample('leftHand',true);
  pose.reflex='reach';pose.freeHand='rightHand';
  const first=step(.31),second=step(.66);
  assert.ok(first.rightKnee[2]-pose.rightKnee[2]>.06);
  assert.ok(second.leftKnee[2]-pose.leftKnee[2]>.04);
  assert.equal(first.leftKnee,pose.leftKnee);
  for(const q of [first,second]){
    for(const k of ['leftElbow','rightElbow','leftHand','rightHand','hips','head'])
      assert.equal(q[k],pose[k]);
  }
});

test('an airborne release can only unwind existing motion, never override landing or a brace',()=>{
  const {pose,frame,effort}=sample('leftHand',true);
  frame.state='landing';
  frame.grip=null;
  pose.held=null;
  pose.reflex='land';
  effort.releasing=true;
  assert.equal(resistMotion(pose,frame,effort),pose);
  effort.carrying=true;
  const easing=resistMotion(pose,frame,effort);
  assert.ok(span(easing.rightAnkle,pose.rightAnkle)>.025);
  pose.reflex='brace';
  assert.equal(resistMotion(pose,frame,effort),pose);
  pose.reflex='land';
  pose.leftAnkle[1]=.08;
  assert.deepEqual(resistMotion(pose,frame,effort),pose);
});

test('pin and measured segment lengths survive several attempts at every lift site',()=>{
  for(const part of ['hips',...sides.flatMap(s=>['Hand','Elbow','Shoulder','Knee','Ankle'].map(k=>s+k))]){
    const {pose,step}=sample(part,true);
    const save=structuredClone(pose);
    let prior=pose;
    for(let i=0;i<=180;i++){
      const p=step(i/30);
      assert.equal(p[part],pose[part]);
      for(const s of sides){
        for(const [a,b] of [['Hip','Knee'],['Knee','Ankle'],['Ankle','Toe'],['Shoulder','Elbow'],['Elbow','Hand']]){
          const len=q=>span(q[s+a],q[s+b]);
          assert.ok(Math.abs(len(p)-len(pose))<1e-9);
          assert.ok(span(p[s+b],prior[s+b])<.085);
        }
        if(part===s+'Knee'||part===s+'Ankle'){
          assert.equal(p[s+'Knee'],pose[s+'Knee']);
          assert.equal(p[s+'Ankle'],pose[s+'Ankle']);
        }
      }
      prior=p;
    }
    assert.deepEqual(pose,save);
  }
});

test('ground proximity, a fast descent, brace, release and recovery retain physical priority',()=>{
  for(const flags of [{brace:.5},{support:1},{rightSupport:.02},{leftBrace:1},{reflex:'land'},{reflex:'brace'}]){
    const {pose,step}=sample('hips',true);
    Object.assign(pose,flags);
    assert.equal(step(),pose);
  }
  const {pose,frame,effort,step}=sample('hips',true);
  frame.velocity[1]=-3;
  assert.deepEqual(step(),pose);
  frame.velocity[1]=0;
  pose.leftAnkle[1]=.11;
  assert.deepEqual(step(),pose);
  frame.grip=null;
  assert.equal(step(),pose);
  effort.releasing=true;
  frame.state='landing';
  assert.equal(step(),pose);
  const ground=sample();
  ground.effort.releasing=true;
  ground.frame.state='landing';
  ground.pose.held=ground.frame.grip=null;
  assert.ok(span(ground.step().rightHand,ground.pose.rightHand)>.1);
  ground.frame.recovery={};
  assert.equal(ground.step(),ground.pose);
  ground.frame.recovery=null;
  ground.pose.rightAnkle[1]=.14;
  assert.equal(ground.step(),ground.pose);
});
