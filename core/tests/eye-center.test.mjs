import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../pose-solver/src/scene/index.mjs';
import {createPerformance} from '../pose-solver/src/performance/index.mjs';
import {createRecorder,replay} from '../pose-solver/src/research/trace.mjs';

function aim(x,y,eyeCenter){
  const perform=createPerformance();
  const {frame}=createScene()({v:1,op:'init',trial:true});
  const step={v:1,op:'step',dt:1/60,frame,scene:{attention:{visible:true}},
    interaction:{hover:'head',cursor:{x,y}},
    view:{points:{head:[15,20]},eyeCenter,scale:300}};
  let reply;
  for(let i=1;i<=30;i++){
    step.frame.time=i/60;
    reply=perform(step);
    if(reply.error)return reply.error;
  }
  return reply.pose.gaze;
}

test('a measured eye line replaces the head marker offset without shifting legacy hosts',()=>{
  const center=[35,52],g=aim(...center,center);
  assert.ok(Math.abs(g.x)<.001 && Math.abs(g.y)<.001);
  assert.ok(aim(15,32,center).x<-.1 && aim(15,32,center).y<-.1);
  assert.ok(aim(55,72,center).x>.1 && aim(55,72,center).y>.1);
  assert.ok(Math.abs(aim(15,38).y)<.001);
  for(const v of [[1],[1,2,3],[1,NaN],'bad'])assert.equal(aim(0,0,v),'invalid_request');
});

test('recording owns the eye reference pixels and can replay them',()=>{
  const r=createRecorder({engine:'test',scenario:'eye-center',performance:true});
  const eyeCenter=[22,71];
  r.step({dt:1/60,observer:[0,1.6,2]},{presentation:{
    interaction:{hover:'head',cursor:{x:22,y:71}},view:{scale:300,eyeCenter}}});
  eyeCenter[0]=99;
  const take=r.snapshot();
  assert.deepEqual(take.ticks[0].presentation.view.eyeCenter,[22,71]);
  assert.equal(replay(take).ok,true);
});
