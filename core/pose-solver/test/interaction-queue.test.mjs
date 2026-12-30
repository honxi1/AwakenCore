// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '@awaken-core/pose-solver/scene';
import {createInteractionSession} from '@awaken-core/pose-solver/interaction';

function setup(){
  const solve=createScene(),first=solve({v:1,op:'init',trial:true,idleSeed:42});
  const session=createInteractionSession({...first.frame,queue(){}},
    {scale:320,bearing:0,walkRoom:[1,1],point:k=>first.frame.pose[k],pick(){return null;}});
  session.tick(0);
  return {solve,first,session};
}
const step=()=>({v:1,op:'step',dt:1/72});

test('an omitted scene queue still receives a generated command exactly once',()=>{
  for(const extra of [{},{commands:undefined},{commands:[]}]){
    const {session,first}=setup();
    const input={...step(),...extra};
    const queue=input.commands;
    session.prepare(input,{...first,canOffer:true,attention:{visible:true,partner:{initiative:'quiet'}}});
    assert.deepEqual(input.commands,[['offer',null]]);
    if(queue)assert.equal(input.commands,queue);
    const next=step();
    session.prepare(next,first);
    assert.deepEqual(next.commands,[]);
    assert.deepEqual(input.commands,[['offer',null]]);
  }
});

test('presentation accepts an immutable scene reply request without changing it',()=>{
  const draw=extra=>{
    const {solve,session}=setup();
    const input=Object.freeze({...step(),...extra});
    const {sample,acted}=session.present(solve(input),input);
    assert.deepEqual(sample.commands,[]);
    return acted;
  };
  assert.deepEqual(draw({}),draw({commands:[]}));
  assert.deepEqual(draw({commands:undefined}),draw({commands:[]}));
  const {session,first,solve}=setup();
  for(const commands of [null,false,1,{},'']){
    const bad={...step(),commands};
    assert.throws(()=>session.prepare(bad,first),TypeError);
    assert.equal(bad.commands,commands);
    assert.equal(solve(bad).error,'invalid_request');
  }
});
