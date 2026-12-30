// SPDX-License-Identifier: AGPL-3.0-only
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '../../pose-solver/src/scene/index.mjs';
import {createInteractionSession} from '../../pose-solver/src/interaction/public.mjs';
import {spatialView} from './spatial.mjs';

function pinDuringMotion(part,zone,spatial,hz){
  const solve=createScene(),commands=[];
  let scene=solve({v:1,op:'init',trial:true,idleSeed:42,stationaryIdle:true});
  const frame={...scene.frame,queue:(...cmd)=>commands.push(cmd)};
  const view=spatialView({point:id=>frame.pose[id]});
  view.spatialPins=spatial;
  view.hit={part,zone,near:true,directGrip:true};
  const session=createInteractionSession(frame,view,{proactive:false});
  view.interaction=session.interaction;
  const dt=1/hz,[x,y]=view.project(part);
  let now=1000;
  function advance(){
    now+=dt*1000;
    session.tick(now);
    const packet={v:1,op:'step',dt,gait:'A',commands:commands.splice(0)};
    session.prepare(packet,scene);
    scene=solve(packet);
    assert.equal(scene.error,undefined);
    session.present(scene,packet);
    Object.assign(frame,scene.frame);
  }
  session.handle({type:'down',x,y,now});
  advance();
  assert.equal(frame.grip?.part,part);
  // The rendered joint still trails the controller at the release edge.
  const end=y-.052*view.scale;
  session.handle({type:'move',x,y:end,now});
  const reached=[...frame.pose[part]];
  const demand=[...session.interaction.press.pinTarget];
  assert.ok(Math.abs(demand[1]-reached[1])>.035);
  const release=session.handle({type:'up',x,y:end,shiftKey:true,now});
  const pin=release.find(c=>c[0]==='pin');
  assert.equal(pin?.[1],part);
  return {advance,frame,pin:pin[2],reached,demand};
}

test('a new spatial body pin keeps the resolved joint instead of turning drag lag into lift',()=>{
  for(const [part,zone] of [['rightElbow','forearm'],['leftElbow','upperArm'],
    ['rightShoulder','shoulder'],['hips','waist'],['hips','back'],['leftKnee','thigh'],['rightKnee','shin']]){
    for(const hz of [45,72,90,120]){
      const {advance,frame,pin,reached}=pinDuringMotion(part,zone,true,hz);
      assert.deepEqual(pin,reached,zone);
      for(let i=0;i<hz/3;i++){
        advance();
        assert.deepEqual(frame.anchors[0].target,reached);
        assert.notEqual(frame.state,'suspended',zone);
      }
    }
  }
});

test('desktop modified release and VR wrist pins keep their original requested targets',()=>{
  for(const [part,zone,spatial] of [['rightHand','palm',true],['leftHand','palm',false],
    ['rightElbow','forearm',false],['hips','back',false],['leftKnee','thigh',false]]){
    const {pin,demand}=pinDuringMotion(part,zone,spatial,72);
    assert.deepEqual(pin,demand,zone);
  }
});
