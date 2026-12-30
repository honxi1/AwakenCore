// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createPerformance} from '@awaken-core/pose-solver/performance';
import {standingFrame} from '../../examples/performance/frame.mjs';

const rates=[60,72,90,120];
function actor(hz){
  const run=createPerformance();
  run({v:1,op:'reset',seed:42});
  return (i,touches,extra={})=>{
    const frame=standingFrame(i/hz);
    const r=run({v:1,op:'step',dt:1/hz,now:i*1000/hz,frame,interaction:{touches},...extra});
    assert.equal(r.error,undefined);
    return r;
  };
}
function stroke(hz,i,hand,start,patch={}){
  return {hand,part:'head',zone:'hair',source:'index',since:start*1000/hz,depth:.01,
    point:[hand==='left'?.052:-.052,1.68,-.06+.112*(i-start)/hz],
    normal:[0,1,0],velocity:[0,0,i===start?0:.112],...patch};
}

test('a continuous stroke can change hands without replaying the approach',()=>{
  for(const hz of rates)for(const zone of ['hair','forehead'])for(const overlap of [0,.1]){
    const uninterrupted=actor(hz),relay=actor(hz),reverse=actor(hz);
    const cut=Math.round(.63*hz),on=cut-Math.round(overlap*hz);
    for(let i=0;i<hz;i++){
      const a=stroke(hz,i,'left',0,{zone}),b=stroke(hz,i,'right',on,{zone});
      const touches=[...(i<cut?[a]:[]),...(i>=on?[b]:[])];
      const baseline=uninterrupted(i,[a]),r=relay(i,touches);
      assert.deepEqual(reverse(i,touches.map(t=>({...t,hand:t.hand==='left'?'right':'left'})).reverse()),r);
      assert.ok(Math.abs(baseline.status.pet-r.status.pet)<(overlap?1e-7:.12));
      assert.ok(Math.abs(baseline.pose.headPitch-r.pose.headPitch)<(overlap?1e-7:.02));
      assert.equal(baseline.pose.headYaw,r.pose.headYaw);
      for(const joint of ['hips','head','leftHand','rightHand'])assert.deepEqual(baseline.pose[joint],r.pose[joint]);
    }
  }
});

test('lost contact, a tap, suspension, a grip or a new site has no preceding stroke',()=>{
  for(const hz of [60,120])for(const kind of ['gap','tap','delay','suspend','grip','zone','source','paused']){
    const both=actor(hz),left=actor(hz),right=actor(hz);
    const cut=Math.round(.63*hz),on=cut+Number(kind==='gap');
    for(let i=0;i<hz;i++){
      const a=stroke(hz,i,'left',0),b=stroke(hz,i,'right',on);
      if(kind==='tap'||kind==='delay'&&i<=cut+1)b.velocity=[0,0,0];
      if(kind==='source'&&i>cut)b.source='middle';
      if(kind==='zone')b.zone='forehead';
      if(kind==='paused'&&i===cut-1)a.velocity=[0,0,0];
      const extra={};
      if(kind==='suspend'&&i===cut)extra.events=[{type:'suspend'}];
      if(kind==='grip'&&i===cut)extra.commands=[['grab','leftHand']];
      const outgoing=i<cut?[a]:[],incoming=i>=on?[b]:[];
      const x=left(i,outgoing,extra),y=right(i,incoming,extra),r=both(i,[...outgoing,...incoming],extra);
      assert.equal(r.status.pet,Math.max(x.status.pet,y.status.pet));
      assert.equal(r.pose.headPitch,Math.max(x.pose.headPitch,y.pose.headPitch));
    }
  }
});

test('the incoming hand controls its own pressure and tilt',()=>{
  for(const hz of rates){
    const both=actor(hz),left=actor(hz),right=actor(hz);
    const cut=Math.round(.63*hz);
    for(let i=0;i<hz;i++){
      const outgoing=i<cut?[stroke(hz,i,'left',0,{depth:.034,normal:[.6,.8,0]})]:[];
      const incoming=i>=cut?[stroke(hz,i,'right',cut,{depth:.001,normal:[-.6,.8,0]})]:[];
      const a=left(i,outgoing),b=right(i,incoming),r=both(i,[...outgoing,...incoming]);
      assert.ok(Math.abs(r.pose.roll-a.pose.roll-b.pose.roll)<1e-7);
      const limit=standingFrame(i/hz).pose.headPitch+.095+.055*.001/.035;
      assert.ok(r.pose.headPitch<=Math.max(a.pose.headPitch,limit)+1e-7);
    }
  }
});
