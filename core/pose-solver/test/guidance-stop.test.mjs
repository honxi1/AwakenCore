import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../src/scene/index.mjs';

// Keep the grip throughout the stop. Releasing it would mask any extra
// steps caused by the guide bringing the offered arm back to the hip.
function lead({hz=60,part='leftHand',offer=true}={}) {
  const scene=createScene();
  scene({v:1,op:'init',trial:true});
  const step=(...commands)=>scene({v:1,op:'step',dt:1/hz,observer:[0,1.2,3],commands}).frame;
  const hold=seconds=>Array.from({length:Math.round(seconds*hz)},()=>step());
  if (offer) step(['offer',part]);
  hold(1.2);
  const {grip}=step(['grab',part]);
  if (offer) assert.ok(grip.offered);
  const [x,y,z]=grip.target;
  let from=0;
  function pull(to,seconds,sensorHz=hz) {
    const count=Math.round(seconds*hz), interval=hz/sensorHz;
    const frames=Array.from({length:count},(_,i)=>(i+1)%interval
      ? step() : step(['move',[x,y,z+from+(to-from)*(i+1)/count]]));
    from=to;
    return frames;
  }
  return {pull,hold,step};
}

test('stopping a short, slow lead keeps the wrist and does not tow the body past the hand',()=>{
  for (const hz of [10,30,60,120]) {
    for (const part of ['leftHand','rightHand']) {
      const a=lead({hz,part});
      const moving=a.pull(.30,.30/.16);
      const stop=moving.at(-1), coast=a.hold(3), end=coast.at(-1);
      assert.equal(stop.grip.guidance.mode,'together');
      assert.ok(coast.every(f=>f.grip?.part===part && !f.recovery));
      assert.ok(coast.every(f=>f.position[2]-stop.position[2]<.09));
      assert.ok(moving.concat(coast).every(f=>Math.hypot(...f.velocity)<.25));
      assert.ok(end.position[2]>.1 && end.position[2]<.23);
      assert.equal(end.grip.guidance.mode,'hold');
      assert.equal(end.state,'hold');
    }
  }
});

test('two millimetres across the cooperation threshold cannot add a step',()=>{
  const stop=distance=>{
    const a=lead();
    a.pull(distance,distance/.16);
    return a.hold(3).at(-1);
  };
  const short=stop(.264),long=stop(.266);
  assert.ok(Math.abs(short.position[2]-long.position[2])<.02);
  assert.equal(short.steps,long.steps);
});

test('tiny alternating camera errors cannot keep towing a stationary hand',()=>{
  const a=lead();
  const stop=a.pull(.30,.30/.16).at(-1);
  const [x,y,z]=stop.grip.target;
  const resting=Array.from({length:180},(_,i)=>
    a.step(['move',[x+(i%2 ? .004 : -.004),y,z]]));
  assert.ok(resting.every(f=>f.position[2]-stop.position[2]<.09));
  assert.equal(resting.at(-1).grip.guidance.mode,'hold');
});

test('interpolation between sparse hand packets does not end a continuous lead',()=>{
  for (const sensorHz of [5,10,15]) {
    const a=lead({offer:false});
    const walking=a.pull(1.5,2,sensorHz);
    assert.ok(walking.slice(-30).every(f=>f.grip?.guidance.mode==='together'));
    assert.ok(walking.at(-1).position[2]>1.2);
    assert.equal(a.hold(2).at(-1).grip.guidance.mode,'hold');
  }
});

test('a normal walk can reverse after a pause without a new grip',()=>{
  const a=lead({offer:false});
  const forward=a.pull(1.5,2).at(-1);
  assert.equal(forward.grip.guidance.mode,'together');
  assert.ok(forward.position[2]>1.2);
  assert.equal(a.hold(1.5).at(-1).grip.guidance.mode,'hold');
  const reverse=a.pull(0,2.3);
  assert.ok(reverse.every(f=>f.grip?.part==='leftHand' && !f.recovery));
  assert.equal(reverse.at(-1).grip.guidance.mode,'together');
  assert.ok(reverse.at(-1).position[2]<forward.position[2]-.8);
});
