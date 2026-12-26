import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../src/scene/index.mjs';

test('evasive steps are bounded, optional and relinquish control when omitted',()=>{
  const scene=createScene();
  const init={v:1,op:'init',trial:true};
  const step=evade=>scene({v:1,op:'step',restYaw:0,dt:.05,
    partner:{busy:true,take:false,enabled:false,evade}});
  scene(init);
  for(let n=0;n<10;n++)step(1.4);
  assert.ok(Math.abs(step(1.4).frame.pose.hips[0])<.1);
  scene({...init,idleSeed:42});
  for(const invalid of [2,-1.7,Infinity,null,'0'])assert.equal(step(invalid).error,'invalid_request');
  for(let n=0;n<10;n++)step(-1.4);
  const moving=step(-1.4).frame;
  assert.ok(moving.pose.hips[0]<-.45 && moving.steps>0);
  for(let n=0;n<42;n++)step();
  const still=step().frame;
  assert.equal(still.state,'idle');
  assert.ok(Math.abs(still.pose.hips[0]-moving.pose.hips[0])<.26);
});
