// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '@awaken-core/pose-solver/scene';
import {createBodyObserver} from '@awaken-core/pose-solver/interaction';
import {initial,supportInputs,rates,conditions,contacts} from '../../examples/research/support-cases.mjs';

test('the support fixture uses the named segment on the actor, even with crossed hands',()=>{
  const p=createScene()(initial).frame.pose;
  for(const [segment,joint] of [['Foot','rightAnkle'],['Hand','rightHand']]){
    const sample=contacts(p,.025,{segment,cross:true});
    assert.equal(sample.surfaces.left[0].site,'right'+segment);
    assert.ok(Math.hypot(...sample.palms.left.point.map((v,j)=>v-p[joint][j]))<1e-8);
  }
  assert.throws(()=>contacts(p,0,{segment:'Undefined'}));
});

function observe({catchArm=false,...params},supply=true){
  const solve=createScene(),init=solve(initial),body=createBodyObserver(init);
  const edges=[];
  let start,early,last,before,prev=init,missing=false,station,since,peakCatch=0;
  for(const {phase,input,tracking,t} of supportInputs(init.frame.pose,params)){
    if(catchArm&&phase==='test'){
      const pad=input.palms?.left;
      if(!pad)missing=true;
      else if(missing){
        // The shoulder has already descended. Meet it below the current
        // upper arm before easing back toward the original support height.
        const p=prev.frame.pose;
        station??=p.leftShoulder.map((x,i)=>x+.1*(p.leftElbow[i]-x)-(i===1?.025:0));
        since??=t;
        const blend=Math.exp(-(t-since)/.28);
        pad.point=pad.point.map((x,i)=>x+(station[i]-x)*blend);
        for(const c of input.surfaces.left)c.point=[...pad.point];
      }
    }
    const reply=solve(input);
    prev=reply;
    const support=reply.frame.support;
    if(station&&support?.hands.left)
      peakCatch=Math.max(peakCatch,support.hands.left.vertical/support.weight);
    last=body.step(input,reply,supply?{tracking}:undefined);
    if(last.edge)edges.push({phase,t,...last});
    if(phase!=='test')start={input,reply,seen:last};
    else if(!early&&t>=.2-1e-8)early={input,reply,seen:last};
    if(!before&&last.edge==='disturbed')before=JSON.stringify(last);
  }
  if(before){
    const {phase,t,...e}=edges.find(e=>e.edge==='disturbed');
    assert.equal(JSON.stringify(e),before);
  }
  const drop=start.reply.frame.pose.hips[1]-early.reply.frame.pose.hips[1];
  return {early:early.seen,drop,last,edges,solve,body,peakCatch};
}

test('the same 0.2 s descent has a different history relative to the actual supports',()=>{
  const expected=['supported','lowered','disturbed','endedNearFloor'];
  for(const hz of rates){
    const cases=conditions.map(condition=>observe({hz,condition}));
    assert.deepEqual(cases.map(x=>x.early.event.kind),expected);
    const [hold,lower,dip,land]=cases;
    assert.ok(Math.abs(lower.drop-dip.drop)<.008);
    assert.ok(Math.abs(lower.early.motion.relative)<.012&&dip.early.motion.relative>.03);
    assert.deepEqual([hold,lower,land].flatMap(x=>x.edges.filter(e=>e.edge==='disturbed')),[]);
    assert.equal(hold.early.motion.reflex,'land'); // this is not a landing event
    assert.ok(hold.early.now.airborne&&hold.early.now.settled);
    assert.equal(dip.early.now.count,1);
    assert.equal(dip.early.now.side,'right');
    assert.ok(land.early.now.nearFloor);
    assert.deepEqual(dip.edges.map(e=>e.edge),['disturbed','recovered']);
    assert.equal(dip.early.event.episode,dip.last.event.episode);
    assert.equal(dip.early.event.incident,dip.last.event.incident);
    assert.equal(dip.early.event.affected,'left');
    assert.ok(dip.last.event.recovered&&dip.last.now.settled);
    assert.ok(dip.edges[0].t<.16&&dip.edges[1].t>.4);
  }
});

test('tracking, the visitor hand and the actor side are independent observations',()=>{
  const config={hz:72,side:'right',options:{cross:true}};
  const good=observe({...config,condition:'withdraw'});
  const bad=observe({...config,condition:'lost'});
  const unknown=observe({...config,condition:'withdraw'},false);
  for(const x of [good,bad,unknown]){
    assert.equal(x.early.event.affected,'left');
    assert.equal(x.early.now.side,'right');
    assert.equal(x.early.event.kind,'disturbed');
  }
  assert.equal(good.drop,bad.drop);
  assert.deepEqual([good,bad,unknown].map(x=>x.early.event.source),['tracked','interrupted','unknown']);
});

test('a blink of two samples, a grip or a normal transfer must not interrupt the actor',()=>{
  for(const hz of [45,72,120]){
    const result=observe({hz,condition:'gap',returnAt:2.5/hz});
    assert.equal(result.last.event.kind,'supported');
    assert.deepEqual(result.edges,[]);
    let taken=false,dropped=false;
    const handoff=observe({hz,alter(q,{phase,t}){
      if(phase!=='test')return;
      if(!taken){q.commands.push(['grab','leftShoulder']);taken=true;}
      if(t<.24||!dropped){
        delete q.palms.left;delete q.surfaces.left;
        if(t>=.24){q.commands.push(['release',false]);dropped=true;}
      }
    }});
    assert.ok(!handoff.edges.some(e=>e.edge==='disturbed'));
    assert.equal(handoff.early.now.grip,'leftShoulder');
    assert.equal(handoff.last.now.count,2);
  }
});

test('two supports lost on consecutive ticks form one incident with both tracking histories',()=>{
  for(const hz of rates){
    const {last,edges}=observe({hz,alter(q,{phase,t,tracking}){
      if(phase!=='test')return;
      delete q.palms.left;delete q.surfaces.left;
      if(t>1.5/hz){
        delete q.palms.right;delete q.surfaces.right;
        tracking.right=false;
      }
    }});
    assert.deepEqual(edges.map(e=>e.edge),['disturbed','recovered']);
    assert.equal(last.event.affected,'both');
    assert.equal(last.event.source,'interrupted');
  }
});

test('losing the last rigid support after a palm takeover is observable while still in the air',()=>{
  for(const hz of rates)for(const command of ['grab','pin']){
    const {last,edges}=observe({hz,alter(q,{phase,t}){
      if(phase!=='test')return;
      if(t<1.5/hz)q.commands.push(command==='grab'?['grab','leftShoulder']:['pin','leftShoulder',[.19,1.62,.01]]);
      delete q.palms.left;delete q.surfaces.left;
      if(t>.18){delete q.palms.right;delete q.surfaces.right;}
      if(Math.round(t*hz)===Math.round(.33*hz))q.commands.push(command==='grab'?['release',false]:['unpinAll']);
    }});
    assert.deepEqual(edges.map(e=>e.edge),['disturbed','recovered']);
    assert.ok(edges[0].t>.33&&edges[0].t<.52);
    assert.equal(last.event.source,'unknown');
    assert.equal(last.event.affected,'left');
  }
});

test('a second support loss during a catch does not spend the calm time from before the loss',()=>{
  for(const [hz,delay] of [[60,28],[72,33],[120,38]]){
    const {edges,last,peakCatch}=observe({hz,duration:3,catchArm:true,alter(q,{t,phase,tracking}){
      if(phase!=='test')return;
      const age=t-1/hz;
      if(age<.18||age>=.18+delay/72-1e-7){
        delete q.palms.left;delete q.surfaces.left;
        if(age>=.18)tracking.left=false;
      }
    }});
    assert.deepEqual(edges.map(x=>x.edge),['disturbed','recovered']);
    assert.ok(peakCatch>.3);
    assert.ok(edges[1].t>.18+delay/72+.115);
    assert.equal(last.event.source,'interrupted');
    assert.ok(last.now.settled);
  }
});

test('a newly loaded palm is the reference if the other support disappears on the same tick',()=>{
  for(const delay of [4,5,6]){
    const {edges}=observe({hz:72,alter(q,{t,phase,tracking}){
      if(phase!=='test')return;
      const i=Math.round(t*72)-1;
      if(i<2){
        delete q.palms.left;delete q.surfaces.left;
        tracking.left=false;
      }
      if(i>=delay){delete q.palms.right;delete q.surfaces.right;}
    }});
    const gap=edges.find(e=>e.edge==='disturbed');
    assert.ok(gap.t-delay/72<.17);
    assert.equal(gap.event.affected,'right');
    assert.equal(gap.event.source,'tracked');
  }
});

test('a slow descent still reaches the floor without being mistaken for an ongoing hold',()=>{
  for(const hz of [60,120]){
    const {last,edges}=observe({hz,condition:'lower',lowerSeconds:3.4,duration:4,
      alter(q,{phase,t}){
        if(phase==='test'&&t>3.57){delete q.palms.left;delete q.surfaces.left;}
      }});
    assert.deepEqual(edges.map(e=>e.edge),['lowered','endedNearFloor']);
    assert.equal(last.event.affected,'left');
    assert.ok(last.now.nearFloor);
  }
});

test('a continuing contact can lose pressure without vanishing',()=>{
  for(const hz of rates)for(const segment of ['UpperArm','Thigh','chest','Calf']){
    const {edges,last}=observe({hz,options:{segment},alter(q,{phase,t}){
      if(phase!=='test')return;
      for(const hand of Object.values(q.surfaces))for(const c of hand)c.depth*=Math.max(.05,1-t/.24);
    }});
    assert.deepEqual(edges.map(e=>e.edge),['disturbed','recovered']);
    // A midline region has no actor-side label even with two player hands.
    assert.equal(edges[0].event.affected,segment==='chest'?null:'both');
    assert.ok(edges[0].t<.36);
    assert.ok(last.now.settled);
  }
});

test('one pressure glitch while braking a descent is not a sustained loss of support',()=>{
  for(const [seconds,tilt,index,width,relay] of [[.22,.035,12,1],[.14,0,17,1],
    [.46,.060,23,4],[.22,.035,12,1,true]]){
    const lower=pulse=>observe({hz:72,alter(q,{t,phase}){
      if(phase!=='test')return;
      const wave=x=>.5-.5*Math.cos(Math.PI*Math.min(1,Math.max(0,x)));
      const down=-(width===4?.095:.055)*wave(t/seconds);
      const angle=tilt*wave(width===4?(t-.55*seconds)/(.55*seconds):t/seconds);
      const i=Math.round(t*72)-index;
      for(const k of ['left','right']){
        q.palms[k].point[1]+=down+(k==='left'?-angle:angle);
        if(pulse&&k==='left'&&i>=0&&i<width||relay&&k==='right'&&i>=-4&&i<0)
          for(const c of q.surfaces[k])c.depth=.002;
      }
    }});
    const base=lower(false),flicker=lower(true);
    assert.ok(Math.abs(base.drop-flicker.drop)<.008);
    assert.ok(base.last.now.airborne&&flicker.last.now.airborne);
    assert.ok(flicker.last.now.settled);
    assert.ok(!base.edges.some(e=>e.edge==='disturbed'));
    assert.ok(!flicker.edges.some(e=>e.edge==='disturbed'));
  }
});

test('a fading palm can initiate a slip long before the opposite palm loses contact',()=>{
  for(const hz of rates)for(const [seconds,depth] of [[.16,0],[1.25,.14]])for(const side of ['left','right']){
    const {edges,last}=observe({hz,duration:seconds+1.75,alter(q,{phase,t}){
      if(phase!=='test')return;
      const f=.5-.5*Math.cos(Math.PI*Math.min(1,t/seconds));
      q.palms[side].point[1]-=depth*f;
      for(const c of q.surfaces[side])c.depth=.034-.032*f;
    }});
    const gaps=edges.filter(e=>e.edge==='disturbed');
    assert.equal(gaps.length,1);
    const [a]=gaps;
    assert.equal(a.event.affected,side);
    assert.equal(a.event.source,'tracked');
    assert.equal(last.event.affected,side);
    assert.equal(a.now.nearFloor,false);
    assert.ok(a.t<seconds+.32);
    assert.ok(last.event.recovered);
  }
});

test('the observer does not drive the scene, absorb a host reference or repeat a cancelled episode',()=>{
  const params={condition:'withdraw',returnAt:.22};
  const overhead=observe(params);
  assert.ok(overhead.last.event.recovered&&overhead.last.now.nearFloor);
  const {body,solve,last,peakCatch}=observe({...params,catchArm:true});
  assert.ok(peakCatch>.3);
  assert.equal(last.event.kind,'disturbed');
  assert.ok(last.event.recovered&&last.now.airborne);
  const q={v:1,op:'step',dt:0,commands:[['suspend']]};
  const reply=solve(q);
  const saved=structuredClone(reply);
  const clean=body.step(q,reply,{focused:false});
  assert.deepEqual(reply,saved);
  assert.equal(clean.event,null);
  assert.equal(clean.edge,null);
  assert.throws(()=>body.step(q,reply,{tracking:{left:1}}));
  assert.throws(()=>body.step(q,solve(initial)),/reset/);
});

test('an unloaded palm sweeping downward cannot conceal sag relative to the loaded palm',()=>{
  const {edges}=observe({hz:120,alter(q,{t,phase}){
    if(phase!=='test')return;
    const f=.5-.5*Math.cos(Math.PI*Math.min(1,t/.16));
    const point=q.palms.left.point.map((x,i)=>x-([.09,.08,.08][i]*f));
    q.palms.left.point=point;
    for(const c of q.surfaces.left){
      c.point=[...point];
      c.depth=.034-.032*f;
    }
  }});
  const a=edges.find(e=>e.edge==='disturbed');
  assert.equal(a.event.affected,'left');
  assert.ok(a.t<.3);
  assert.ok(a.motion.load>.75&&a.now.airborne);
});
