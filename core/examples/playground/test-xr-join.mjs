// SPDX-License-Identifier: AGPL-3.0-only
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire,registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {SpatialInput,spatialView} from './spatial.mjs';
import {createScene} from '../../pose-solver/src/scene/index.mjs';
import {createInteractionSession} from '../../pose-solver/src/interaction/public.mjs';

const require=createRequire(new URL('../../pose-solver/package.json',import.meta.url));
const three=pathToFileURL(require.resolve('three')).href;
const hook=registerHooks({resolve(id,ctx,next){
  return id==='three'?{url:three,shortCircuit:true}:next(id,ctx);
}});
const {HandInvitation,palmFrame}=await import('./xr-join.mjs');
hook.deregister();

function rig(sign=1){
  const side=sign===1?'left':'right',part=side+'Hand';
  const hand=sign===1?'right':'left',key={handedness:hand};
  const solve=createScene(),commands=[];
  let scene=solve({v:1,op:'init',trial:true,hoverReach:false,idleSeed:42,stationaryIdle:true}),now=100;
  const frame={...scene.frame,queue:(...c)=>commands.push(c)};
  // Deliberately separate solver wrist and displayed hand. The latter is
  // the only one the player can see, and the former still owns locomotion.
  const point=p=>{
    if(p===side+'MiddleProximal')return [sign*.235,1.18,.397];
    if(p===part&&frame.state==='offer'&&frame.pose.offer.weight>.7)return [sign*.235,1.18,.33];
    return frame.pose[p];
  };
  const view=spatialView({point}),input=new SpatialInput(view);
  input.invitation=new HandInvitation();
  const session=createInteractionSession(frame,view,{proactive:false});
  function sample(pressed=false,z=.37,x=sign*.235){
    const tip=[x,1.19,z-.10];
    return {key,hand,controller:true,point:[x,1.22,z],tips:[tip,tip,tip,tip],
      palm:{a:[x-sign*.02,1.22,z],b:[x+sign*.02,1.22,z],heel:[x,1.22,z+.035]},
      pressed,triggering:pressed,trigger:+pressed,gripping:false,squeeze:0};
  }
  function tick(s,ms=25){
    now+=ms;
    const target={part,zone:'palm',center:point(part),radius:.105};
    input.step(now,s?[s]:[],[target],session,()=>{},frame);
    session.tick(now);
    const packet={v:1,op:'step',gait:'A',observer:[0,1.6,.86],dt:Math.min(ms/1000,.1),commands:commands.splice(0)};
    session.prepare(packet,scene);scene=solve(packet);
    assert.equal(scene.error,undefined);
    session.present(scene,packet);
    Object.assign(frame,scene.frame,{anchors:scene.frame.anchors??[]});
    return packet.commands;
  }
  function reach(){
    for(let n=0;n<56;n++)tick(sample());
    assert.equal(frame.state,'offer');
    assert.equal(frame.pose.offer.side,side);
    assert.equal(frame.grip,null);
  }
  return {input,view,session,frame,sample,part,tick,reach};
}

for(const sign of [1,-1])test('reciprocal palm contact keeps the wrist free to walk '+sign,()=>{
  const {sample,tick,reach,frame,part,view,session,input}=rig(sign);
  reach();
  const p=z=>sign>0?sample(true,z):{...sample(true,z),triggering:false,trigger:0,gripping:true,squeeze:1};
  tick(p());
  assert.equal(frame.grip?.part,part);
  assert.ok(frame.grip.offered&&input.owner.hit.joined&&view.nativeDwell);
  const initial=frame.grip.target;
  for(let i=0;i<88;i++)tick(p());
  assert.equal(frame.state,'hold');
  assert.equal(session.interaction.press.locked,false);
  assert.ok(input.invitation.pose.curl>.98);
  assert.deepEqual(frame.grip.target,initial);
  for(let i=1;i<=96;i++)tick(p(.37+.009*i));
  assert.ok(frame.steps>0&&frame.position[2]>.25);
  assert.equal(frame.grip.part,part);
  tick(sample(false,1.234));
  assert.equal(frame.grip,null);
  assert.equal(input.owner,null);
  for(let i=0;i<13;i++)tick();
  assert.equal(input.invitation.pose,null);
});

test('a passing, closed, curled, remote or incomplete hand cannot request an offer',()=>{
  const {tick,sample,frame,input}=rig();
  for(let i=0;i<7;i++)tick(sample());
  for(let i=0;i<24;i++)tick({...sample(),palm:undefined});
  for(let i=0;i<22;i++)tick({...sample(),tips:[]});
  for(let i=0;i<24;i++)tick(sample(false,.9));
  for(let i=0;i<30;i++)tick(sample(true));
  for(let i=0;i<28;i++)tick({...sample(),wave:true});
  assert.equal(input.invitation.current,null);
  assert.equal(frame.state,'idle');
  assert.equal(frame.grip,null);
  assert.equal(palmFrame({palm:{a:[0,0,0],b:[1,0,0],heel:[NaN,0,0]}}),null);
});

test('waiting for her hand never creates a grab and withdrawal cancels the offer',()=>{
  const {tick,sample,frame,input,reach}=rig();
  reach();
  assert.ok(tick(sample(false,.8)).some(([op])=>op==='cancelOffer'));
  for(let i=0;i<40;i++)tick(sample(false,.8));
  assert.equal(frame.state,'idle');
  assert.equal(frame.grip,null);
  assert.equal(input.invitation.current,null);
  assert.equal(input.invitation.pose,null);
});

test('disconnect drops a joined hand and a held control cannot reacquire it',()=>{
  const {tick,sample,frame,input,reach}=rig();
  reach();tick(sample(true));tick(sample(true));
  assert.ok(frame.grip?.offered);
  tick();
  assert.equal(frame.grip,null);
  assert.equal(input.owner,null);
  for(let i=0;i<10;i++)tick(sample(true));
  assert.equal(frame.grip,null);
  assert.equal(input.invitation.current,null);
});

test('a stationary hand cannot restart the invitation after timeout or release',()=>{
  for(const accept of [false,true]){
    const {tick,sample,frame,input,reach}=rig();
    reach();
    if(accept){tick(sample(true));tick(sample(true));tick(sample());}
    for(let i=0;i<340;i++)assert.ok(!tick(sample()).some(c=>c[0]==='offer'));
    assert.equal(frame.state,'idle');
    assert.equal(input.invitation.current,null);
    tick(sample(false,.74));
    reach();
  }
});

test('ordinary direct wrist grabs keep the original lift timer',()=>{
  const {tick,sample,frame,part,input,session}=rig();
  const at=frame.pose[part];
  const raw=pressed=>({...sample(pressed),point:at,palm:undefined,tips:[]});
  tick(raw(false));tick(raw(true));
  for(let i=0;i<30;i++)tick(raw(true));
  assert.equal(input.invitation.current,null);
  assert.ok(session.interaction.press.locked);
  assert.equal(frame.grip?.part,part);
  assert.equal(frame.grip.offered,false);
});

test('pinning an accepted hand transfers ownership and cannot secretly regrab',()=>{
  const {tick,sample,frame,part,input,reach}=rig(-1);
  const key=sample().key;
  key.gamepad={connected:true,mapping:'xr-standard',buttons:Array.from({length:6},()=>({pressed:false,value:0}))};
  reach();tick(sample(true));tick(sample(true));
  key.gamepad.buttons[4]={pressed:true,value:1};
  tick(sample(true));
  assert.equal(input.owner,null);
  assert.equal(frame.anchors[0]?.part,part);
  key.gamepad.buttons[4]={pressed:false,value:0};
  for(let i=0;i<44;i++)tick(sample(true));
  tick(sample(false));
  assert.equal(input.invitation.current,null);
  assert.equal(frame.grip,null);
  assert.equal(frame.anchors.length,1);
});
