import test from 'node:test';
import assert from 'node:assert/strict';
import {createRecorder,replay,summarize,datasetRows} from '@awaken-core/pose-solver/research';
import {createScene} from '@awaken-core/pose-solver/scene';

const options={engine:'test',scenario:'two-clocks'};
const include={split:'test',decision:'include',note:'Checks irregular packet timing'};
const json=x=>JSON.parse(JSON.stringify(x));

test('a recorded handoff detaches both command streams and replays the retiring arms',()=>{
  const recorder=createRecorder({...options,performance:true});
  const arm={shoulder:[.10,1.50,-.10],elbow:[.16,1.72,-.13],hand:[.24,1.94,-.16]};
  const commands=[['grab','leftHand',arm]];
  const presentation={commands,interaction:{retireArms:true}};
  const start=recorder.step({dt:0,commands},{presentation});
  assert.equal(start.display.frame.grip.handoff,true);
  const target=[...start.display.frame.grip.target];
  target[1]-=.04;
  recorder.step({dt:1/30,commands:[['move',target]]});
  recorder.step({dt:1/60,commands:[['release',false]]});
  arm.hand[1]=10;
  presentation.interaction.retireArms=false;
  target[1]=99;
  const take=recorder.snapshot(), first=take.ticks[0];
  assert.equal(first.input.commands[0][2].hand[1],1.94);
  assert.equal(first.presentation.commands[0][2].hand[1],1.94);
  assert.equal(first.presentation.interaction.retireArms,true);
  assert.notEqual(take.ticks[1].input.commands[0][1][1],99);
  assert.deepEqual(replay(take),{ok:true,count:3});
  first.input.commands[0][2].anchor={mesh:'host-only data'};
  assert.throws(()=>replay(take),/commands/);
});

test('a paused idle action leaves the quiet signal intact and still permits grabbing',()=>{
  const session=createRecorder({...options,scenario:'pause-idle'});
  const partner={enabled:true,busy:false,take:false,pauseIdle:true};
  const input={dt:.1,partner,observer:[0,1.55,3]};
  for(let i=0;i<310;i++){
    const {display}=session.step(input);
    assert.ok(!['look_around','check_hand'].includes(display.attention.partner.activity));
  }
  let quiet=0;
  for(let i=0;i<10;i++){
    const {display}=session.step({...input,partner:{...partner,take:true}});
    if(display.attention.partner.initiative==='quiet')quiet++;
  }
  assert.equal(quiet,1);
  const {display}=session.step({...input,commands:[['grab','leftHand']]});
  assert.equal(display.frame.grip.part,'leftHand');
  const take=session.snapshot();
  assert.equal(take.ticks[0].input.partner.pauseIdle,true);
  assert.ok(replay(take).ok);
  const scene=createScene();
  scene({v:1,op:'init',trial:true});
  assert.equal(scene({...input,v:1,op:'step',partner:{...partner,pauseIdle:'yes'}}).error,'invalid_request');
});

test('recording keeps zero-time commands, fractional clocks and substep boundaries',()=>{
  const recorder=createRecorder(options), scene=createScene();
  scene({v:1,op:'init',trial:true});
  const target=[.27,1,.2];
  const inputs=[
    {dt:0,commands:[['grab','leftHand'],['notice',null]]},
    {dt:1/240,commands:[['move',target]]},
    {dt:1/240,restYaw:.4},
    {dt:.025,observer:[1,1,2],view:[0,0,1]},
    {dt:0,observer:null,commands:[['release',false]]},
  ];
  for(const input of inputs){
    const prior=structuredClone(input);
    const actual=recorder.step(input);
    const {samples,...display}=scene({...input,v:1,op:'step',capture:true});
    assert.deepEqual(actual,{samples,display});
    assert.deepEqual(input,prior);
    actual.display.frame.pose.head[0]=999;
    if(samples.length)actual.samples[0].position[0]=999;
  }
  target[0]=999;
  const take=json(recorder.snapshot());
  assert.deepEqual(take.ticks.map(t=>t.samples.length),[0,0,1,3,0]);
  assert.equal(take.ticks[1].input.commands[0][1][0],.27);
  assert.equal(summarize(take).samples,4);
  assert.equal(take.ticks[3].display.frame.time,take.ticks[3].samples[1].time);
  assert.deepEqual(replay(take),{ok:true,count:5});
  const [header,...packets]=[...datasetRows(take,include)];
  assert.equal(header.split,'test');
  assert.equal(packets.length,5);
  assert.deepEqual(packets.flatMap(p=>p.input.commands??[]).map(c=>c[0]),['grab','notice','move','release']);
  assert.equal(packets.flatMap(p=>p.samples).length,4);
  take.ticks[3].samples[2].pose.head[1]+=1;
  assert.deepEqual(replay(take),{ok:false,index:3,path:'output.samples.2.pose.head.1'});
  assert.throws(()=>[...datasetRows(take,include)],/mismatch/);
  assert.ok(replay(recorder.snapshot()).ok);
});

test('separate performance inputs, resets and display outputs replay without host metadata',()=>{
  const extra='unrelated-private-data';
  const limb={upper:.27,fore:.26,thigh:.43,shin:.44,extra};
  const recorder=createRecorder({...options,init:{trial:true,rig:{left:limb,right:limb,extra}},performance:true});
  const partner={enabled:true,take:false,busy:false,extra};
  const press={part:'head',zone:'hair',since:5,extra};
  const view={points:{head:[12,34],extra},scale:1};
  const presentation={now:5,events:[{type:'down',x:12,y:34,extra}],interaction:{press,extra},view};
  recorder.step({dt:0,partner,extra},{presentation});
  press.since=123;
  recorder.step({dt:.02},{presentation:{now:25,events:[{type:'suspend'}]}});
  recorder.step({dt:.02},{presentation:{action:'reset'}});
  const take=recorder.snapshot();
  assert.equal(take.ticks[0].presentation.interaction.press.since,5);
  assert.ok(!JSON.stringify(take).includes(extra));
  assert.ok(replay(take).ok);
  take.ticks[1].acting.status.anger=100;
  assert.deepEqual(replay(take),{ok:false,index:1,path:'output.acting.status.anger'});
});

test('bad input, truncated traces and unreviewed selections fail closed',()=>{
  const recorder=createRecorder(options);
  assert.throws(()=>recorder.step({dt:NaN}),/Non-finite/);
  assert.throws(()=>recorder.step({dt:0,commands:[['notice',undefined]]}),/array/);
  assert.throws(()=>recorder.step({dt:0},{presentation:{}}),/disabled/);
  recorder.step({dt:0});
  assert.throws(()=>[...datasetRows(recorder.snapshot(),include)],/No physical/);
  recorder.step({dt:1/60});
  const take=recorder.snapshot();
  for(const review of [undefined,{...include,split:null},{...include,decision:'exclude'},{...include,note:' '}]){
    assert.throws(()=>[...datasetRows(take,review)],/Review/);
  }
  assert.throws(()=>replay({...take,schema:'future'}),/incomplete/);
  assert.throws(()=>replay({...take,ticks:take.ticks.slice(1)}),/incomplete/);
  const other=createRecorder({...options,performance:true});
  assert.throws(()=>other.step({dt:.1},{presentation:{events:[{}]}}),/performance/);
  assert.throws(()=>other.snapshot(),/failed/);
  assert.throws(()=>other.step({dt:0}),/failed/);
});
