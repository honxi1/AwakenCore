import test from 'node:test';
import assert from 'node:assert/strict';
import {protestMotion,protestDuration} from '../src/performance/protest-motion.mjs';

const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
const sides=['left','right'];

function standing(yaw=0){
  const p={yaw,headYaw:yaw,headPitch:0,roll:0,gaze:{x:0,y:0,blink:0}};
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const point=(x,y,z)=>[c*x+s*z,y,c*z-s*x];
  for(const [joint,height] of [['hips',.93],['spine',1.09],['chest',1.32],['neck',1.45],['head',1.6]])
    p[joint]=point(0,height,0);
  for(const [name,k] of [['left',1],['right',-1]]){
    p[name+'Shoulder']=point(.19*k,1.35,0);
    p[name+'Elbow']=point(.27*k,1.08,-.04);
    p[name+'Hand']=point(.30*k,.86,.09);
    p[name+'Hip']=point(.10*k,.93,0);
    p[name+'Knee']=point(.11*k,.51,.10);
    p[name+'Ankle']=point(.11*k,.082,0);
    p[name+'Toe']=point(.12*k,.037,.15);
  }
  return p;
}

function sample(pose,age,extra={}){
  const weights={};
  const p=protestMotion(pose,weights,{age,side:1,weight:1,intensity:1,bearing:.15,...extra});
  return {p,weights};
}

test('a protest follows recovery with eyes, chin, objection, turn away and a last glance',()=>{
  const pose=standing();
  const gaze=sample(pose,.30).p;
  assert.ok(gaze.gaze.x>.21 && Math.abs(gaze.headYaw)<.03);
  const peak=sample(pose,1);
  assert.ok(Math.abs(peak.p.headYaw+.45*peak.p.gaze.x-.15)<.02);
  assert.ok(peak.weights.BRW_Angry>.85 && peak.weights.EYE_Angry>.56);
  assert.ok(peak.p.leftHand[2]>.4);
  const pause=sample(pose,1.23);
  assert.ok(peak.p.leftHand[2]-pause.p.leftHand[2]>.15);
  assert.ok(sample(pose,1.4).p.leftHand[2]-pause.p.leftHand[2]>.08);
  const turned=sample(pose,2.43);
  assert.ok(turned.p.headYaw<-.5 && turned.p.gaze.x<-.2);
  assert.ok(turned.p.rightElbow[0]<-.34);
  assert.ok(sample(pose,2.89).p.gaze.x>.4);
  assert.ok(sample(pose,3.61).weights.BRW_Angry<.06);
  assert.equal(sample(pose,protestDuration).p,pose);
});

test('rough falls change the gesture and bring out a sharper expression than a mild stumble',()=>{
  const pose=standing();
  const mild=sample(pose,1,{intensity:.2}),sharp=sample(pose,1);
  assert.ok(mild.weights.BRW_Angry+.3<sharp.weights.BRW_Angry);
  assert.ok(mild.weights.MTH_Angry+.35<sharp.weights.MTH_Angry);
  assert.ok(distance(sharp.p.leftHand,mild.p.leftHand)>.2);
  const quiet=sample(pose,2.35,{intensity:.2});
  assert.ok(distance(quiet.p.rightHand,pose.rightHand)<.08);
  const wary=sample(pose,1,{intensity:.2,wary:true});
  assert.ok(wary.weights.BRW_Angry>mild.weights.BRW_Angry);
  assert.ok(wary.p.neck[2]<mild.p.neck[2]);
});

test('both arms keep link lengths, both feet stay planted, and mirroring does not change the gesture',()=>{
  for(const yaw of [0,1.19,Math.PI-.02]){
    const pose=standing(yaw),saved=structuredClone(pose);
    const options={bearing:wrap(yaw+.15)};
    for(const side of [-1,1]){
      let prev=pose;
      for(let n=0;n<=Math.ceil(protestDuration*30);n++){
        const {p,weights}=sample(pose,n/30,{...options,side});
        assert.ok(Math.abs(wrap(p.headYaw-p.yaw))<.93);
        assert.ok(Object.values(weights).every(v=>v>=0 && v<=1));
        assert.ok(Math.abs(p.gaze.x)<=1 && Math.abs(p.gaze.y)<=1);
        assert.equal(p.hips,pose.hips);
        for(const key of sides){
          for(const joint of ['Hip','Knee','Ankle','Toe'])assert.equal(p[key+joint],pose[key+joint]);
          for(const [a,b] of [['Shoulder','Elbow'],['Elbow','Hand']]){
            const length=q=>distance(q[key+a],q[key+b]);
            assert.ok(Math.abs(length(pose)-length(p))<1e-8);
            assert.ok(distance(p[key+b],prev[key+b])<.095);
          }
          assert.ok(distance(p[key+'Hand'],p.head)>.19);
        }
        prev=p;
      }
    }
    assert.deepEqual(pose,saved);
    const a=sample(pose,1,{side:1,bearing:yaw}).p;
    const b=sample(pose,1,{side:-1,bearing:yaw}).p;
    assert.ok(Math.abs(a.leftHand[1]-b.rightHand[1])<1e-8);
  }
});

test('control or contact constraints cancel immediately, soft interruption can ease out and preserves blinks',()=>{
  const pose=standing();
  pose.gaze.blink=1;
  for (const prop of ['support','leftSupport','rightSupport','brace','leftBrace','rightBrace',
    'rigid','ragdoll','held','seated','offer','invitation']){
    const busy={...pose,[prop]:true};
    assert.equal(sample(busy,1).p,busy);
    assert.deepEqual(sample(busy,1).weights,{});
  }
  const full=sample(pose,1),fading=sample(pose,1,{weight:.35});
  assert.equal(fading.p.gaze.blink,1);
  assert.ok(distance(fading.p.leftHand,pose.leftHand)<distance(full.p.leftHand,pose.leftHand));
  assert.ok(fading.weights.BRW_Angry<full.weights.BRW_Angry);
  assert.equal(sample(pose,1,{weight:0}).p,pose);
  assert.equal(sample(pose,0).p,pose);
  const end=sample(pose,protestDuration-.001);
  assert.ok(distance(end.p.leftHand,pose.leftHand)<.00001);
  assert.ok(Math.abs(end.p.headYaw)<.00001);
});
