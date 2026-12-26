import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog,groups} from '../src/performance/performance.mjs';
import {Acting,beats,faces} from '../src/performance/acting.mjs';

const pose={yaw:0,headYaw:0,headPitch:0,roll:0,gaze:{x:0,y:0,blink:0},
  leftAnkle:[.11,.08,0],rightAnkle:[-.11,.08,0]};
for(const [name,sign] of [['left',1],['right',-1]]){
  pose[name+'Shoulder']=[.19*sign,1.34,0];
  pose[name+'Elbow']=[.24*sign,1.12,.02];
  pose[name+'Hand']=[.28*sign,.91,.08];
}

// The post-fall response has its own timed motion, covered by the protest
// tests. Only exercise rows actually passed to Acting.play here.
const accents=[...catalog.values()].filter(([id])=>id!=='fall-protest');

test('trigger IDs resolve uniquely and acting accents move, preserve bone lengths and settle',()=>{
  const rows=groups.flatMap(([,entries])=>entries);
  assert.ok(accents.length>0);
  assert.equal(catalog.size,rows.length);
  for(const row of rows)assert.deepEqual(catalog.get(row[0]),row);
  const saved=structuredClone(pose);
  for(const row of accents){
    const [id,trigger,reaction,first,beat,last]=row;
    assert.ok(trigger && reaction && faces[first] && beats[beat] && faces[last],id);
    const actor=new Acting(), sample={frame:{state:'idle'},scene:{},interaction:{},t:0};
    actor.play(row,sample);
    const path=[];
    for(let i=1;i<=Math.ceil(beats[beat][0]*10)+1;i++){
      sample.t=i*.1;
      const {pose:p,weights}=actor.update(pose,sample);
      for(const value of [p.headYaw,p.headPitch,p.roll,...Object.values(p.gaze),...Object.values(weights)])
        assert.ok(Number.isFinite(value),id);
      for(const side of ['left','right']){
        assert.equal(p[side+'Ankle'],pose[side+'Ankle']);
        for(const [a,b] of [['Shoulder','Elbow'],['Elbow','Hand']]){
          const len=q=>Math.hypot(...q[side+a].map((v,j)=>v-q[side+b][j]));
          assert.ok(Math.abs(len(p)-len(pose))<1e-7,id);
        }
      }
      path.push([p,weights]);
    }
    assert.equal(actor.active,false,id);
    assert.deepEqual(path.at(-1),[pose,{}]);
    assert.ok(path.some(([,w])=>Object.values(w).some(v=>v>.05)),id);
  }
  assert.deepEqual(pose,saved);
});

test('the display performance cannot displace a held arm or a suspended or recovering body',()=>{
  for(const flags of [{state:'hold',grip:{part:'leftHand'}},{state:'rise',recovery:{}},{state:'suspended'}]){
    const base=flags.state==='suspended'?{...pose,ragdoll:1}:pose;
    for(const row of accents){
      const actor=new Acting(), s={frame:flags,scene:{},interaction:{},t:0};
      actor.play(row,s);
      s.t=.52;
      const {pose:p}=actor.update(base,s);
      for(const k of Object.keys(base).filter(k=>Array.isArray(base[k])))assert.equal(p[k],base[k],row[0]);
      if(!flags.grip)assert.equal(p.headYaw,base.headYaw);
    }
  }
});

const sample=()=>({t:0,frame:{state:'idle',pose},scene:{},interaction:{hover:'leftHand'}});
const span=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const reach=(p,q)=>Math.max(...['leftHand','rightHand','leftElbow','rightElbow'].map(k=>span(p[k],q[k])));
function checkLengths(p){
  for(const k of ['left','right']){
    for(const [a,b] of [['Shoulder','Elbow'],['Elbow','Hand']]){
      const length=q=>span(q[k+a],q[k+b]);
      assert.ok(Math.abs(length(p)-length(pose))<1e-7);
    }
    assert.equal(p[k+'Ankle'],pose[k+'Ankle']);
  }
}

test('two downward pats finish through a palm check but immediately yield to a grab',()=>{
  const actor=new Acting(),s=sample();
  actor.play(catalog.get('dust-off'),s);
  function samplePat(time){
    s.t=time*beats.dust[0];
    const p=actor.update(pose,s).pose;
    checkLengths(p);
    assert.ok(p.headPitch>.25);
    return p.leftHand;
  }
  const up=samplePat(.23),pat=samplePat(.37);
  s.scene.attention={partner:{activity:'check_hand'}};
  const rebound=samplePat(.53),second=samplePat(.66);
  assert.ok(up[1]>rebound[1] && rebound[1]>pat[1]+.08);
  assert.ok(rebound[1]>second[1]+.08 && rebound[2]>second[2]+.07);
  assert.ok(span(pat,second)<.02);
  s.frame.grip={part:'leftHand'};
  assert.equal(actor.update(pose,s).pose,pose);
  s.frame.grip=null;s.t+=.1;
  assert.equal(actor.update(pose,s).pose,pose);
});

test('preemption eases each lifted arm down while a different side starts, without cutting facial weights',()=>{
  for(const id of ['stretch','think','fix-hair','yawn','sleeve','dust-off']){
    const actor=new Acting(),s=sample();
    const row=catalog.get(id);
    actor.play(row,s);
    s.t=beats[row[4]][0]*.44;
    const last=actor.update(pose,s);
    assert.ok(reach(last.pose,pose)>.15,id);
    s.interaction.hover='rightHand';
    actor.play(catalog.get('near-miss'),s);
    const first=actor.update(pose,s);
    assert.ok(reach(last.pose,first.pose)<1e-7,id);
    for(const k of Object.keys(last.weights))assert.equal(first.weights[k],last.weights[k]);
    let previous=first.pose;
    for(let i=1;i<=Math.ceil(beats.inspect[0]*30)+2;i++){
      s.t+=1/30;
      const p=actor.update(pose,s).pose;
      assert.ok(reach(p,previous)<.1,id+' at '+i);
      checkLengths(p);
      previous=p;
    }
    assert.equal(previous,pose);
    assert.equal(actor.active,false);
  }
});

test('interrupt once or repeatedly, finish lowering the hand and track the moving shoulder',()=>{
  const actor=new Acting(),s=sample();
  actor.play(catalog.get('stretch'),s);
  s.t=1.4;
  const start=actor.update(pose,s).pose;
  const moved={...pose};
  for(const k of ['Shoulder','Elbow','Hand'])moved['left'+k]=pose['left'+k].map((v,i)=>i?v:v+.17);
  actor.interrupt();
  const p=actor.update(moved,s).pose;
  assert.ok(Math.abs(p.leftHand[0]-start.leftHand[0]-.17)<1e-7);
  for(let i=1;i<=30;i++){
    s.t+=1/30;
    actor.interrupt();
    checkLengths(actor.update(moved,s).pose);
  }
  assert.equal(actor.active,false);
  assert.equal(actor.update(moved,s).pose,moved);
});

test('an invitation, grip or recovery cancels a free gesture without restarting after release',()=>{
  for(const flags of [{state:'offer'}, {state:'hold',grip:{part:'leftHand'}}, {state:'rise',recovery:{}}]){
    const actor=new Acting(),s=sample();
    actor.play(catalog.get('stretch'),s);
    s.t=1.4;
    assert.ok(reach(actor.update(pose,s).pose,pose)>.7);
    s.t+=.033;s.frame=flags;
    assert.equal(actor.update(pose,s).pose,pose);
    s.t+=.033;s.frame={state:'idle',pose};
    assert.equal(actor.update(pose,s).pose,pose);
    assert.equal(actor.active,false);
  }
});

test('a balance cue can continue from suspension through landing, without stealing support',()=>{
  const actor=new Acting(),s=sample();
  const pinned={...pose,rigid:{},ragdoll:1};
  s.frame={state:'suspended',grip:{part:'leftHand'},pose:pinned};
  actor.play(catalog.get('launch-shock'),s);
  s.t=.1;
  actor.update(pinned,s);
  s.t=.2;s.frame={state:'landing',pose:pinned};
  const {pose:p,weights}=actor.update(pinned,s);
  assert.ok(actor.active && weights.BRW_Surprised>0);
  for(const k of ['leftHand','rightHand','leftAnkle','rightAnkle'])assert.equal(p[k],pinned[k]);
});

test('the SDK inspects its own hand once, and an almost complete turn keeps its neck limit',()=>{
  const actor=new Acting(),s=sample();
  s.scene.attention={partner:{activity:'check_hand'}};
  actor.play(catalog.get('palm-study'),s);
  s.t=.7;
  assert.equal(actor.update(pose,s).pose,pose);
  s.scene.attention=null;
  s.t=1;
  assert.equal(actor.update(pose,s).pose,pose);
  const inspecting={...pose,headYaw:.92,headPitch:.51,roll:.42,gaze:{...pose.gaze,phase:'contact'}};
  actor.play(catalog.get('guide-stance'),s);
  s.t=1.42;
  const p=actor.update(inspecting,s).pose;
  assert.ok(p.headYaw<=.94 && p.headPitch<=.54 && p.roll<=.44);
});

test('the near miss reacts with the actual hand instead of a stale tap on the opposite arm',()=>{
  const actor=new Acting(),s=sample();
  s.presencePart='rightHand';
  actor.play(catalog.get('near-miss'),s);
  s.t=.75;
  const p=actor.update(pose,s).pose;
  assert.ok(span(p.leftHand,pose.leftHand)<.01);
  assert.ok(span(p.rightHand,pose.rightHand)>.1);
});

test('head-patting keeps full tilt under focus/stroke and allows giggle shoulder bounce while held',()=>{
  const actor=new Acting(),s=sample();
  const focusPose={...pose,gaze:{...pose.gaze,phase:'contact'}};
  s.interaction={active:true,press:{part:'head',zone:'hair',side:1,stroke:{time:0,side:1}}};
  actor.play(catalog.get('touch-caress'),s);
  s.t=.4;
  const caress=actor.update(focusPose,s).pose;
  assert.ok(Math.abs(caress.roll)>.15);

  const giggleActor=new Acting(),gs=sample();
  gs.interaction={active:true,press:{part:'head',zone:'hair',side:1,stroke:{time:0,side:1}}};
  giggleActor.play(catalog.get('touch-backtrack'),gs);
  gs.t=.4;
  const giggle=giggleActor.update(pose,gs).pose;
  assert.ok(giggle.leftShoulder[1]-pose.leftShoulder[1]>.005);
});
