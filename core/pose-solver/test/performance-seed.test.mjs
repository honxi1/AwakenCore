import test from 'node:test';
import assert from 'node:assert/strict';
import {createPerformance} from '@awaken-core/pose-solver/performance';
import {standingFrame} from '../../examples/performance/frame.mjs';

// Each fall gives one chance to dust off. An in-scene reset clears the
// previous pose but keeps the random sequence running across the recording.
function dustFrames(play,falls=8){
  const frames=[];
  for(let n=0;n<falls*90;n++){
    const i=n%90,frame=standingFrame(i/60);
    if(i===1){
      frame.state='hold';
      frame.grip={part:'leftHand',wrist:true,target:frame.pose.leftHand};
    }else if(i>=2 && i<60){
      frame.state=i<30?'lying':'rise';
      frame.recovery={};
    }
    const result=play({v:1,op:'step',dt:1/60,frame,...(i===0?{action:'reset'}:{})});
    assert.equal(result.error,undefined);
    if(result.cue==='dust-off')frames.push(n+1);
  }
  return frames;
}

test('reset with the web seed replays the same dust-off frames after other recordings',()=>{
  const play=createPerformance({random:()=>1});
  function replay(seed){
    assert.deepEqual(play({v:1,op:'reset',seed}),{v:1,ok:true});
    return dustFrames(play);
  }
  const first=replay(173);
  assert.deepEqual(first,[75,255,345,705]);
  assert.deepEqual(replay(173),first);
  assert.deepEqual(replay(174),[75,165,345,435,615,705]);
  assert.deepEqual(replay(173),first);
});

test('invalid seeds preserve the sequence and an unseeded reset restores the host random source',()=>{
  const play=createPerformance({random:()=>1});
  assert.deepEqual(play({v:1,op:'reset',seed:173}),{v:1,ok:true});
  assert.deepEqual(dustFrames(play,1),[75]);
  for(const seed of [-1,2**32,1.5,null,'173']){
    assert.deepEqual(play({v:1,op:'reset',seed}),{v:1,error:'invalid_request'});
  }
  assert.deepEqual(dustFrames(play,2),[165]);
  assert.deepEqual(play({v:1,op:'reset'}),{v:1,ok:true});
  assert.deepEqual(dustFrames(play,1),[]);
});
