import {test} from 'node:test';
import assert from 'node:assert/strict';
import {IdleMotion} from '../src/performance/idle-motion.mjs';

function fixture(yaw=0) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const at = (x,y,z=0) => Object.freeze([x*c+z*s,y,z*c-x*s]);
  const pose = {yaw,hips:at(0,.93),spine:at(0,1.09),chest:at(0,1.32),
    neck:at(0,1.45),head:at(0,1.60),headYaw:yaw,headPitch:0,gaze:{x:.1,y:.1}};
  for (const [side,k] of [['left',1],['right',-1]]) {
    pose[side+'Hip'] = at(.096*k,.93);
    pose[side+'Knee'] = at(.112*k,.51,.10);
    pose[side+'Ankle'] = at(.112*k,.082);
    pose[side+'Toe'] = at(.126*k,.037,.15);
    pose[side+'Shoulder'] = at(.19*k,1.35);
    pose[side+'Elbow'] = at(.26*k,1.08,-.03);
    pose[side+'Hand'] = at(.30*k,.86,.09);
  }
  return {state:'idle',pose:Object.freeze(pose)};
}

const distance = (a,b) => Math.hypot(...a.map((v,i)=>v-b[i]));
function run(motion,frame,steps=120,dt=1/60) {
  let out;
  for(let i=0;i<steps;i++)out=motion.update(frame,dt,false);
  return out;
}

test('idle shifts weight on both sides with stationary soles and fixed segment lengths',()=>{
  const idle = new IdleMotion();
  const frame = fixture(), p = frame.pose;
  let left=0, right=0, previous=p, asymmetry=0;
  for(let i=0;i<900;i++){
    const q = idle.update(frame,1/60);
    left=Math.max(left,q.hips[0]);
    right=Math.min(right,q.hips[0]);
    asymmetry=Math.max(asymmetry,Math.abs(q.leftShoulder[1]-q.rightShoulder[1]));
    assert.equal(q.gaze,p.gaze);
    assert.equal(q.headYaw,p.headYaw);
    assert.ok(distance(q.hips,p.hips)<.018);
    assert.ok(distance(q.head,p.head)<.013);
    assert.ok(distance(q.leftHand,p.leftHand)<.026);
    assert.ok(distance(q.leftHand,previous.leftHand)<.0015);
    for(const side of ['left','right']){
      for(const name of ['Ankle','Toe'])assert.equal(q[side+name],p[side+name]);
      for(const [a,b] of [['Hip','Knee'],['Knee','Ankle'],['Shoulder','Elbow'],['Elbow','Hand']]){
        const length = pose => distance(pose[side+a],pose[side+b]);
        assert.ok(Math.abs(length(p)-length(q))<1e-10);
      }
    }
    previous=q;
  }
  assert.ok(left>.013 && right<-.013 && asymmetry>.004);
});

test('body-relative offsets match through a camera turn and 20/60 Hz presentation',()=>{
  const a=run(new IdleMotion(),fixture(),120,1/60);
  const b=run(new IdleMotion(),fixture(Math.PI/2),40,1/20);
  for(const [name,p] of Object.entries(a)){
    if(!Array.isArray(p))continue;
    assert.ok(distance([p[2],p[1],-p[0]],b[name])<1e-10,name);
  }
});

test('a straight leg has no extra reach and an approach settles without an instant cut',()=>{
  const frame=fixture(), idle=new IdleMotion();
  const pose={...frame.pose,leftKnee:[.104,.506,0]};
  const q=run(idle,{...frame,pose});
  assert.deepEqual(q.hips,pose.hips);
  assert.equal(q.leftKnee,pose.leftKnee);
  const before=run(idle,frame,1);
  const touched=idle.update(frame,1/60,true);
  assert.ok(distance(touched.hips,before.hips)<.001);
  for(let i=0;i<14;i++)idle.update(frame,1/60,true);
  assert.equal(idle.update(frame,1/60,true),frame.pose);
});

test('active bodies, withdrawing hands and grounded support pass through untouched',()=>{
  const frame=fixture(), idle=new IdleMotion();
  for(const stop of [
    {state:'walk'}, {state:'wave'}, {state:'landing'}, {recovery:{}}, {grip:{part:'hips'}},
    ...[{held:'head'}, {offer:{weight:.15}}, {invitation:{}}, {rightBrace:.4}, {seated:true},
      {support:.01}, {ragdoll:.01}, {rigid:{}}, {grasp:{side:'leftHand',weight:.25}}]
      .map(flags=>({pose:{...frame.pose,...flags}}))
  ]){
    run(idle,frame);
    const active={...frame,...stop};
    assert.equal(idle.update(active,1/60),active.pose);
    assert.deepEqual(idle.fingers(),{});
  }
});

test('curl factors are per finger, serializable and do not accumulate across samples',()=>{
  const idle=new IdleMotion(), frame=fixture();
  run(idle,frame);
  const rest=idle.fingers();
  assert.equal(Object.keys(rest).length,8);
  assert.deepEqual(JSON.parse(JSON.stringify(rest)),rest);
  assert.deepEqual(idle.fingers(),rest);
  assert.notEqual(rest.leftIndex,rest.leftLittle);
  for(const side of ['left','right']){
    const part=side+'Hand';
    const hold={state:'hold',grip:{part},pose:{...frame.pose,grasp:{side:part,weight:1}}};
    assert.equal(run(idle,hold,6),hold.pose);
    const curl=idle.fingers();
    assert.ok(Object.keys(curl).every(name=>name.startsWith(side)));
    assert.ok(curl[side+'Index']>curl[side+'Little'] && curl[side+'Little']>1);
    run(idle,hold,58);
    assert.deepEqual(idle.fingers(),{});
    run(idle,{...hold,grip:{part,rigid:true}},12);
    assert.deepEqual(idle.fingers(),{});
  }
});
