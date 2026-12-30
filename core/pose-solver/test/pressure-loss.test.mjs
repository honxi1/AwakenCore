// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '@awaken-core/pose-solver/scene';
import {initial,supportInputs,rates} from '../../examples/research/support-cases.mjs';

const wave=t=>.5-.5*Math.cos(Math.PI*Math.max(0,Math.min(1,t)));
const keys=['left','right'];
const other=k=>keys.find(s=>s!==k);

function simulate({hz,segment,side='left',duration=2.2,options={},change,mirror=false}){
  const solve=createScene(),first=solve(initial).frame.pose;
  let start,previous,step=0,angle=0,last,balanced=0,missing=0;
  const history=[];
  for(const {input:q,phase,t} of supportInputs(first,{hz,duration,options:{segment,...options}})){
    if(phase==='test'){
      start??=previous.hips[1];
      change(q,t,side);
    }
    if(mirror)for(const key of ['palms','surfaces']){
      const value=q[key];
      if(!value)continue;
      q[key]={};
      for(const k of keys)if(value[k])q[key][other(k)]=value[k];
    }
    const r=solve(q);
    assert.equal(r.error,undefined);
    const {pose:p,support,anchors,grip}=r.frame;
    assert.ok(!grip&&!anchors?.length);
    if(phase==='test'){
      const axis=p.head.map((x,j)=>x-p.hips[j]);
      const slope=Math.atan2(Math.hypot(axis[0],axis[2]),axis[1]);
      angle=Math.max(angle,slope);
      step=Math.max(step,Math.hypot(...p.hips.map((x,j)=>x-previous.hips[j])));
      const hands=Object.values(support?.hands??{});
      if(!hands.length)missing++;
      if(hands.length===2)balanced++;
      for(const h of hands){
        assert.ok(h.normal>=0&&h.normal<=support.weight*.84+1e-7);
        assert.ok(h.friction<=.86*h.normal+1e-7);
      }
      history.push([...p.head,...p.hips,support?.load??0]);
    }
    previous=p;
    last=r.frame;
  }
  return {angle,step,history,missing,balanced,rise:start-first.hips[1],
    height:last.pose.hips[1]-first.hips[1],standing:!last.pose.rigid?.airborne};
}

function fade(q,t,k){
  const x=wave(t/.6);
  q.palms[k].point[1]-=.08*x;
  for(const h of q.surfaces[k])h.depth=Math.max(.002,h.depth*(1-.95*x));
}
test('a thin retreating patch cannot lever an airborne torso around the opposite palm',()=>{
  for(const segment of ['hips','Thigh','spine'])for(const hz of rates){
    const r=simulate({hz,segment,side:hz===72||hz===120?'right':'left',change:fade});
    assert.ok(r.rise>.2);
    assert.ok(r.angle<Math.PI/3,segment+' '+hz+' Hz peak angle '+r.angle);
    assert.ok(r.standing&&Math.abs(r.height)<.055);
    assert.ok(r.step<.060);
  }
});
test('a few thin samples on one or both hands do not spend a support',()=>{
  for(const hz of rates)for(const n of [1,2,3,4]){
    const r=simulate({hz,segment:'hips',duration:.8,change(q,t,side){
      if(t<=n/hz+1e-8)for(const key of n%2?[side]:keys)
        for(const h of q.surfaces[key])h.depth=.002;
    }});
    assert.ok(r.height>.2&&r.angle<.4&&r.missing===0);
    assert.ok(r.balanced>r.history.length*.85);
  }
});
test('a returning hand that is already reloading can take its turn again',()=>{
  for(const hz of [60,72,90,120]){
    const r=simulate({hz,segment:'hips',side:'right',duration:1.6,options:{depth:.025},change(q,t,k){
      const a=wave(t/.37)*(1-wave((t-.37)/.23));
      const b=wave((t-.51)/.37)*(1-wave((t-.88)/.23));
      q.palms[k].point[1]-=.026*a;
      for(const h of q.surfaces[k])h.depth=.025-.022*a;
      for(const h of q.surfaces[other(k)])h.depth=.025-.022*b;
    }});
    assert.ok(r.height>.18&&r.missing===0&&r.step<.025,hz+' Hz ended at '+r.height);
  }
});
test('swapping only the visitor hand labels leaves pressure and the trajectory unchanged',()=>{
  const spec={hz:72,segment:'hips',duration:1.5,change:fade};
  const a=simulate(spec),b=simulate({...spec,mirror:true});
  assert.equal(a.history.length,b.history.length);
  for(const [i,frame] of a.history.entries())for(const [j,v] of frame.entries())
    assert.ok(Math.abs(v-b.history[i][j])<1e-7);
});
