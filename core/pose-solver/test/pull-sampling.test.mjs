import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../src/scene/index.mjs';
import {HZ} from '../src/model/time.mjs';

function start(part='leftHand') {
  const scene=createScene();
  scene({v:1,op:'init',trial:true});
  const tick=(dt,...commands)=>scene({v:1,op:'step',capture:true,dt,commands});
  const origin=tick(0,['grab',part]).frame.grip.target;
  const target=dz=>[origin[0],origin[1],origin[2]+dz];
  return {target,tick};
}

function lead(hz,speed,seconds=2) {
  const {target,tick}=start();
  const frames=[];
  for (let i=1;i<=seconds*hz;i++)
    frames.push(...tick(1/hz,['move',target(speed*i/hz)]).samples);
  return frames;
}

test('regular pulls apply the same load on every physics tick independent of packet rate',()=>{
  for (const [speed,mode] of [[.75,'together'],[1.26,'together'],[2.15,'pulled']]) {
    const reference=lead(HZ,speed);
    assert.equal(reference.at(-1).grip.guidance.mode,mode);
    for (const hz of [10,15,24,30,60]) {
      const frames=lead(hz,speed);
      assert.equal(frames.length,reference.length);
      for (const [i,f] of frames.entries()) {
        const ref=reference[i];
        assert.equal(f.grip?.guidance.mode,ref.grip.guidance.mode);
        assert.equal(f.steps,ref.steps);
        for(const k of ['velocity','position'])
          assert.ok(Math.abs(f[k][2]-ref[k][2])<1e-7,k+' at '+hz+' Hz, tick '+i);
        assert.ok(Math.abs(f.tension-ref.tension)<1e-7);
      }
    }
  }
});

test('irregular input preserves the host endpoint and samples the right fraction of each tick',()=>{
  const {tick,target}=start('hips');
  let time=0,steps=0;
  for(const dt of [.006,.023,.044,.071,.001,.005,.088,.012]) {
    time+=dt;
    const p=target(time*.55);
    const frame=tick(dt,['move',p]);
    assert.deepEqual(frame.frame.grip.target,p);
    for(const sample of frame.samples) {
      const expected=target(.55*(++steps)/HZ);
      assert.ok(Math.abs(sample.grip.target[2]-expected[2])<1e-9);
    }
  }
  assert.equal(steps,Math.round(time*HZ));
});

test('repeated camera coordinates do not turn a sustained fast drag into a one-frame impact',()=>{
  // A renderer repeats a 10 Hz hand sample while awaiting the next one.
  const {tick,target}=start();
  for(let i=1;i<=HZ;i++){
    const p=target(3.5*Math.floor(i*10/HZ)/10);
    const frame=tick(1/HZ,['move',p]);
    assert.equal(frame.falls,0);
    assert.ok(frame.frame.grip);
  }
  // Keep an actual discontinuity intact even after sparse updates.
  const yank=tick(.1,['move',target(-1.5)]);
  assert.equal(yank.samples[0].state,'stumble');
  assert.ok(yank.samples.every(s=>!s.grip));
});

test('a long ankle drag keeps interpolating even without wrist guidance',()=>{
  const {tick,target}=start('leftAnkle');
  for(let i=1;i<=8;i++) {
    const end=target(.08*i);
    const {samples}=tick(.1,['move',end]);
    for(const [index,sample] of samples.entries()) {
      const expected=target(.08*(i-1+(index+1)/samples.length));
      assert.ok(Math.abs(sample.grip.target[2]-expected[2])<1e-9);
    }
  }
});

test('batched release distinguishes a flick, a cancellation and an out-and-back drag',()=>{
  for (const impulse of [true,false]) {
    const {tick,target}=start();
    const f=tick(.05,['move',target(-1.5)],['release',impulse]);
    assert.equal(f.falls,impulse?1:0);
    assert.equal(f.frame.grip,null);
  }
  const {tick,target}=start();
  const drag=tick(.016,['move',target(.15)],['move',target(0)],['release',true]);
  assert.equal(drag.gesture,false);
  assert.equal(drag.falls,0);
  assert.equal(drag.frame.grip,null);
});
