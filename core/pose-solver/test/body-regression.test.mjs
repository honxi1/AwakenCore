import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../src/scene/index.mjs';
import {Body} from '../src/actor/body.mjs';
import {RestTurn} from '../src/behavior/rest-turn.mjs';

test('a slowly orbiting camera must settle before the stance follows',()=>{
  const turn=new RestTurn({threshold:.30,offset:.08,delay:.9,drift:.09});
  const body=new Body();
  const sample=(time,bearing)=>{
    body.time=time;
    body.restYaw=bearing;
    return turn.advance(body,1/60);
  };
  for(let i=0;i<=12;i++) assert.equal(sample(i/10,.4+i*.02),null);
  // Drift crossed the limit at .5 and 1.0 seconds, resetting the delay.
  assert.equal(sample(1.899,.64),null);
  assert.ok(sample(1.901,.64));
  assert.ok(Math.abs(turn.target-.56)<1e-6);
});

test('a projected touch keeps the stance and follows a moving observer',()=>{
  const body=new Body({cameraPartner:true});
  const follow=(bearing,frames)=>{
    for(let i=0;i<frames;i++){
      const offset=[2*Math.sin(bearing),.5,2*Math.cos(bearing)];
      body.setObserver(body.pose.hips.map((x,k)=>x+offset[k]));
      body.advance(1/60);
    }
  };
  follow(.92,30);
  assert.ok(body.touch('head',{projected:true}));
  follow(.92,15);
  assert.ok(body.pose.headYaw>.55);
  follow(.92,60);
  follow(0,120);
  assert.ok(Math.abs(body.yaw)<.02 && Math.abs(body.pose.headYaw-body.yaw)<.08);
});

test('a physical contact on the same frame still gets its own search turn',()=>{
  const body=new Body({extendedContacts:true});
  body.setObserver([0,1.5,-2]);
  assert.ok(body.touch('head',{projected:true}));
  assert.equal(body.attention.event.pivot,null);
  assert.ok(body.grab('head'));
  assert.ok(Math.abs(body.attention.event.pivot)>1);
});

// World-space targets in metres. Replay the same path at different speeds
// through the same command stream the desktop host uses.
function grab(part, {lock=false, hz=60}={}) {
  const scene=createScene();
  const initial=scene({v:1,op:'init',trial:true}).frame.pose;
  const step=(...commands)=>scene({v:1,op:'step',dt:1/hz,commands}).frame;
  const hold=seconds=>Array.from({length:Math.round(seconds*hz)},()=>step());
  hold(.5);
  const origin=step(['grab',part]).grip.target.slice();
  if (lock) {
    hold(.6);
    step(['lift',part,[0,0,0]]);
  }
  let offset=[0,0,0];
  function move(next,seconds) {
    const count=Math.round(seconds*hz);
    const samples=Array.from({length:count},(_,i)=>{
      const target=origin.map((v,k)=>v+offset[k]+(next[k]-offset[k])*(i+1)/count);
      return step(['move',target]);
    });
    offset=next;
    return samples;
  }
  return {move,hold,initial,release:()=>step(['release',false])};
}

const distance=(a,b)=>Math.hypot(...a.map((v,k)=>v-b[k]));
const floorError=(f,initial)=>Math.max(...['leftAnkle','rightAnkle'].map(
  foot=>Math.abs(f.pose[foot][1]-initial[foot][1])));

function pinned(f,part) {
  assert.ok(f.grip?.rigid && f.grip.part===part,part+' lost ownership at '+f.time);
  assert.ok(distance(f.grip.target,f.pose[part])<.01,part+' slipped at '+f.time);
}

test('the same wrist path produces a cooperative gait or a strained drag depending on speed',()=>{
  const lead=seconds=>grab('leftHand').move([0,0,1.5],seconds).at(-1);
  const walk=lead(2), drag=lead(.7);
  assert.equal(walk.grip.guidance.mode,'together');
  assert.equal(drag.grip.guidance.mode,'pulled');
  assert.ok(walk.steps>drag.steps && walk.steps>=2);
  assert.ok(walk.pose.hips[2]>1.2 && walk.pose.hips[2]-drag.pose.hips[2]>.5);
  assert.ok(drag.tension>walk.tension+.4);
});

test('the supporting foot clears the floor and replants when a knee or ankle is led sideways',()=>{
  for (const hz of [30,60]) {
    for (const part of ['leftAnkle','leftKnee']) {
      const a=grab(part,{lock:true,hz});
      a.move([0,.45,0],1.2);
      const before=a.hold(.7).at(-1);
      const travel=a.move([.4,.45,.6],1.6);
      const after=a.hold(.7).at(-1);
      const ground=a.initial.rightAnkle[1];
      for (const f of [before,...travel,after]) {
        pinned(f,part);
        assert.ok(f.pose.leftAnkle[1]>ground+.2);
        assert.ok(f.pose.rightAnkle[1]>=ground-.01);
      }
      assert.ok(travel.some(f=>f.pose.rightAnkle[1]>ground+.03));
      assert.ok(after.steps>before.steps);
      assert.ok(distance(after.pose.rightAnkle,before.pose.rightAnkle)>.15);
      assert.ok(Math.abs(after.pose.rightAnkle[1]-ground)<.015);
    }
  }
});

test('one smooth knee lift cannot become a fall at a slower host cadence',()=>{
  const heights=[];
  for(const hz of [24,30,60,120]){
    const a=grab('leftKnee',{lock:true,hz});
    const knee=a.move([0,.45,0],.8).at(-1);
    pinned(knee,'leftKnee');
    heights.push(knee.pose.hips[1]);
    assert.ok(knee.pose.hips[1]>.8,'lost support at '+hz+' Hz');
    const before=a.hold(.7).at(-1);
    const after=a.move([.4,.45,.6],1.6).at(-1);
    assert.ok(after.steps>before.steps && after.pose.hips[1]>.8);
  }
  assert.ok(Math.max(...heights)-Math.min(...heights)<.005);
});

test('a fractional physics tick uses the host time of each measured pin',()=>{
  const scene=createScene();
  scene({v:1,op:'init',trial:true});
  const step=(dt,commands)=>scene({v:1,op:'step',dt,capture:true,commands});
  const [x,y,z]=step(0,[['grab','leftKnee'],['lift','leftKnee',[0,0,0]]]).frame.grip.target;
  const move=(dt,dy)=>step(dt,[['move',[x,y+dy,z]]]).samples.map(f=>f.grip.target[1]-y);
  assert.deepEqual(move(1/240,.002),[]);
  const [a,b]=move(1/60,.010);
  assert.ok(Math.abs(a-.004)<1e-8 && Math.abs(b-.008)<1e-8);
  assert.ok(Math.abs(move(1/240,.012)[0]-.012)<1e-8);
});

test('a lowered wrist lets the feet catch the body before the hand is released',()=>{
  const a=grab('leftHand',{lock:true});
  a.move([0,1.5,0],.8);
  const hanging=a.hold(.8).at(-1);
  pinned(hanging,'leftHand');
  assert.equal(hanging.state,'suspended');
  assert.ok(Math.min(hanging.pose.leftAnkle[1],hanging.pose.rightAnkle[1])>.4);
  const descent=a.move([0,0,0],2.8);
  const planted=descent.find(f=>floorError(f,a.initial)<.03);
  assert.ok(planted && planted.time<descent.at(-1).time-.4);
  pinned(planted,'leftHand');
  const steady=a.hold(1).at(-1);
  pinned(steady,'leftHand');
  assert.ok(floorError(steady,a.initial)<.015);
  assert.ok(steady.pose.hips[1]>a.initial.hips[1]-.1);
});

test('a grounded ankle can stay pinned while the body rises from the floor',()=>{
  const a=grab('leftAnkle',{lock:true});
  a.move([0,1.7,0],.8);
  assert.equal(a.hold(.8).at(-1).state,'suspended');
  a.move([0,0,0],2.8);
  const returnToFeet=a.hold(4.5);
  for(const f of returnToFeet)pinned(f,'leftAnkle');
  assert.ok(returnToFeet.some(f=>f.pose.hips[1]<.3));
  assert.ok(returnToFeet.some(f=>f.state==='rise' && f.pose.hips[1]>.4));
  const upright=returnToFeet.at(-1);
  assert.equal(upright.state,'locked');
  assert.ok(floorError(upright,a.initial)<.02);
  assert.ok(Math.abs(upright.pose.hips[1]-a.initial.hips[1])<.06);
});

test('a short drop is absorbed standing, a high drop needs floor recovery',()=>{
  for (const height of [.3,1]) {
    const a=grab('hips',{lock:true});
    a.move([0,height,0],.8);
    assert.equal(a.hold(.8).at(-1).state,'suspended');
    const landing=[a.release(),...a.hold(5)];
    assert.ok(landing.every(f=>!f.grip));
    const low=Math.min(...landing.map(f=>f.pose.hips[1]));
    assert.ok(height===1 ? low<.3 : low>.7);
    assert.equal(landing.some(f=>f.state==='rise'),height===1);
    const upright=landing.at(-1);
    assert.equal(upright.state,'idle');
    assert.ok(floorError(upright,a.initial)<.015);
    assert.ok(Math.abs(upright.pose.hips[1]-a.initial.hips[1])<.06);
  }
});
