import test from 'node:test';
import assert from 'node:assert/strict';
import {Balance, balance} from '../src/performance/balance.mjs';

// Sparse observations at SDK state boundaries, with the intervening motion
// sampled in metres. No game, renderer or private solver is needed to replay.
function replay(part,initial,hz=30) {
  const detector=new Balance(), ids=[];
  const dt=1/hz;
  let t=0;
  let current={state:'locked',x:0,y:initial,hip:.93,head:1.6,left:.082,right:.082,
    steps:0,reflex:null,speed:0};
  function play(duration,change={}) {
    const next={...current,...change};
    const n=Math.round(duration*hz);
    for(let i=1;i<=n;i++){
      t+=dt;
      const sample=key=>current[key]+(next[key]-current[key])*i/n;
      const at=key=>[0,sample(key),0];
      const {state,steps,reflex,speed,ragdoll,seated,hop}=next;
      const grip=state==='landing' || next.released ? null : {part,rigid:true};
      const target=[sample('x'),sample('y'),-.13*sample('x')];
      const pose={rigid:{part,target,airborne:state==='suspended'||!!hop},
        hips:at('hip'),head:at('head'),leftAnkle:at('left'),rightAnkle:at('right'),
        held:grip?.part,ragdoll,seated,reflex,freeHand:reflex==='reach'?'rightHand':null};
      const frame={state,pose,steps,grip,velocity:[speed,0,0]};
      const id=detector.update({t,dt,frame});
      if(id)ids.push(id);
    }
    current=next;
    return play;
  }
  play(dt);
  return {play,ids};
}

test('grounded pins distinguish patience, deep compression, overhead reach and leg support',()=>{
  const wait=replay('leftHand',.92);
  wait.play(3);
  assert.deepEqual(wait.ids,['pin-pause']);
  const squat=replay('hips',.93);
  squat.play(.4,{hip:.68,y:.68,head:1.32});
  assert.deepEqual(squat.ids,[]);
  squat.play(.3,{hip:.49,y:.49,head:1.08})(1.5);
  assert.deepEqual(squat.ids,['compressed-stance']);
  const reach=replay('leftHand',.92);
  reach.play(1.2,{y:1.84,steps:1,right:.15})(.3,{right:.082,steps:2})(.42);
  assert.deepEqual(reach.ids,['overhead-stretch']);
  const balance=replay('leftAnkle',.082);
  balance.play(.6,{y:.51,left:.51,hip:.87})(.55)(.65,{y:.082,left:.082,hip:.93})(.5);
  assert.deepEqual(balance.ids,['single-balance','boot-reunited']);
  const hop=replay('leftKnee',.51);
  hop.play(.5,{y:.83,left:.36})(.32,{x:.35})(.11,{hop:true,right:.14,x:.45})
     (.10,{right:.082,x:.55,hop:false,steps:1});
  assert.deepEqual(hop.ids,['hop-catch']);
});

test('suspended motion distinguishes upward shock, a free reach, stillness and an interrupted descent',()=>{
  const tug=replay('leftHand',.92);
  tug.play(.23,{y:1.8})(.18,{y:2.39,state:'suspended',left:.79,right:.85,hip:1.64,head:2.1})
    (.35,{reflex:'reach'})(2.2);
  assert.deepEqual(tug.ids,['launch-shock','free-hand-reach','hanging-request']);
  for(const hz of [20,30,60]){
    const down=replay('hips',.93,hz);
    down.play(.65,{state:'suspended',y:1.49,hip:1.49,head:2.1,left:.61,right:.64})
      (.6,{y:1.04,hip:1.04,head:1.68,left:.17,right:.18})
      (.5,{y:1.43,hip:1.43,head:2.02,left:.62,right:.61});
    assert.deepEqual(down.ids,['false-touchdown']);
    down.play(.8,{y:.93,hip:.93,head:1.57,left:.082,right:.082})
      (.1,{state:'locked',ragdoll:.8})(.45,{ragdoll:0})(.2,{state:'landing'});
    assert.deepEqual(down.ids,['false-touchdown','guided-landing']);
  }
});

test('a carry only swings on reversal and sideways release needs actual momentum',()=>{
  for(const speed of [0,1.2]){
    const swing=replay('hips',.93);
    swing.play(.7,{state:'suspended',y:1.52,hip:1.52,head:2.14,left:.74,right:.71})
      (.4,{x:.83})(.25,{x:1.17});
    assert.deepEqual(swing.ids,[]);
    swing.play(.31,{x:.56})(.12,{state:'landing',released:true,speed,reflex:'land',hop:true});
    assert.deepEqual(swing.ids,['pendulum-turn',speed?'sideways-release':'high-drop']);
  }
});

test('giving a fallen body a foothold permits a rise still under the pin, or a renewed pull',()=>{
  const leg=replay('leftAnkle',.082);
  leg.play(.8,{y:1.24,left:1.24})(.24,{state:'suspended',y:1.4,left:1.4,right:.31})
    (.68,{head:.36,hip:.81,right:.44,reflex:'guard'})
    (.72,{state:'locked',ragdoll:1,head:.15,hip:.18,left:.082,right:.082,y:.082})
    (.51,{state:'rise',reflex:null,seated:true})(.4,{head:.56})
    (.22,{state:'suspended',left:.57,y:.57});
  assert.deepEqual(leg.ids,['inverted-view','anchored-rise','interrupted-rise']);
});

test('landing uses the actual brace and recovery path, without counting stages as extra reactions',()=>{
  const low=replay('hips',.93);
  low.play(.7,{state:'suspended',y:1.14,hip:1.14,head:1.75,left:.32,right:.32})
    (.19,{state:'landing',hop:true,reflex:'land',hip:.91,left:.11,right:.11})
    (.2,{hop:false,left:.082,right:.082,ragdoll:.92})(.51,{ragdoll:0});
  assert.deepEqual(low.ids,['feet-catch']);
  for(const seated of [false,true]){
    const drop=replay('leftAnkle',.082);
    drop.play(1.12,{y:1.26,left:1.26})(.6,{state:'suspended',y:1.74,left:1.74,right:.42,head:.64,hip:.91})
      (.13,{state:'landing',released:true,reflex:'brace',head:.25,hip:.81})
      (.67,{reflex:'settle',left:.18,right:.13,hip:.16,head:.15})
      (.04,{state:'rise'})(.4,{reflex:null,seated})(1.4,{head:1.18,hip:.62,seated:false});
    assert.deepEqual(drop.ids,['inverted-view','air-brace',seated?'seated-recovery':'prone-recovery']);
  }
});

test('ordinary movement is silent and one unpinned spill only counts once until recovery',()=>{
  const b=new Balance();
  function sample(t,state,kind){
    const recovery=kind?{plan:{kind},seated:kind==='none'}:null;
    return b.update({t,dt:1/30,frame:{state,pose:{},recovery}});
  }
  for(const state of ['idle','hold','walk','offer','settle','wave'])assert.equal(sample(.1,state),null);
  assert.equal(sample(.7,'stumble','pair'),'paired-catch');
  assert.equal(sample(1.5,'brace','pair'),null);
  assert.equal(sample(2.7,'rise','pair'),null);
  assert.equal(sample(4,'idle'),null);
  assert.equal(sample(5.2,'stumble','single'),'repeat-spill');
  assert.equal(sample(9,'idle'),null);
  assert.equal(sample(16,'stumble','single'),'one-palm-catch');
  assert.equal(sample(20,'idle'),null);
  assert.equal(sample(31,'stumble','none'),'missed-catch');
  assert.equal(sample(32,'lying','none'),null);
  assert.equal(new Set(balance.map(row=>row[0])).size,balance.length);
});

test('an unbalanced body near the floor is neither a deep squat nor a single-leg hold',()=>{
  const folded=replay('hips',.93);
  folded.play(.3,{hip:.41,y:.41,head:.42,ragdoll:1})(.5);
  assert.deepEqual(folded.ids,[]);
  const leg=replay('leftKnee',.51);
  leg.play(.36,{left:.46,hop:true,y:.81})(.48)
     (.4,{hop:false,ragdoll:1,hip:.16,head:.23,steps:1})(.25);
  assert.deepEqual(leg.ids,[]);
});

test('standing after a high fall or a hand brace never replays the low feet-first landing',()=>{
  for(const [start,reflex,cue] of [[.62,'land','high-drop'],[.31,'brace','air-brace']]){
    const drop=replay('hips',.93);
    drop.play(.7,{state:'suspended',y:1.3,hip:1.3,head:1.92,left:start,right:start})
      (.2,{state:'landing',reflex,hop:true,left:.1,right:.1})
      (.45,{hop:false,reflex:'settle',hip:.93,head:1.57,left:.082,right:.082});
    assert.deepEqual(drop.ids,[cue]);
  }
  for(const [id,,,from,,to] of balance) {
    for(const face of [from,to])assert.ok(!['grin','joy','proud','mischief'].includes(face),id);
  }
});

test('a support foot can hop after a brief loss of contact while the knee stays held',()=>{
  const r=replay('leftKnee',.51);
  r.play(.3,{state:'suspended',y:.84,left:.46,right:.12,ragdoll:1})
    (.24,{state:'locked',right:.08,ragdoll:.14})
    (.1,{ragdoll:0})(.15,{x:.31,hop:true,right:.14})
    (.12,{x:.42,hop:false,right:.08,steps:1});
  assert.deepEqual(r.ids,['hop-catch']);
});
