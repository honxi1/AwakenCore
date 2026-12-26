import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../pose-solver/src/scene/index.mjs';
import {createPerformance} from '../pose-solver/src/performance/index.mjs';

// Reach the spontaneous beat through the public scene and presentation API.
// Send the desktop's touch + interact command pair without injecting a cue.
function stretch(age=1.4,hz=60){
  const body=createScene(),perform=createPerformance({random:()=>0});
  let reply=body({v:1,op:'init',trial:true}),out,press,tap;
  function step({dt=1/hz,down,up,commands=[],events=[],action='',change,retireArms=false}={}){
    const now=reply.clock*1000;
    if(down){
      press={part:down,zone:'fingers',since:now};
      tap=null;
      commands.push(['touch',down],['interact',false]);
      events.push({type:'down'});
    }
    if(up){
      tap={part:press.part,zone:'fingers',since:now};
      press=null;
      events.push({type:'up'});
    }
    const partner={enabled:false,busy:!!press,take:false,pauseIdle:!!out?.status.pauseIdle};
    reply=body({v:1,op:'step',dt,commands,partner,observer:[.466,1.6,3.56]});
    const {frame,attention,turning,lift,offer}=reply;
    const input={v:1,op:'step',dt,frame,now,events,commands,action,
      interaction:{press,tap,retireArms},scene:{attention,turning,lift,offer},view:{scale:300}};
    change?.(input);
    out=perform(input);
    assert.ifError(out.error);
    return out;
  }
  for(let n=0;n<1500;n++)if(step({dt:.1}).cue==='stretch')break;
  assert.equal(out.cue,'stretch');
  for(let i=0;i<Math.round(age*hz);i++)step();
  assert.equal(out.accent?.name,'stretch');
  return {step,before:out};
}

const held=sample=>sample.accent?.name==='stretch';
const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));

test('a short fingertip interruption glances toward the raised hand and continues the same stretch',()=>{
  for(const hz of [30,60,120])for(const part of ['leftHand','rightHand']){
    const {step,before}=stretch(1.4,hz);
    let current=step({down:part,retireArms:true});
    const time=before.accent.time;
    for(let i=1;i<=hz*.1;i++){
      assert.deepEqual(current.accent,before.accent);
      assert.ok(current.status.pauseIdle);
      assert.ok(distance(before.pose[part],current.pose[part])<.025);
      current=step({up:i===hz*.1});
    }
    assert.equal(current.cue,'touch-fingertips');
    assert.equal(current.accent.time,time);
    assert.ok(current.pose.gaze.x*(part==='leftHand'?1:-1)>.3);
    assert.ok(current.pose.gaze.y<0 && current.pose.headPitch<0);
    const following=step();
    assert.ok(following.accent.time>time && following.accent.time<=time+1/hz+1e-6);
    let last=following.accent.time,finished=false;
    for(let i=1;i<3*hz;i++){
      const next=step();
      assert.equal(next.cue,null);
      assert.ok(next.status.pauseIdle);
      if(!held(next)){finished=true;continue;}
      assert.ok(!finished && next.accent.time>last);
      last=next.accent.time;
    }
    assert.ok(finished && last>3.95);
  }
});

test('a same-frame tap keeps the phase once, but repeated contact ends it',()=>{
  const {step,before}=stretch();
  const tap=step({down:'leftHand',up:true});
  assert.equal(tap.cue,'touch-fingertips');
  assert.equal(tap.accent.time,before.accent.time);
  for(let i=0;i<8;i++)assert.ok(held(step()));
  assert.ok(!held(step({down:'rightHand',up:true})));
  for(let i=0;i<45;i++)assert.ok(!held(step()));
});

test('a touch before lifting, while lowering, or after the tap window never repeats the stretch',()=>{
  for(const age of [.2,2.5,3.6]){
    const {step}=stretch(age);
    assert.ok(!held(step({down:'leftHand'})));
    assert.ok(!held(step({up:true})));
    for(let i=0;i<40;i++)assert.ok(!held(step()));
  }
  for(const retireArms of [false,true]){
    const {step,before}=stretch();
    assert.ok(held(step({down:'leftHand',retireArms,dt:.05})));
    for(let i=0;i<3;i++)assert.ok(held(step({dt:.1})));
    const timeout=step({dt:.05});
    assert.ok(!held(timeout));
    const drop=before.pose.leftHand[1]-timeout.pose.leftHand[1];
    assert.ok(retireArms ? drop>.4 : drop<.1);
    for(let i=0;i<60;i++)assert.ok(!held(step()));
  }
});

test('a takeover, lost support or explicit cancellation cannot defer a stale continuation',()=>{
  for(const packet of [
    {commands:[['grab','leftHand']]},
    {commands:[['grab','leftHand'],['release',false]]},
    {change:r=>{r.interaction.press.moved=true;}},
    {change:r=>{r.frame.pose.support=true;}},
    {change:r=>{r.frame.velocity=[1,0,0];}},
    {change:r=>{r.scene.turning=true;}},
    {action:'offer',commands:[['offer','leftHand']]},
    {events:[{type:'cancel'}]},
    {events:[{type:'suspend'}]},
  ]){
    const {step}=stretch();
    assert.ok(held(step({down:'leftHand'})));
    assert.ok(!held(step(packet)));
    assert.ok(!held(step({up:true,commands:[['release',false]]})));
    for(let i=0;i<45;i++)assert.ok(!held(step()));
  }
});
