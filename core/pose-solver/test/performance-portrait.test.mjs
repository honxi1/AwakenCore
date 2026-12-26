import test from 'node:test';
import assert from 'node:assert/strict';
import {PortraitMotion} from '../src/performance/portrait.mjs';

function sample(side=1) {
  const pose={hips:[0,.92,0],spine:[0,1.08,0],chest:[0,1.31,0],neck:[0,1.44,0],head:[0,1.59,0],
    yaw:0,headPitch:0,headYaw:0,gaze:{x:0,y:0,blink:0},leftAnkle:[.1,.082,0],rightAnkle:[-.1,.082,0]};
  for(const [name,sign] of [['left',1],['right',-1]]){
    pose[name+'Shoulder']=[.19*sign,1.34,0];
    pose[name+'Elbow']=[.24*sign,1.12,.02];
    pose[name+'Hand']=[.28*sign,.91,.08];
  }
  const performance={phase:'pull',side,delta:[side*.02,0,0],reach:0,blink:.3,
    look:[.4*side,.15],focus:.8,squint:.5,yaw:.2*side,pitch:.1,roll:.1*side,brow:.7,pout:.6,soft:0};
  return {frame:{state:'idle',pose},dt:1/60,scene:{performance}};
}

test('the same plain cheek response moves the eyes, face and shoulders but leaves support intact',()=>{
  for(const sign of [-1,1]){
    const portrait=new PortraitMotion();
    const s=sample(sign),pose=s.frame.pose,base=structuredClone(pose);
    const out={pose,weights:{MTH_Down:.72}};
    assert.equal(portrait.layer(out,s),s.scene.performance);
    assert.equal(portrait.playing,true);
    assert.equal(portrait.blocked,false);
    assert.ok(out.pose.head[0]*sign<0);
    assert.ok(out.pose.gaze.x*sign>0);
    assert.equal(out.pose.gaze.blink,.3);
    assert.equal(out.weights.MTH_Down,.72);
    assert.equal(out.weights.BRW_Sorrow,.7);
    for(const part of ['hips','leftAnkle','rightAnkle'])assert.equal(out.pose[part],pose[part]);
    assert.deepEqual(pose,base);
    s.scene={};
    assert.equal(portrait.layer({pose},s),null);
    assert.equal(portrait.playing,true);
    for(let i=0;i<80;i++)portrait.layer({pose},s);
    assert.equal(portrait.playing,false);
  }
});

test('a physical owner, active gesture, or input loss clears residual shoulder tilt immediately',()=>{
  for(const reason of [{frame:{grip:{part:'leftHand'}}},{events:[{type:'cancel'}]},
      {guarded:true},{owner:{temper:{protest:{}}}},{owner:{contact:{action:{}}}}]){
    const s=sample(),portrait=new PortraitMotion();
    const pose=s.frame.pose;
    portrait.layer({pose},s);
    const out={pose};
    assert.equal(portrait.layer(out,{...s,...reason,frame:{...s.frame,...reason.frame}},reason.owner),null);
    assert.equal(out.pose,pose);
    assert.equal(portrait.blocked,true);
    assert.equal(portrait.playing,false);
  }
});
