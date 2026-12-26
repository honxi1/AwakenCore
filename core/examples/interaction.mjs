// SPDX-FileCopyrightText: 2026 honxi1
// SPDX-License-Identifier: MIT

// A minimal host with an orthographic camera and one shoulder collider.
// No desktop, browser, model files, character UI or chat service is required.
import assert from 'node:assert/strict';
import {createScene} from '../pose-solver/src/scene/index.mjs';
import {createInteractionSession,createResponse} from '../pose-solver/src/interaction/public.mjs';

const init={v:1,op:'init',trial:true,idleSeed:42,hoverReach:false};
const solve=createScene();
let scene=solve(init);
const commands=[];
const body={...scene.frame,queue(...cmd){commands.push(cmd);}};
const view={
  scale:320,bearing:0,right:[1,0,0],up:[0,1,0],walkRoom:[1,1],
  point:key=>body.pose[key],
  projectPoint:([x,y])=>[480+320*x,580-320*y],
  project(key){return this.projectPoint(this.point(key));},
  pick({x,y}){
    const [u,v]=this.project('leftShoulder');
    return Math.hypot(x-u,y-v)<32?{part:'leftShoulder',zone:'shoulder'}:null;
  }
};
const session=createInteractionSession(body,view);
const recording=[];
function tick(now,dt){
  session.tick(now);
  const input={v:1,op:'step',dt,commands:commands.splice(0),observer:[0,1.6,3.6],view:[0,0,0]};
  session.prepare(input,scene);
  scene=solve(input);
  assert.ok(scene.frame,scene.error);
  const {details,acted}=session.present(scene,input);
  Object.assign(body,scene.frame);
  recording.push(structuredClone({input,details,acted}));
  return acted;
}

tick(0,0);
const [x,y]=view.project('leftShoulder');
session.handle({type:'down',now:10,x,y});
tick(50,.05);
session.handle({type:'move',now:100,x:x+12,y});
tick(100,.05);
assert.ok(session.interaction.press.caressTime && !body.grip);
session.handle({type:'move',now:150,x:x+65,y});
tick(150,.05);
assert.equal(body.grip.part,'leftShoulder');
session.handle({type:'up',now:180,x:x+65,y});
tick(200,.05);
assert.ok(!body.grip);

const repeat=createScene(),respond=createResponse();
repeat(init);
for(const {input,details,acted} of recording){
  assert.deepEqual(respond(repeat(input),input,details),acted);
}
console.log('shoulder stroke -> grab -> release, replayed',recording.length,'frames');
