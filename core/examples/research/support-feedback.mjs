// SPDX-License-Identifier: AGPL-3.0-only
// Run with Node.js from core. No renderer, model, microphone or network.
import assert from 'node:assert/strict';
import {createScene} from '../../pose-solver/src/scene/index.mjs';
import {createEmbodiedPerformance} from '../../pose-solver/src/interaction/public.mjs';
import {createRecorder,replay} from '../../pose-solver/src/research/index.mjs';
import {initial,supportInputs,conditions} from './support-cases.mjs';

const text='这里风景还挺好的嘛。';
const intent={target:'partner',goal:'closer',expression:'composed'};
const partner=[0,1.7,1.25];
const hz=72;
const confirmed=[.105,.225,.394,.558,.822,.990,1.180,1.365,1.538,1.660];

function play(condition){
  const solve=createScene(),first=solve(initial);
  const role=createEmbodiedPerformance(first);
  const raw=[],reference=[];
  let turn,started,count=0,playing=false;
  const edges=[];
  for(const {phase,t,input,tracking} of supportInputs(first.frame.pose,{condition,hz,duration:2})){
    if(phase==='hold'&&t>=.18&&!turn){
      // A local stand-in for a delayed reply and an acknowledged audio start.
      turn=role.begin();
      assert.ok(role.accept(turn,{text,intent}));
      assert.ok(role.playback(turn,{started:true,count:0}));
      started=raw.length;
      playing=true;
    }
    if(playing){
      // Only this simulated device knows the word timings.
      const n=confirmed.filter(end=>end<=(raw.length-started)/hz).length;
      if(n>count){
        const done=n===confirmed.length;
        assert.ok(role.playback(turn,{count:n,done}));
        playing=!done;
        count=n;
      }
    }
    const host={partner,tracking};
    const request=role.prepare({...input,capture:true},host);
    raw.push(structuredClone(request));
    const reply=solve(request);
    assert.ok(reply.frame,reply.error);
    reference.push(JSON.parse(JSON.stringify(reply)));
    const beat=role.step(request,reply,host);
    if(beat.edge)edges.push(beat.edge);
    if(beat.stop){
      assert.equal(beat.stop,turn);
      assert.ok(playing);
      playing=false;
      assert.ok(role.playback(turn,{count,interrupted:true}));
    }
  }
  const {event,attempt,speech}=role.feedback();
  role.close();
  assert.ok(event&&attempt&&speech);
  assert.equal(speech.spoken+speech.remaining,text);
  assert.equal(speech.status,condition==='withdraw'?'interrupted':'completed');
  const expected={hold:'supported',lower:'lowered',withdraw:'disturbed',land:'endedNearFloor'};
  assert.equal(event.kind,expected[condition]);
  assert.equal(event.recovered===true,condition==='withdraw');

  // Offline audit only. The live scene above was advanced exactly once per
  // request, before the recorder had a chance to filter either hand.
  const rec=createRecorder({scenario:condition,engine:'scene-v1',init:initial,seed:42});
  for(const q of raw)rec.step(q);
  const check=replay(rec.snapshot(),{reference});
  assert.deepEqual(check,{ok:true,count:raw.length});
  return {condition,observed:edges.join(' → ')||event.kind,attempt:attempt.result,
    confirmed:speech.spoken,remaining:speech.remaining,packets:check.count};
}

console.table(conditions.map(play));
