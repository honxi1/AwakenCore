// SPDX-License-Identifier: AGPL-3.0-only
// node --test core/examples/playground/test-hand-reach.mjs (Node 22.15+)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire,registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';

const require=createRequire(new URL('../../pose-solver/package.json',import.meta.url));
const {Group,Vector3:V}=require('three');
const three=pathToFileURL(require.resolve('three')).href;
const hook=registerHooks({resolve(id,context,next){
  return id==='three'?{url:three,shortCircuit:true}:next(id,context);
}});
const {HandFit,penetration}=await import('./hand-fit.mjs');
hook.deregister();

// A palm and four extended fingers supporting a limb in a narrowing slot.
// The slot closes before the real palm withdraws. Either side is clear in
// the last frame, so testing final penetration alone would miss a trapped hand.
const Y=new V(0,1,0);
const clamp=t=>Math.max(0,Math.min(1,t));
function rig(hz,yaw,sign,{slip=false,rising=false,duration=.14}={}){
  const hand=new HandFit(),key={};
  const at=(x,y,z)=>new V(sign*x,y,z).applyAxisAngle(Y,yaw);
  const approach=at(0,0,1),eye=at(.1,.55,yaw>2?-1.2:1.2);
  const cylinder=(key,x,z,r)=>({key,a:at(x,-.25,z),d:at(0,.5,0),r,inv:4});
  function frame(j,overrides={}){
    const t=j/hz-.22,ramp=clamp(t/duration);
    const p=at(0,rising ? .04*ramp : 0,.33*clamp((t-.27)/.28));
    const point=(x,y,z)=>at(x,y,z).add(p);
    const wrist=point(0,0,.05),heel=point(0,0,.03);
    const link=(a,b,r)=>({a,b,r});
    const links=[
      link(wrist,heel,.025),link(heel,p.clone(),.024),
      link(point(-.024,0,0),point(.024,0,0),.022),
      link(point(-.031,0,-.033),point(.031,0,-.033),.015)
    ];
    for(const x of [-.03,-.01,.01,.03])
      links.push(link(point(x,0,-.033),point(x,.003,-.122),.010));
    const shape={links,digits:[],model:new Group(),back:at(0,-1,0)};
    if(t<(slip ? .073 : .05)){
      const theta=.51+(slip?0:ramp*.45);
      shape.seat=at(Math.cos(theta),-Math.sin(theta),0);
      shape.approach=approach;
      shape.anchor=at(.065,slip?-.055-.05*ramp:-.033,-.016);
    }
    const x=rising ? .21 : .21-.098*ramp;
    const shells=[cylinder('chest',-.065,.03,.1),cylinder('arm',x,.02,.042)];
    const sample=Object.freeze({key,ready:true,controller:true,point:Object.freeze(p.toArray()),...overrides});
    const lengths=links.map(({a,b})=>a.distanceTo(b));
    const offset=hand.solve(sample,shape,shells,1000*j/hz,eye).clone();
    assert.deepEqual(sample.point,p.toArray());
    for(const [i,{a,b}] of links.entries())assert.ok(Math.abs(a.distanceTo(b)-lengths[i])<1e-8);
    return {links,shells,offset,t,shown:p.add(offset)};
  }
  return {hand,approach,frame};
}

function sweep(a,b,limit=.005){
  // Check between display frames as well, including the moving wall.
  for(let i=1;i<8;i++){
    const t=i/8;
    const lerp=(p,q)=>p.clone().lerp(q,t);
    const links=a.links.map((l,i)=>({a:lerp(l.a,b.links[i].a),b:lerp(l.b,b.links[i].b),r:l.r}));
    const shells=a.shells.map((h,i)=>({...h,a:lerp(h.a,b.shells[i].a)}));
    const depth=penetration(links,shells,lerp(a.offset,b.offset));
    assert.ok(depth<limit,'moving wall overlap in metres '+depth);
  }
}

for(const slip of [false,true]){
  test(slip?'a sinking support cannot carry the remaining hand behind the body':
    'a closing limb leaves each palm on its entry side, even with a turned viewer',()=>{
    for(const hz of [60,72,90,120])for(const [yaw,side] of [[0,-1],[Math.PI/2,1],[.93*Math.PI,-1]]){
      const {frame,approach}=rig(hz,yaw,side,{slip});
      let last;
      for(let j=0;j<=Math.ceil(hz*.95);j++){
        const r=frame(j);
        assert.ok(penetration(r.links,r.shells,r.offset)<.0001);
        if(last){
          assert.ok(r.shown.distanceTo(last.shown)<.06,'display jumped');
          sweep(last,r);
        }
        if(r.t>.19)assert.ok(r.shown.dot(approach)>.09,'escaped to the wrong side');
        last=r;
      }
      assert.ok(last.offset.length()<.001,'clear controller stayed displaced');
    }
  });
}

test('a rapid fold leaves room for the curve between adjacent displayed positions',()=>{
  const {frame}=rig(60,Math.PI/2,1,{duration:.095});
  let last=frame(0);
  for(let j=1;j<=57;j++){
    const r=frame(j);
    sweep(last,r,.003);
    last=r;
  }
  assert.ok(last.offset.length()<.001);
});

test('a changing joint angle during a lift does not drive a palm out of an open slot',()=>{
  const {frame,approach}=rig(90,0,1,{rising:true});
  for(let j=0;j<=34;j++){
    const r=frame(j);
    assert.ok(r.shown.dot(approach)<.04,'palm left its support during the lift');
  }
});

test('reacquiring a still palm does not mistake initial settling for the support sinking',()=>{
  const {frame,hand,approach}=rig(72,0,1,{slip:true}),replacement={};
  for(let j=0;j<16;j++)frame(j);
  for(let j=16;j<20;j++){
    const r=frame(j,{key:replacement});
    assert.ok(!hand.withdraw);
    assert.ok(r.shown.dot(approach)<.04);
  }
});

test('a grip, hand meeting, tracking change or reset cancels the pending retreat',()=>{
  for(const change of [{pressed:true},{meeting:{}},{controller:false},{key:{}},{ready:false}]){
    const {frame,hand}=rig(72,0,1);
    let j=0;
    while(j<21&&!hand.withdraw)frame(j++);
    assert.ok(hand.withdraw);
    frame(j,change);
    assert.ok(!hand.withdraw);
    hand.reset();
    assert.ok(!hand.support&&!hand.withdraw);
  }
});
