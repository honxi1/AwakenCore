import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../src/scene/index.mjs';
import {HZ} from '../src/model/time.mjs';

// Walk at 1 m/s until the actual shoe reaches the requested phase. Pull
// toward the supporting side so the force and the swing disagree about
// which foot should move first. Read fixed ticks, not the interpolated view.
function interrupt(side,when) {
  const scene=createScene();
  const rest=scene({v:1,op:'init',trial:true}).frame.pose;
  const tick=(...commands)=>scene({v:1,op:'step',dt:1/HZ,capture:true,commands}).samples[0];
  const [x,y,z]=tick(['grab','leftHand']).grip.target;
  const ankle=side+'Ankle';
  for (let i=0;i<3*HZ;i++) {
    const before=tick(['move',[x,y,z+i/HZ]]);
    const height=before.pose[ankle][1]-rest[ankle][1];
    if (!when(height,before.stride.feet[side].pitch)) continue;
    const [tx,ty,tz]=before.grip.target;
    const first=tick(['move',[tx+(side==='left' ? -1.57 : 1.57),ty-.5,tz-.28]]);
    assert.equal(first.state,'stumble');
    return {rest,before,first,tick};
  }
  assert.fail('missing swing phase for '+side);
}

for (const side of ['left','right']) {
  test(side+' pitched shoe enters a fall without a second toe lift',()=>{
    const {before,first}=interrupt(side,(_,pitch)=>pitch>.12);
    const key=side+'Ankle';
    const jump=first.pose[key][1]-before.pose[key][1];
    assert.ok(Math.abs(jump)<.004,'ankle height changed by '+jump+' m in one tick');
  });

  for (const phase of ['toe-off','touchdown']) {
    test(side+' '+phase+' keeps the other foot grounded through the first catch',()=>{
      const {rest,first,tick}=interrupt(side,(height,pitch)=>
        height>.003 && height<.008 && (phase==='toe-off' ? pitch>0 : pitch<0));
      const planted=side==='left' ? 'rightAnkle' : 'leftAnkle';
      for (let f=first;f.time-first.time<.20;f=tick()) {
        const lift=f.pose[planted][1]-rest[planted][1];
        assert.ok(Math.abs(lift)<.001,'support moved vertically by '+lift+' m at '+f.time);
      }
    });
  }
}
