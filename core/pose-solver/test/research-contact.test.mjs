import test from 'node:test';
import assert from 'node:assert/strict';
import {createRecorder,replay} from '@awaken-core/pose-solver/research';
import {createPerformance} from '@awaken-core/pose-solver/performance';
import {stroke} from './performance-inputs.mjs';

const options={engine:'test',scenario:'desktop',performance:true};
const json=x=>JSON.parse(JSON.stringify(x));

// Compare the original unfiltered host inputs to the recorder, not just
// the recording to itself. The two players get the same scene frame.
for(const zone of ['hair','chest','lips','cheek']){
  test('live and recorded '+zone+' gestures agree after JSON transport',()=>{
    const rec=createRecorder({...options,seed:173});
    const live=createPerformance();
    live({v:1,op:'reset',seed:173});
    const event=(type,d)=>({type,zone:'cheek',side:1,delta:[d,0,0]});
    for(let n=0;n<32;n++){
      const {now,dt,interaction}=stroke(n,zone,zone==='chest'?'chest':'head');
      if(zone==='hair')interaction.press.stroke={time:now,side:.5,depth:-.8};
      if(zone==='chest')interaction.press.surface=[0,1,-.8];
      const presentation=zone==='cheek'?{now,contact:{rubThreshold:.018,
        events:n===0?[event('down',0),event('move',.022)]:n===1?[event('up',.022)]:[]}}:
        {now,interaction};
      const {display,acting}=rec.step({dt},{presentation});
      const {frame,attention,offer,turning,lift}=display;
      const expected=live({v:1,op:'step',dt,frame,scene:{attention,offer,turning,lift},...presentation});
      assert.deepEqual(json(acting),json(expected));
      if(zone==='chest'||zone==='lips'){
        assert.equal(acting.cue,null);
        assert.equal(acting.status.blush,0);
        assert.ok(!Object.hasOwn(acting.status,'chestOffset'));
      }
    }
    const take=json(rec.snapshot());
    if(zone==='cheek')assert.equal(take.ticks[1].presentation.contact.rubThreshold,.018);
    if(zone==='hair')assert.equal(take.ticks[1].presentation.interaction.press.stroke.depth,-.8);
    if(zone==='chest')assert.deepEqual(take.ticks[1].presentation.interaction.press.surface,[0,1,-.8]);
    assert.deepEqual(replay(take),{ok:true,count:32});
  });
}

test('v1 recordings retain their original fields and replay the same protective response',()=>{
  for(const [part,zone,cue] of [['chest','chest','touch-cover'],['head','lips',null]]){
    for(const style of [undefined,'cover','warm'])for(const fear of [false,true]){
      const tap={part,zone,since:0},recorder=createRecorder(options);
      const presentation={interaction:{tap,fear,...(style?{touchStyle:style}:{})}};
      const {acting}=recorder.step({dt:1/30},{presentation});
      assert.equal(acting.cue,cue);
      assert.equal(acting.status.blush,0);
      assert.ok(!Object.hasOwn(acting.status,'chestOffset'));
      const take=json(recorder.snapshot());
      assert.equal(take.schema,'awaken-research/v1');
      assert.deepEqual(take.init,{trial:true});
      assert.deepEqual(take.ticks[0].presentation,presentation);
      const saved=json(take);
      assert.deepEqual(replay(take),{ok:true,count:1});
      assert.deepEqual(take,saved);
      // Changing a compatibility hint cannot revive a disabled reaction.
      take.ticks[0].presentation.interaction.touchStyle=style==='warm'?'cover':'warm';
      assert.deepEqual(replay(take),{ok:true,count:1});
      // A real response difference must still fail verification.
      take.ticks[0].presentation.interaction.tap={part:'hips',zone:'waist',since:0};
      assert.equal(replay(take).ok,false);
    }
  }
});

test('stroke timing includes a zero timestamp and excludes the host picking graph',()=>{
  const recorder=createRecorder(options);
  for(let n=0;n<16;n++){
    const {dt,now,interaction}=stroke(n,'knee');
    interaction.press.mesh=interaction;
    recorder.step({dt},{presentation:{now,interaction}});
    interaction.press.caressTime=-1000;
  }
  const take=json(recorder.snapshot());
  assert.equal(take.ticks[0].presentation.interaction.press.caressTime,0);
  assert.equal(take.ticks[15].presentation.interaction.press.caressTime,500);
  assert.ok(take.ticks[12].acting.pose.gaze.y>.7);
  assert.deepEqual(replay(take),{ok:true,count:16});
  for(const tick of take.ticks)delete tick.presentation.interaction.press.caressTime;
  assert.equal(replay(take).ok,false);
});

test('seeded movement, available room and avoidance expressions replay together',()=>{
  const init={trial:true,idleSeed:42,hoverReach:false,stationaryIdle:true};
  const recorder=createRecorder({...options,init});
  const partner={enabled:true,busy:true,take:false,walkRoom:[1,0],evade:-1.4};
  const avoidance={phase:'run',side:-1,evade:-1.4,fear:1,disgust:0};
  for(let n=0;n<11;n++)recorder.step({dt:.05,partner,restYaw:0},{presentation:{avoidance}});
  partner.walkRoom[0]=0;
  avoidance.fear=0;
  const take=json(recorder.snapshot());
  assert.deepEqual(take.init,init);
  const last=take.ticks.at(-1);
  assert.deepEqual(last.input.partner.walkRoom,[1,0]);
  assert.equal(last.input.partner.evade,-1.4);
  assert.ok(last.display.frame.pose.hips[0]<-.45);
  assert.equal(last.presentation.avoidance.fear,1);
  assert.equal(last.acting.weights.BRW_Sorrow,.78);
  assert.deepEqual(replay(take),{ok:true,count:11});
  delete last.presentation.avoidance;
  assert.equal(replay(take).index,10);
  last.presentation.avoidance={...avoidance,disgust:2};
  assert.throws(()=>replay(take),/Invalid avoidance/);
});

test('VR pushes and the selected gait survive recording and JSON replay',()=>{
  const recorder=createRecorder({...options,init:{trial:true,idleSeed:42,stationaryIdle:true}});
  const push=[0,0,-5];
  for(let i=0;i<12;i++)recorder.step({dt:.05,gait:'B',push});
  push[2]=0;
  recorder.step({dt:.05,gait:'A'});
  const take=json(recorder.snapshot());
  assert.deepEqual(take.ticks[0].input.push,[0,0,-5]);
  assert.equal(take.ticks[0].input.gait,'B');
  assert.equal(take.ticks.at(-1).input.push,undefined);
  assert.equal(take.ticks.at(-1).input.gait,'A');
  assert.ok(take.ticks.at(-1).display.frame.position[2]<-.15);
  assert.deepEqual(replay(take),{ok:true,count:13});
  delete take.ticks[0].input.push;
  assert.equal(replay(take).index,0);
  for(const invalid of [{push:[0,1,0]},{gait:'D'}]){
    assert.throws(()=>createRecorder(options).step({dt:.05,...invalid}),/scene step/);
  }
});

test('invalid desktop fields reach the same checks as live input',()=>{
  assert.throws(()=>createRecorder({...options,init:{trial:true,idleSeed:-1}}),/initial scene/);
  for(const fields of [{evade:2},{walkRoom:[1,-1]}]){
    const partner={enabled:true,busy:false,take:false,...fields};
    assert.throws(()=>createRecorder(options).step({dt:0,partner}),/scene step/);
  }
  const presentation={interaction:{touchStyle:'unknown'}};
  assert.throws(()=>createRecorder(options).step({dt:0},{presentation}),/performance step/);
});

test('a spatial replay preserves both hands and the cheek side but drops host objects',()=>{
  const rec=createRecorder({...options,scenario:'VR'});
  const base={source:'index',since:0,point:[.04,1.57,.103],velocity:[.12,0,0],normal:[0,0,1],depth:.009};
  const touches=[{...base,hand:'left',part:'head',zone:'cheek',side:1},
    {...base,hand:'right',part:'chest',zone:'chest',point:[0,1.25,.14]}];
  const clean=json(touches);
  touches[0].mesh=touches;
  touches[1].inputSource={privateName:'device'};
  for(let i=1;i<=22;i++)rec.step({dt:.025},{presentation:{now:i*25,interaction:{touches:i<=12?touches:[]}}});
  touches[0].side=-1;touches[0].point[0]=22;
  const take=json(rec.snapshot());
  assert.deepEqual(take.ticks[0].presentation.interaction.touches,clean);
  assert.deepEqual(take.ticks.at(-1).presentation.interaction.touches,[]);
  assert.deepEqual(replay(take),{ok:true,count:22});
  take.ticks[0].presentation.interaction.touches[0].side=-1;
  assert.equal(replay(take).index,0);
});
