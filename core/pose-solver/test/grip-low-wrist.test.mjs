import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../src/scene/index.mjs';
import {standardRig} from '../src/model/rig.mjs';
import {HZ} from '../src/model/time.mjs';

const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));

for(const side of ['left','right']) {
  test('a displayed '+side+' wrist stays on target through a squat interruption while in reach',()=>{
    const scene=createScene();
    scene({v:1,op:'init',trial:true,idleSeed:0,hoverReach:false});
    const tick=(commands=[],capture=true)=>scene({v:1,op:'step',dt:1/60,commands,capture,
      restYaw:.13,view:[.13,.06,0],observer:[.46,1.6,3.56],
      partner:{enabled:true,busy:false,take:false,walkRoom:[1,1]}});
    for(let i=1;i<20*60;i++) tick([],false);
    const before=tick();
    assert.equal(before.attention.partner.activity,'squat');
    assert.ok(before.frame.pose.hips[1]<.6);

    // The grab uses the displayed arm, while travel is measured between physics ticks.
    const hand=side+'Hand',shoulder=side+'Shoulder',elbow=side+'Elbow';
    const visible=before.frame.pose;
    const arm={shoulder:visible[shoulder],elbow:visible[elbow],hand:visible[hand]};
    const held=tick([['grab',hand,arm]]).samples;
    for(let i=1;i<30;i++) held.push(...tick().samples);
    assert.equal(held.length,HZ/2);
    const target=held[0].grip.target,rig=standardRig[side];
    assert.ok(distance(before.samples.at(-1).pose[hand],held[0].pose[hand])<.001);
    assert.ok(distance(held[0].pose[shoulder],target)<rig.arm);
    assert.ok(distance(held.at(-1).pose[shoulder],target)>rig.arm);
    for(const [i,f] of held.entries()) {
      const p=f.pose,where='tick '+(i+1);
      assert.equal(f.grip.part,hand,where);
      assert.equal(f.grip.handoff,true,where);
      assert.ok(!f.grip.rigid && !f.recovery,where);
      assert.deepEqual(f.grip.target,target,where);
      // Rising can put the original point out of reach. Never stretch either link.
      const shortfall=Math.max(0,distance(p[shoulder],target)-rig.arm);
      assert.ok(distance(p[hand],target)<shortfall+.001,where);
      assert.ok(Math.abs(distance(p[shoulder],p[elbow])-rig.upper)<1e-7,where);
      assert.ok(Math.abs(distance(p[elbow],p[hand])-rig.fore)<1e-7,where);
    }
    assert.equal(tick([['release',false]]).frame.grip,null);
  });
}
