import assert from 'node:assert/strict';
import test from 'node:test';
import {Temper,consequences} from '../src/performance/temper.mjs';
import {protestDuration} from '../src/performance/protest-motion.mjs';
const observed=new Set();
function rehearsal(hz=30,random=()=>.9){
  const m=new Temper(random), i={},dt=1/hz;
  const s={t:0,dt,interaction:i,events:[],commands:[],view:{bearing:.13}};
  const cues=[];
  function step(state='idle',overrides={}){
    const captive=['hold','walk','locked','suspended'].includes(state);
    const rigid=['locked','suspended','landing','rise'].includes(state);
    const down=['brace','lying','rise'].includes(state);
    const p={hips:[0,down ? .18:.93,0],head:[0,down ? .32:1.59,0],
      leftAnkle:[.11,.08,0],rightAnkle:[-.11,.08,0],rigid:rigid?{}:null};
    const grip=captive?{part:'leftHand',target:[.25,1,0],wrist:true,rigid,guidance:{mode:'hold'}}:null;
    s.t+=dt;
    s.now=s.t*1000;
    s.frame={state,pose:p,grip,tension:0,velocity:[0,0,0],...overrides};
    const cue=m.update(s);
    if(cue){observed.add(cue);cues.push(cue);}
    assert.equal(m.protest,null);
    return cue;
  }
  function hold(seconds,...args){
    for(let j=0;j<Math.round(hz*seconds);j++)step(...args);
  }
  function fall(){
    step('hold');
    hold(.62,'stumble',{recovery:{}});
    hold(.65,'brace',{recovery:{}});
    hold(1,'rise',{recovery:{}});
    hold(.35);
  }
  return {s,m,i,cues,step,hold,fall};
}

test('a turn after standing postpones dusting until upright without protest',()=>{
  const {s,m,fall,hold,cues}=rehearsal(30,()=>0);
  s.scene={turning:true};
  fall();
  hold(.6,'settle');
  hold(.34);
  assert.equal(m.protest,null);
  assert.deepEqual(cues,[]);
  s.scene.turning=false;
  hold(.16);
  assert.deepEqual(cues,[]);
  hold(.26);
  assert.equal(m.protest,null);
  assert.equal(m.anger,0);
  assert.deepEqual(cues,['dust-off']);
});

for(const hz of [20,30,60]){
  test('voluntary gait, steady lock, and pulling stay calm without struggle or anger at '+hz+' Hz',()=>{
    const {hold,m,cues}=rehearsal(hz);
    hold(3,'walk',{grip:{part:'leftHand',wrist:true,target:[0,1,0],guidance:{mode:'together'}},
      tension:.46,velocity:[.5,0,0]});
    hold(.9);
    assert.deepEqual(cues,[]);
    hold(2,'locked');
    assert.equal(m.effort,null);
    hold(.7,'landing');
    hold(.5);
    assert.deepEqual(cues,[]);
    hold(.9,'walk',{tension:.95});
    assert.equal(m.effort,null);
    hold(2);
    assert.equal(m.effort,null);
    assert.equal(m.guarded,false);
    assert.equal(m.anger,0);
    assert.deepEqual(cues,[]);
  });

  test('the same suspension triggers air-resist and ends safely without protest or anger at '+hz+' Hz',()=>{
    for(const fell of [false,true]){
      const {m,cues,hold}=rehearsal(hz);
      hold(1.8,'suspended');
      assert.equal(m.effort.airborne,true);
      hold(.4,'landing',{velocity:[0,-3.1,0]});
      if(fell){
        hold(.45,'landing',{pose:{hips:[0,.16,0],head:[0,.18,0],expression:{pain:.6}}});
        hold(2.3,'rise');
      }
      hold(1);
      assert.equal(m.protest,null);
      assert.equal(m.anger,0);
      assert.equal(m.guarded,false);
      assert.deepEqual(cues,['air-resist']);
    }
  });
}

test('an assisted rise is not an unassisted impact, even when the hips are very low',()=>{
  const {hold,m}=rehearsal();
  hold(1.2,'suspended');
  hold(1,'rise',{grip:{part:'leftHand',rigid:true}});
  hold(1,'rise');
  hold(1);
  assert.equal(m.guarded,false);
});

test('a released kick tapers before contact without starting a new kick',()=>{
  const {m,hold,step}=rehearsal();
  hold(.68,'suspended');
  const {weight,age}=m.effort;
  assert.ok(weight>.55);
  const free={pose:{rigid:{airborne:true},hips:[0,1.25,0],head:[0,1.67,0]}};
  step('landing',free);
  assert.equal(m.effort.age,age);
  assert.ok(m.effort.weight>weight*.75 && m.effort.weight<weight);
  hold(.20,'landing',free);
  assert.equal(m.effort,null);
});

test('repeated falls leave no anger, protest or guarded state',()=>{
  const {m,fall,hold,cues}=rehearsal();
  fall();
  fall();
  hold(1);
  assert.equal(m.protest,null);
  assert.equal(m.anger,0);
  assert.equal(m.guarded,false);
  assert.equal(cues.filter(c=>c==='fall-protest').length,0);
});

test('wary hand recoil and anger-soothing are disabled after a fall',()=>{
  const {s,m,i,fall,step,hold,cues}=rehearsal();
  fall();
  hold(1);
  i.hover='rightHand';i.surface={zone:'palm'};i.motion={now:s.now};
  assert.equal(step(),null);
  hold(.4);
  assert.equal(m.wary,0);
  assert.equal(m.guarded,false);
  assert.deepEqual(cues,[]);
});

test('hiding clears active episode state cleanly',()=>{
  const {s,m,fall,step}=rehearsal();
  fall();
  s.events=[{type:'suspend'}];
  step();
  assert.equal(m.protest,null);
  assert.equal(m.guarded,false);
  assert.equal(m.anger,0);
});

for(const hz of [20,30,60]){
  test('one dust-off draw per completed fall once upright at '+hz+' Hz',()=>{
    let draws=0;
    const {fall,m,cues,hold}=rehearsal(hz,()=>[.39,.4][draws++]);
    fall();
    hold(.5);
    assert.equal(m.protest,null);
    assert.equal(m.guarded,false);
    assert.equal(m.anger,0);
    assert.deepEqual(cues,['dust-off']);
    assert.equal(draws,1);
    fall();
    hold(.5);
    assert.equal(draws,2);
    assert.deepEqual(cues,['dust-off']);
  });
}

test('an interrupted landing never leaves dusting queued for later',()=>{
  for(const interrupt of ['hold','cancel','suspend','reset','walk','down']){
    const {fall,s,step,hold,cues}=rehearsal(30,()=>assert.fail(interrupt));
    step('hold');
    hold(.62,'stumble',{recovery:{}});
    hold(.65,'brace',{recovery:{}});
    hold(1,'rise',{recovery:{}});
    if(interrupt==='reset')s.action='reset';
    else if(interrupt==='hold'||interrupt==='walk')step(interrupt);
    else s.events=[{type:interrupt}];
    step();
    s.events=[];s.action=null;
    hold(2);
    assert.ok(!cues.includes('dust-off'),interrupt);
  }
});

test('no dust after a safe landing, an assisted rise or a stumble without getting up',()=>{
  for(const outcome of ['landing','assisted','stumble']){
    const {step,hold,cues}=rehearsal(30,()=>assert.fail(outcome));
    step('hold');
    if(outcome==='stumble')hold(.7,'stumble',{recovery:{}});
    else if(outcome==='assisted'){
      hold(.5,'rise',{grip:{part:'leftHand',rigid:true}});
      hold(.8,'rise');
    }else hold(.7,'landing');
    hold(12);
    assert.ok(!cues.includes('dust-off'),outcome);
  }
});

test('the emotional responses and the optional follow-up have been reached',()=>{
  assert.deepEqual(observed,new Set([...consequences.map(c=>c[0]),'dust-off']));
});
