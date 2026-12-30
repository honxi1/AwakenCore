// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3} from 'three';
import {ContactSupport} from '../src/motion/contact-support.mjs';
import {createScene} from '@awaken-core/pose-solver/scene';
import {initial,supportInputs} from '../../examples/research/support-cases.mjs';

function rollPlatform({hz=80,cross=false,back=false,release=false,period=.96,travel=.036,
  angle=.6,lag=0,depth=.03,height=.32,dx=0,dy=0,carry=0}){
  const solve=createScene(),base=solve(initial).frame.pose;
  const tails=[],path=[];
  let peak=0,missing=0,firstFloor=null;
  const alter=(input,{phase,t})=>{
    if(phase!=='test')return;
    for(const key of ['left','right']){
      const sign=(key==='left'?1:-1)*(cross?-1:1);
      const wave=Math.sin(2*Math.PI*Math.min(1,Math.max(0,t-(sign===1?lag:0))/period));
      const p=input.palms[key].point;
      p[0]+=.008*wave*sign;
      if(carry)p[0]+=carry*.5*(1-Math.cos(2*Math.PI*Math.min(1,t/period)));
      p[1]+=travel*wave*sign;
      p[2]+=.008*wave;
      for(const c of input.surfaces[key]){
        c.normal=[sign*Math.sin(angle*wave),-Math.cos(angle*wave),0];
        c.depth=depth+.005*Math.sin(1.6*t);
      }
    }
    if(release&&t>.84){
      delete input.palms;
      delete input.surfaces;
    }
  };
  const options={segment:'Foot',cross,back,dx,dy};
  for(const {input,phase,t} of supportInputs(base,{hz,options,alter,height,duration:period+lag+3.5})){
    const r=solve(input);
    assert.equal(r.error,undefined);
    const {pose,support,grip,anchors}=r.frame;
    assert.ok(!grip&&!anchors?.length&&!support?.balance);
    if(phase!=='test')continue;
    const axis=pose.head.map((x,j)=>x-pose.hips[j]);
    const angle=Math.atan2(Math.hypot(axis[0],axis[2]),axis[1]);
    if(!pose.rigid?.airborne)firstFloor??=t;
    const hands=Object.values(support?.hands??{});
    if(!hands.length)missing++;
    for(const h of hands){
      assert.ok(h.normal>=0&&h.normal<=support.weight*.84+1e-7);
      assert.ok(h.friction<=h.normal*.86+1e-7);
    }
    if(release&&t>.84)assert.equal(hands.length,0);
    if(t>period+lag+3)tails.push({angle,height:pose.hips[1]-base.hips[1],count:hands.length,hips:pose.hips});
    peak=Math.max(peak,angle);
    path.push([...pose.hips,...pose.head,...pose.leftAnkle,...pose.rightAnkle]);
  }
  return {peak,tails,path,firstFloor,missing};
}

test('two settled distal supports can recover a rocking platform without a delayed overturn',()=>{
  for(const hz of [55,80,100]){
    const a=rollPlatform({hz,back:hz===80});
    assert.equal(a.missing,0,hz+' Hz lost pressure after rocking');
    assert.equal(a.firstFloor,null);
    assert.ok(a.peak<.55);
    assert.ok(a.tails.every(r=>r.angle<.35&&r.count===2&&r.height>.16));
    const last=a.tails.at(-1).hips;
    assert.ok(Math.hypot(...last.map((v,i)=>v-a.tails[0].hips[i]))<.01);
    const b=rollPlatform({hz,cross:true,back:hz===80});
    for(const [i,row] of a.path.entries())for(const [j,x] of row.entries())
      assert.ok(Math.abs(x-b.path[i][j])<1e-7);
  }
});

test('unequal platforms with a delayed reversal never turn a soft landing into a roll',()=>{
  for(const cross of [true,false]){
    // Keep the generated fixture verbatim. Rounding these numbers to mm
    // hides a transition between a gentle release and a delayed rollover.
    const r=rollPlatform({hz:120,back:true,cross,period:1.079301699642092,
      angle:.35667311295866966,travel:.06039819485740737,depth:.029267992693698033,
      lag:.037952931857435035,height:.29538696856237945,dx:.009726484570186586,dy:.003230555579066277});
    assert.ok(r.peak<.80,'peak tilt (rad) '+r.peak);
    assert.ok(r.tails.every(f=>f.angle<.35));
  }
});

test('steep normals and a delayed weight transfer can still release into a soft landing',()=>{
  for(const cfg of [
    {hz:96,period:1.234249235061822,angle:.6044815742178858,travel:.05159534870430266,
      depth:.036331506307044764,height:.3545492880519305,dx:-.011705890927673318,
      dy:.0035709931435412724,lag:.03942377503039704},
    {hz:100,cross:true,period:1.2231661676025252,angle:.16892574588666323,travel:.06012043223087385,
      depth:.03244897873707038,height:.29032165338634514,dx:-.0049874076144071295,
      dy:-.00032436246298020704,lag:.03217897159142982}
  ]){
    const r=rollPlatform(cfg);
    assert.ok(r.peak<Math.PI/3,cfg.hz+' Hz tilt '+r.peak);
    assert.ok(r.tails.every(f=>f.angle<.35));
  }
});

test('the same lateral motion under both feet is a carry, not a rolling platform',()=>{
  for(const hz of [60,90]){
    const r=rollPlatform({hz,period:.75,angle:0,travel:0,carry:.06});
    assert.equal(r.missing,0);
    assert.equal(r.firstFloor,null);
    assert.ok(r.tails.every(f=>f.angle<.35&&f.count===2&&f.height>.16));
  }
});

test('a foot adjustment loses all contact force as soon as both supports leave',()=>{
  const a=rollPlatform({release:true});
  assert.ok(a.firstFloor>.84&&a.firstFloor<1.35);
  assert.ok(a.tails.every(r=>Math.abs(r.height)<.05&&r.count===0));
});

test('a late catch cannot prime a foot correction, and a new grip owns its first substep',()=>{
  const velocity=new Vector3();
  const doll={up:new Vector3(.2,.98,0).normalize(),front:new Vector3(0,0,1),
    nodes:[{mass:500/9.81,v:velocity}]};
  const center=new Vector3(.065,.98,0),pads=new ContactSupport();
  pads.weight=500;pads.interval=1/60;
  pads.live=[-.12,.12].map(z=>{
    const leg={leg:true,a:.4,b:.43};
    return {leg,below:leg,shin:1,n:new Vector3(0,1,0),cursor:new Vector3(0,0,z),
      start:new Vector3(0,0,z),end:new Vector3(0,0,z),
      rest:new Vector3(),nodes:[[{p:new Vector3(0,0,z)},1]],report:{vertical:250}};
  });
  const adjust=(held=false)=>{
    const upper=new Vector3(),lower=new Vector3();
    assert.equal(pads.brace(doll,pads.live[0].leg,upper,lower,held),1);
    return upper.x+lower.x;
  };
  for(let i=0;i<48;i++)pads.balanceFeet(doll,center,2,1/240);
  assert.equal(adjust(),0);
  doll.up.set(0,1,0);
  for(let i=0;i<24;i++)pads.balanceFeet(doll,center,2,1/240);
  doll.up.set(.2,.98,0).normalize();
  pads.balanceFeet(doll,center,2,1/240);
  assert.ok(adjust()>0);
  assert.equal(adjust(true),0);
  const base=adjust();
  velocity.x=.14;
  pads.balanceFeet(doll,center,2,1/240);
  assert.ok(adjust()>base,'outward momentum needs a larger response');
  for(const pad of pads.live)pad.end.addScaledVector(velocity,pads.interval);
  pads.balanceFeet(doll,center,2,1/240);
  assert.ok(Math.abs(adjust()-base)<1e-8,'travelling together is not a disturbance');
  center.z=.075;
  pads.balanceFeet(doll,center,2,1/240);
  assert.equal(pads.footShift.z,0,'share loads along the stance, without a joint correction');
  assert.ok(Math.abs(adjust()-base)<1e-8);
  pads.balanceFeet(doll,undefined,2,1/240);
  assert.equal(adjust(),0);
});
