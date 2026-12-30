import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../src/scene/index.mjs';
import {HZ} from '../src/model/time.mjs';

// Match compare-pull's warm-up and grab. Use samples for the comparison:
// the displayed pose interpolates between the last two completed ticks.
function trace(hz,seconds,displacement,skip=0) {
  const scene=createScene();
  scene({v:1,op:'init',trial:true});
  const step=(dt,...commands)=>scene({v:1,op:'step',dt,commands,capture:true});
  for(let i=0;i<30;i++) step(1/60);
  const [x,y,z]=step(1/60,['grab','leftHand']).frame.grip.target;
  const samples=[];
  let last=0;
  for(let i=1;i<=Math.round(seconds*hz);i++) {
    if(i===skip) continue;
    const p=[x,y,z+displacement(i/hz)];
    samples.push(...step((i-last)/hz,['move',p]).samples);
    last=i;
  }
  for(let i=0;i<2*hz;i++)
    samples.push(...step(1/hz,...(i===0?[['release',false]]:[])).samples);
  assert.equal(samples.length,Math.round((seconds+2)*HZ));
  return samples;
}

function modeChanges(frames) {
  return frames.map(f=>f.grip?.guidance.mode).filter((m,i,modes)=>!i || m!==modes[i-1]);
}

for(const [seconds,mode,steps,tension] of [[2,'together',4,0],[.7,'pulled',1,1]]) {
  test('left wrist over 1.5 m in '+seconds+' s retains its load and releases once',()=>{
    const frames=trace(60,seconds,t=>1.5*t/seconds);
    const end=Math.round(seconds*HZ);
    const held=frames.slice(0,end);
    assert.ok(held.every(f=>f.grip?.part==='leftHand' && !f.grip.rigid));
    assert.deepEqual(modeChanges(frames),['hold',mode,undefined]);
    assert.equal(held.at(-1).steps,steps);
    assert.equal(held.at(-1).tension,tension);
    assert.equal(frames[end].state,'settle');
    assert.ok(frames.slice(end).every(f=>!f.grip && !f.recovery));
    assert.equal(frames.at(-1).state,'idle');
  });
}

test('accelerate, stop and reverse on the same physical ticks across input rates',()=>{
  // All packet rates sample each corner. Miss one packet on a straight
  // stretch only, so interpolation still describes exactly the same path.
  const dz=t=>t<=.5 ? .5*t : t<=1.5 ? .25+1.1*(t-.5) : t<=2 ? 1.35 : 1.35-.8*(t-2);
  const reference=trace(HZ,3.5,dz);
  assert.deepEqual(modeChanges(reference),['hold','together','hold','together',undefined]);
  assert.equal(reference.at(-1).state,'idle');
  for(const [hz,skip] of [[30,0],[60,0],[72,0],[90,0],[60,15]]) {
    const frames=trace(hz,3.5,dz,skip);
    for(const [i,f] of frames.entries()) {
      const r=reference[i], where=hz+' Hz, skipped '+skip+', tick '+(i+1);
      assert.ok(Math.abs(f.time-r.time)<1e-9,where);
      assert.equal(f.grip?.part,r.grip?.part,where);
      assert.equal(f.grip?.guidance.mode,r.grip?.guidance.mode,where);
      assert.equal(f.state,r.state,where);
      assert.equal(f.steps,r.steps,where);
      assert.ok(Math.abs(f.tension-r.tension)<1e-7,where);
      if(f.grip) assert.ok(Math.abs(f.grip.target[2]-r.grip.target[2])<1e-9,where);
      for(const part of ['leftHand','hips','leftAnkle','rightAnkle'])
        assert.ok(Math.hypot(...f.pose[part].map((v,j)=>v-r.pose[part][j]))<1e-7,part+' at '+where);
    }
  }
});
