import test from 'node:test';
import assert from 'node:assert/strict';
import {ContactMotion} from '../src/performance/contact-motion.mjs';
import {standingFrame} from '../../examples/performance/frame.mjs';

const pose={yaw:0,headYaw:0,headPitch:0,roll:0,
  hips:[0,.89,0],spine:[0,1.01,0],chest:[0,1.29,0],neck:[0,1.43,0],head:[0,1.58,0],
  gaze:{x:0,y:0,blink:0}};
const span=(a,b)=>Math.hypot(...a.map((x,j)=>x-b[j]));
const sides=['left','right'];
for(const [side,k] of [['left',1],['right',-1]]){
  pose[side+'Shoulder']=[.19*k,1.34,0];
  pose[side+'Elbow']=[.24*k,1.12,.02];
  pose[side+'Hand']=[.28*k,.91,.08];
  pose[side+'Hip']=[.09*k,.89,0];
  pose[side+'Knee']=[.09*k,.49,.05];
  pose[side+'Ankle']=[.10*k,.08,0];
  pose[side+'Toe']=[.10*k,.04,.13];
}
function start(id,zone,tapSide=1){
  const s={t:0,events:[],frame:{state:'idle',pose},
    interaction:{tap:{part:zone==='chest'?'chest':'hips',zone},tapSide}};
  const motion=new ContactMotion();
  motion.start('touch-'+id,s);
  const step=t=>{s.t=t;return motion.update(pose,s);};
  return {motion,s,step};
}

test('a waist startle has a single ballistic flight, bent knees on landing and no drift at 20–120 Hz',()=>{
  const saved=structuredClone(pose);
  for(const hz of [20,30,60,120]){
    const {step}=start('startle','waist');
    let peak=0,lowest=Infinity,flights=0,inAir=false;
    for(let n=0;n<=hz;n++){
      const p=step(n/hz), h=p.leftAnkle[1]-pose.leftAnkle[1];
      assert.equal(h,p.rightAnkle[1]-pose.rightAnkle[1]);
      if(h>0 && !inAir)flights++;
      inAir=h>0;
      peak=Math.max(h,peak);
      if(n/hz>.36)lowest=Math.min(lowest,p.hips[1]);
      for(const side of sides){
        if(!inAir)assert.deepEqual(p[side+'Ankle'],pose[side+'Ankle']);
        for(const [a,b] of [['Hip','Knee'],['Knee','Ankle'],['Shoulder','Elbow'],['Elbow','Hand']]){
          const length=q=>span(q[side+a],q[side+b]);
          assert.ok(Math.abs(length(p)-length(pose))<1e-7);
        }
      }
    }
    assert.ok(peak>.052 && peak<.057);
    assert.ok(lowest<pose.hips[1]-.034);
    assert.equal(flights,1);
    assert.equal(step(1.6),pose);
  }
  assert.deepEqual(pose,saved);
});

test('waist reflexes draw the near hand in and back without raising either wrist',()=>{
  for(const id of ['startle','waist'])for(const [side,sign] of [['left',1],['right',-1]]){
    const {step}=start(id,'waist',sign);
    for(let i=0;i<=110;i++){
      const p=step(i/100);
      for(const arm of sides){
        const hand=arm+'Hand';
        const lift=(p[hand][1]-p.hips[1])-(pose[hand][1]-pose.hips[1]);
        assert.ok(lift<.045,`${id} ${hand} rose ${lift} m at ${i*10} ms`);
        if(i===110)assert.deepEqual(p[hand],pose[hand]);
      }
      if(i===24){
        const hand=side+'Hand';
        assert.ok(sign*(pose[hand][0]-p[hand][0])>.02);
        assert.ok(pose[hand][2]-p[hand][2]>.025);
      }
    }
  }
});

test('a display-only smile preserves the startle flight and shoulder-relative wrist height',()=>{
  for(const sign of [-1,1]){
    const {motion,s}=start('startle','waist',sign);
    const control=start('startle','waist',sign).motion;
    s.frame=standingFrame(0);
    const base=s.frame.pose,smile={weight:0,smile:.5};
    const height=(p,side)=>p[side+'Hand'][1]-p[side+'Shoulder'][1];
    for(let n=0;n<=66;n++){
      s.t=n/60;
      const ref=control.update(base,s);
      const p=motion.update(n<15?base:{...base,offer:smile},s);
      if(n===15)assert.ok(p.leftAnkle[1]-base.leftAnkle[1]>.05);
      for(const side of sides){
        assert.deepEqual(p[side+'Ankle'],ref[side+'Ankle']);
        assert.deepEqual(p[side+'Hand'],ref[side+'Hand']);
        assert.ok(height(p,side)-height(base,side)<.001);
      }
    }
  }
});

test('a residual smile permits protection while a real offer cancels it',()=>{
  for(const offer of [null,{}, {weight:0,smile:.5},{weight:.6}]){
    const {motion,s}=start('waist','waist');
    s.frame.pose={...pose,offer};
    s.t=.24;
    const display={...pose,offer:offer??{weight:0,smile:.5}};
    const p=motion.update(display,s);
    if(offer)assert.equal(p,display);
    else assert.ok(span(p.leftHand,pose.leftHand)>.04);
  }
});

test('anticipated contact never lifts the feet and stays shy without refusal',()=>{
  for(const [id,zone] of [['cover','chest'],['rear','hipBack'],['waist','waist']]){
    const {step,s,motion}=start(id,zone);
    const p=step(.57);
    assert.ok(span(p.leftHand,pose.leftHand)>.05);
    for(const side of sides)assert.equal(p[side+'Ankle'],pose[side+'Ankle']);
    if(zone==='waist')continue;
    motion.start('touch-refuse',s);
    const after=step(.57);
    for(const side of sides)assert.ok(span(after[side+'Hand'],p[side+'Hand'])<.001);
  }
});

test('chest contact stays shy without anger and releases smoothly',()=>{
  const {motion,s}=start('cover','chest');
  s.interaction.press={part:'chest',zone:'chest'};
  s.t=.57;
  const cover=motion.update(pose,s);
  motion.start('touch-refuse',s);
  const face={};
  s.t=1.0;
  motion.update(pose,s,face);
  assert.equal(face.BRW_Angry??0,0);
  assert.equal(face.MTH_Down??0,0);
  assert.ok(span(cover.leftHand,pose.leftHand)>.05);
  s.interaction.press=null;
  s.t=1.6;
  assert.equal(motion.update(pose,s),pose);
});

test('a real physical constraint owns the entire body immediately and permanently interrupts the hop',()=>{
  for(const flags of [{state:'suspended'},{state:'hold',grip:{part:'hips'}},{state:'rise',recovery:{}}]){
    const {s,step}=start('startle','waist');
    assert.notEqual(step(.13),pose);
    s.frame=flags;
    assert.equal(step(.19),pose);
    s.frame={state:'idle'};
    assert.equal(step(.26),pose);
  }
});
