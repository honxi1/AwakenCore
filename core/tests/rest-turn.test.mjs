import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../pose-solver/src/index.mjs';

const rad=d=>d*Math.PI/180;
const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
function rig(angle,hz=120){
  const s=createScene(),restYaw=rad(angle);
  s({op:'init',trial:true,v:1});
  return (extra={})=>s({op:'step',v:1,dt:1/hz,restYaw,
    observer:[3.6*Math.sin(restYaw),1.6,3.6*Math.cos(restYaw)],...extra});
}

test('fixed observer: small angles keep feet planted, angle alone does not spin a legacy scene',()=>{
  for(const d of [42,-45,120]){
    const frame=rig(d);
    const trace=Array.from({length:420},()=>frame(d===120 ? {restYaw:undefined}:{}));
    assert.ok(trace.every(r=>r.frame.steps===0 && Math.abs(r.frame.pose.yaw)<1e-7 && !r.turning));
    if(d!==120)assert.ok(Math.abs(trace[66].frame.pose.headYaw)>.28);
    else assert.ok(!('turning' in trace[0]));
  }
});

test('eyes, neck, ribcage and opening step lead a turn, alternating stance shoes stay planted',()=>{
  for(const angle of [90,-90,179,-179]){
    const tick=rig(angle),onset={},steps=[];
    let old=null,side=null,prevSpeed=0,peakWeightShift=0;
    for(let t=0;t<480;t++){
      const {frame,turning}=tick(),p=frame.pose;
      const chest=Math.atan2(p.rightShoulder[2]-p.leftShoulder[2],p.leftShoulder[0]-p.rightShoulder[0]);
      for(const [name,on] of Object.entries({eyes:Math.abs(p.gaze.x)>.08,neck:Math.abs(p.headYaw)>.09,
        chest:Math.abs(chest)>.04,step:Math.max(p.leftAnkle[1],p.rightAnkle[1])>.083,hips:Math.abs(p.yaw)>.022}))
        if(on)onset[name]??=t;
      const raised=p.leftAnkle[1]>.085?'left':p.rightAnkle[1]>.085?'right':null;
      if(raised && raised!==side)steps.push(raised);
      side=raised;
      const lateral=(p.leftAnkle[0]-p.rightAnkle[0])*Math.cos(p.yaw)-(p.leftAnkle[2]-p.rightAnkle[2])*Math.sin(p.yaw);
      assert.ok(lateral>.17);
      if(old){
        const drift=foot=>Math.max(...['Ankle','Toe'].map(k=>distance(old[foot+k],p[foot+k])));
        assert.ok(Math.min(drift('left'),drift('right'))<1e-6);
        const speed=(p.yaw-old.yaw)*120;
        assert.ok(Math.abs(speed)<1.64 && Math.abs(speed-prevSpeed)*120<6.1);
        prevSpeed=speed;
      }
      peakWeightShift=Math.max(peakWeightShift,Math.hypot(p.hips[0],p.hips[2]));
      if(t===479){
        assert.equal(turning,false);
        assert.ok(Math.abs(rad(angle)-p.yaw)<.29);
        assert.equal(frame.state,'idle');
      }
      old=p;
    }
    assert.ok(onset.eyes<onset.neck && onset.neck<onset.chest && onset.chest<onset.step && onset.step<onset.hips);
    assert.ok(peakWeightShift>.014);
    assert.equal(steps[0],angle>0?'left':'right');
    assert.equal(steps.length,Math.abs(angle)===90?3:6);
    assert.ok(steps.every((s,i)=>i===0 || s!==steps[i-1]));
  }
});

test('grabbing during a turn preempts the return, omission cancels it and the intent is per actor',()=>{
  const tick=rig(155),neutral=rig(0);
  let r;
  for(let i=0;i<150;i++)r=tick({capture:true});
  assert.ok(r.turning && r.frame.pose.yaw>.15);
  // The display frame interpolates one physics tick behind the live body.
  const before=r.samples.at(-1).pose.yaw;
  r=tick({commands:[['grab','leftHand']],capture:true});
  assert.equal(r.samples[0].pose.yaw,before);
  assert.equal(r.turning,false);
  for(let i=0;i<80;i++)r=tick();
  assert.equal(before,r.frame.pose.yaw);
  assert.equal(r.frame.grip.part,'leftHand');
  assert.equal(neutral().turning,false);
  assert.equal(tick({commands:[['release',false]],restYaw:undefined}).turning,undefined);
  assert.equal(tick({restYaw:NaN}).error,'invalid_request');
});

test('fixed-clock turns land on the same contacts across host frame rates',()=>{
  const poses=[24,30,60,120].map(hz=>{
    const tick=rig(-161,hz);
    return Array.from({length:hz*4},()=>tick()).filter((_,i)=>(i+1)%(hz/2)===0);
  });
  for(const rows of poses.slice(1))for(const [i,r] of rows.entries()){
    const f=poses[0][i].frame;
    assert.equal(r.frame.steps,f.steps);
    for(const p of ['leftAnkle','rightAnkle','hips'])
      assert.ok(distance(f.pose[p],r.frame.pose[p])<1e-7);
  }
});
