// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '@awaken-core/pose-solver/scene';
import {createRecorder,createTransitionStream,replay,datasetRows} from '@awaken-core/pose-solver/research';

const init={v:1,op:'init',trial:true,idleSeed:42,stationaryIdle:true,hoverReach:false};
const meta={init,scenario:'load',engine:'test',episode:'A'};
const json=v=>JSON.parse(JSON.stringify(v));
function packet(base,i){
  const height=.16*(1-Math.cos(Math.PI*Math.max(0,Math.min(1,(i-10)/56))));
  const input={v:1,op:'step',dt:1/72,capture:true,palms:{},surfaces:{}};
  for(const side of ['left','right']){
    const a=base[side+'Shoulder'],b=base[side+'Elbow'];
    const point=a.map((x,j)=>x+.1*(b[j]-x));
    point[1]+=height-.025;
    input.palms[side]={point,back:[0,-1,0]};
    input.surfaces[side]=Array.from({length:6},(_,link)=>({
      link,point,site:side+'UpperArm',depth:.034,normal:[0,-1,0],face:'palm'
    }));
  }
  return input;
}
const output=({display,samples})=>json({...display,samples});

test('118 raw scene responses, recorder output and transition playback agree through a two-hand lift',()=>{
  // This oracle MUST see the original packets before any recording projections.
  const live=createScene(),initial=live(init),base=initial.frame.pose;
  const packets=Array.from({length:118},(_,i)=>packet(base,i+1));
  const reference=packets.map(q=>json(live(structuredClone(q))));
  const high=reference.at(-1).frame;
  assert.ok(high.pose.hips[1]-base.hips[1]>.26&&high.support.load>.95);
  const recorder=createRecorder(meta),stream=createTransitionStream({...meta,initial});
  const playback=createScene();
  playback(init);
  for(const [i,q] of packets.entries()){
    const recorded=output(recorder.step(q));
    const row=stream.step(q,reference[i]);
    assert.deepEqual(recorded,reference[i],'live/recorded packet '+i);
    assert.deepEqual(json(playback(row.input)),reference[i],'live/transition packet '+i);
    assert.deepEqual(row.after.palmSupport,reference[i].frame.support??null);
    assert.deepEqual(row.before.palmSupport,reference[i-1]?.frame.support??null);
  }
  const take=json(recorder.snapshot());
  assert.deepEqual(replay(take,{reference}),{ok:true,count:118});
  // Damage both sides of the recorder in the same way. Self-consistency
  // must not be taken as evidence that the recording matches the scene.
  for(const omit of [['palms'],['palms','surfaces']]){
    const damaged=createRecorder(meta);
    for(const q of packets){
      const stripped={...q};
      for(const field of omit)delete stripped[field];
      damaged.step(stripped);
    }
    const sample=damaged.snapshot();
    assert.ok(replay(sample).ok);
    const mismatch=replay(sample,{reference});
    assert.equal(mismatch.ok,false);
    assert.equal(mismatch.index,omit.length===1?17:0);
    assert.match(mismatch.path,/^reference\./);
    const review={decision:'include',split:'test',note:'Deliberately missing hand input',reference};
    assert.throws(()=>datasetRows(sample,review).next(),/Replay mismatch/);
  }
  const noSurface={...packets[0]};
  delete noSurface.surfaces;
  assert.throws(()=>createRecorder(meta).step(noSurface));
  assert.throws(()=>replay(take,{reference:reference.slice(1)}),/reference/);
  reference[3].samples[0].pose.hips[2]+=.002;
  assert.deepEqual(replay(take,{reference}),{ok:false,index:3,path:'reference.samples.0.pose.hips.2'});
});

test('a zero-time impact, a projected head touch and measured hand vectors stay detached and private',()=>{
  const live=createScene(),initial=live(init);
  const stream=createTransitionStream({...meta,initial}),tape=createRecorder(meta);
  const secret={name:'host-private'};secret.mesh=secret;
  const q=packet(initial.frame.pose,1);
  q.dt=0;
  q.commands=[['touch','head',{projected:true}]];
  q.palms.left.camera=secret;
  Object.assign(q.surfaces.right[0],{face:'edge',velocity:[0,1,0],swept:true,impact:.75,mesh:secret});
  const reference=live(q);
  assert.equal(reference.error,undefined);
  assert.deepEqual(output(tape.step(q)),json(reference));
  const row=stream.step(q,reference);
  q.palms.left.point[0]=999;q.surfaces.right[0].velocity[1]=999;
  const stored=tape.snapshot().ticks[0].input;
  assert.deepEqual(stored.commands,[['touch','head',{projected:true}]]);
  assert.deepEqual(stored.surfaces,row.input.surfaces);
  assert.deepEqual(stored.palms,row.input.palms);
  assert.equal(stored.surfaces.right[0].impact,.75);
  assert.equal(stored.surfaces.right[0].velocity[1],1);
  assert.equal(stored.surfaces.right[0].swept,true);
  assert.notEqual(stored.palms.left.point[0],999);
  assert.doesNotMatch(JSON.stringify(row),/host-private|mesh|camera/);
  assert.deepEqual(replay(tape.snapshot(),{reference:[reference]}),{ok:true,count:1});
  assert.throws(()=>replay(tape.snapshot(),{reference:[{}]}),/reference/);
});

test('two simultaneous loads and their metadata never alias the transition cursor',()=>{
  const live=createScene(),initial=live(init),base=initial.frame.pose;
  const stream=createTransitionStream({...meta,initial});
  let last;
  for(let i=1;i<=80;i++){
    const q=packet(base,i);
    const r=live(q);
    if(i===80){
      const duplicate=structuredClone(r);
      duplicate.frame.support.hands.left.vertical=NaN;
      assert.throws(()=>stream.step(q,duplicate),/hand load/);
      r.frame.support.hands.left.render={private:true};
    }
    last=stream.step(q,r);
    if(i===80)r.frame.support.hands.right.normal=0;
  }
  assert.equal(last.index,79);
  assert.equal(last.after.palmSupport.hands.left.render,undefined);
  assert.ok(last.after.palmSupport.hands.right.normal>0);
  const previous=json(last.after);
  last.after.palmSupport.hands.right.vertical=0;
  const detach={v:1,op:'step',dt:0,palms:{},surfaces:{}};
  const next=stream.step(detach,live(detach));
  assert.deepEqual(next.before,previous);
  assert.deepEqual(next.after.palmSupport.hands,{});
});

test('reject malformed hands before accepting any commands or changing time',()=>{
  const live=createScene(),initial=live(init);
  for(const damage of [
    q=>delete q.surfaces.left,
    q=>q.palms.third=q.palms.right,
    q=>q.surfaces.left[1].link=0,
    q=>q.surfaces.right[0].normal[1]=.5,
    q=>q.surfaces.left[0].point[0]=Infinity,
    q=>q.surfaces.left[0].depth=-1,
    q=>q.commands=[['touch','head',{projected:true,mesh:{}}]],
  ]){
    const q=packet(initial.frame.pose,1);damage(q);
    assert.equal(live(q).error,'invalid_request');
    assert.throws(()=>createRecorder(meta).step(q));
  }
});
