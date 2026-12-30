import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../src/scene/index.mjs';
import {HZ} from '../src/model/time.mjs';

function wristWalk(gait,hand,speed=1) {
  const scene=createScene();
  const rest=scene({v:1,op:'init',trial:true}).frame.pose;
  const tick=(commands=[])=>scene({v:1,op:'step',dt:1/HZ,gait,capture:true,commands}).samples[0];
  const [x,y,z]=tick([['grab',hand]]).grip.target;
  const move=i=>['move',[x,y,z+i*speed/HZ]];
  return {rest,tick,move};
}

// Find a rolling heel by the solved shoe, without assuming a particular
// cadence. The stance anchor is flat but the boot is pivoting on its toe.
function rollingHeel(gait,hand) {
  const {rest,tick,move}=wristWalk(gait,hand);
  for(let i=1;i<=5*HZ;i++) {
    const before=tick([move(i)]);
    for(const side of ['left','right']) {
      const ankle=side+'Ankle',toe=side+'Toe';
      if(before.stride.feet[side].pitch===0 && before.pose[ankle][1]-rest[ankle][1]>.015 &&
         Math.abs(before.pose[toe][1]-rest[toe][1])<.003)
        return {before,side,ankle,toe,tick,move,i};
    }
  }
  assert.fail('no rolling heel for '+gait+' '+hand);
}

function clearance(f,side) {
  const pitch=f.stride.feet[side].pitch,c=Math.cos(pitch),s=Math.sin(pitch);
  // Flat sole and the two forefoot contacts used during a catch.
  return f.pose[side+'Ankle'][1]-Math.max(.082,.082*c+.161*s,.076*c+.178*s);
}

for(const gait of ['B','C']) for(const hand of ['leftHand','rightHand']) {
  test(gait+' '+hand+' keeps its rolling support shoe when a yank starts a fall',()=>{
    for(const flick of [false,true]) {
      const {before,side,ankle,toe,tick}=rollingHeel(gait,hand);
      const [x,y,z]=before.grip.target;
      const commands=[['move',[x+(side==='left'?-1.57:1.57),y-.5,z-.28]]];
      if(flick) commands.push(['release',true]);
      const first=tick(commands);
      assert.equal(first.state,'stumble');
      assert.equal(first.grip,null);
      for(const key of [ankle,toe]) {
        const jump=Math.hypot(...first.pose[key].map((v,j)=>v-before.pose[key][j]));
        assert.ok(jump<.004,key+' moved '+jump+' m entering recovery');
      }
      for(let f=first;f.time-first.time<.3;f=tick()) {
        const gap=Math.min(clearance(f,'left'),clearance(f,'right'));
        assert.ok(Math.abs(gap)<1e-5,'lost ground contact at '+f.time);
      }
    }
  });

  function backwardCatch() {
    const {tick,move,i}=rollingHeel(gait,hand);
    // Interrupt the following roll near the one-palm support deadline.
    const left=hand==='leftHand',n=left?475:479;
    for(let j=i+1;j<=n;j++) tick([move(j)]);
    const [x,y,z]=move(n)[1];
    return {tick,left,yank:['move',[x+(left?-.44:.44),y-.5,z-1.64]]};
  }

  test(gait+' '+hand+' keeps the free palm available during a backward catch',()=>{
    const {tick,left,yank}=backwardCatch();
    const first=tick([yank]);
    assert.deepEqual(first.recovery.plan,{kind:'single',palms:{left:!left,right:left}});
  });

  test(gait+' '+hand+' misses the same catch after one released tick',()=>{
    const {tick,yank}=backwardCatch();
    const released=tick([['release',false]]);
    assert.equal(released.grip,null);
    assert.equal(released.state,'settle');
    // Re-grab and pull to the same world point. The intervening step
    // leaves too little time for a palm to reach the floor.
    const first=tick([['grab',hand],yank]);
    assert.deepEqual(first.recovery.plan,{kind:'none',palms:{left:false,right:false}});
    const states=[];
    for(let f=first;f.time-first.time<4.5;f=tick()) {
      if(f.state!==states.at(-1)) states.push(f.state);
      assert.equal(f.grip,null);
    }
    assert.deepEqual(states,['stumble','brace','lying','rise','idle']);
  });
}

for(const [gait,hand,speed,n,dx,dz] of [
  ['B','rightHand',.85,388,-1.7,0],
  ['C','leftHand',.85,526,1.57,-.28],
  ['C','rightHand',1.04,518,-1.7,0],
]) {
  test(gait+' '+hand+' keeps two ticks of double support through the rear slip at '+speed+' m/s',()=>{
    const {tick,move}=wristWalk(gait,hand,speed);
    for(let i=1;i<=n;i++) tick([move(i)]);
    const [x,y,z]=move(n)[1];
    const first=tick([['move',[x+dx,y-.5,z+dz]]]);
    assert.equal(first.recovery.plan.kind,'none');
    // The front shoe lands before the rear shoe leaves. Count clearance
    // above the pitched sole, not the height of the rolling ankle.
    const both=[];
    for(let i=1;i<=35;i++) {
      const f=i===1?first:tick();
      if(['left','right'].every(side=>Math.abs(clearance(f,side))<=.001)) both.push(i);
    }
    assert.deepEqual(both,[29,30]);
  });
}
