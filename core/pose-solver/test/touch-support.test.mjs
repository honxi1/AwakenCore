import test from 'node:test';
import assert from 'node:assert/strict';
import {standingFrame} from '../../examples/performance/frame.mjs';
import {createPerformance} from '../src/performance/index.mjs';

// Apply a one-frame support during an existing reaction. Compare the
// takeover frame and the two following frames, including release inertia.
function replay(zone,flag,value){
  const player=createPerformance();
  player({v:1,op:'reset',seed:173});
  const samples=[];
  for(let n=0;n<=14;n++){
    const frame=standingFrame(n/60);
    const input={v:1,op:'step',frame,dt:1/60};
    if(n===0 && zone==='waist')
      input.interaction={tap:{part:'hips',zone,side:1,since:0}};
    if(n===0 && zone==='cheek')
      input.contact={events:['down','move'].map((type,k)=>({type,zone,side:1,delta:[k*.09,0,0]}))};
    if(n<12 && zone==='hair')
      input.interaction={press:{part:'head',zone,since:0,x:20,y:0,x0:0,y0:0,scale:500,
        moved:true,stroke:{side:1,time:n*1000/60}}};
    if(n===12)frame.pose[flag]=value;
    const {pose,portrait,status,error}=player(input);
    assert.equal(error,undefined);
    if(n>=11)samples.push({hands:[pose.leftHand,pose.rightHand],yaw:pose.headYaw,
      roll:pose.roll,pet:status.pet,portrait});
  }
  return samples;
}

for(const zone of ['hair','cheek','waist']){
  test('unilateral support and bracing preempt '+zone+' motion without reviving it',()=>{
    const free=replay(zone,'support',0);
    for(const group of ['Support','Brace']){
      const held=replay(zone,group.toLowerCase(),.5);
      assert.deepEqual(held[0],free[0]);
      assert.notDeepEqual(held[1].hands,free[1].hands);
      assert.ok(held[1].portrait.blocked);
      assert.equal(held[1].pet,0);
      for(const side of ['left','right']){
        assert.deepEqual(replay(zone,side+group,.5),held);
        assert.deepEqual(replay(zone,side+group,0),free);
      }
    }
  });
}
