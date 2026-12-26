import test from 'node:test';
import assert from 'node:assert/strict';
import {createSolver, interactionPoints, liftPoints, bones, parents} from '../src/index.mjs';

const observer = [0,.6,1.9];
test('invalid optional companion hooks fail before a solver can advance',()=>{
  assert.throws(()=>createSolver({companion:{}}),/invalid companion/);
  assert.throws(()=>createSolver({companion:{update(){}}}),/invalid companion/);
});
const grab = (i, options={}) => ({
  id:1, seq:i+1, t:i/60, phase:i ? 'move' : 'start', bone:'leftHand', target:[0,0,0], ...options,
});
const send = (solver,i,options) => solver.step({t:i/60,observer,events:[grab(i,options)]});

function checkPose(frame) {
  assert.equal(frame.rot.length,21);
  for (const q of [...frame.rot,frame.root.rot]) {
    assert.equal(q.length,4);
    assert.ok(Math.abs(Math.hypot(...q)-1)<1e-9);
  }
  assert.ok(frame.root.pos.every(Number.isFinite));
  assert.ok(Object.values(frame.expr).every(x=>x>=0 && x<=1));
}

function checkPoints(frame) {
  assert.equal(frame.points.length,13);
  for (const point of frame.points) {
    assert.equal(point.length,3);
    assert.ok(point.every(Number.isFinite));
  }
  assert.deepEqual(frame.points[4],[0,0,0]);
  if (frame.feet) {
    assert.deepEqual(frame.points[10],frame.feet.left);
    assert.deepEqual(frame.points[11],frame.feet.right);
  }
}

test('optional interpolated joint points are hip-relative, detached and in AC_Part order', () => {
  assert.deepEqual(interactionPoints,[
    'leftHand','rightHand','leftShoulder','rightShoulder','hips','head',
    'leftElbow','rightElbow','leftKnee','rightKnee','leftAnkle','rightAnkle','chest',
  ]);
  const plain=createSolver(), extra=createSolver({includePoints:true});
  const initial=plain.step({t:0});
  assert.ok(!('points' in initial));
  assert.throws(()=>createSolver({includePoints:1}),/includePoints/);
  const frame=extra.step({t:0});
  checkPoints(frame);
  const p=frame.points;
  for (const i of [0,2,6,8,10]) assert.ok(p[i][0]>0 && p[i+1][0]<0);
  assert.ok(p[5][1]>p[12][1] && p[12][1]>0 && p[8][1]<0);
  p[0][0]=NaN;
  const wave={t:.033,observer,desktop:{wave:true}};
  const next=extra.step(wave);
  checkPoints(next);
  const {points,...pose}=next;
  assert.deepEqual(pose,plain.step(wave));
});

test('independent instances, immutable bone layout, output ownership and lifecycle', () => {
  assert.equal(bones.length,21);
  assert.deepEqual(parents,[-1,0,1,2,3,2,5,6,7,0,9,10,11,2,13,14,15,0,17,18,19]);
  assert.equal(bones[8],'leftHand');
  assert.equal(bones[16],'rightHand');
  assert.ok([bones,parents,liftPoints,interactionPoints].every(Object.isFrozen));
  const a=createSolver(), b=createSolver();
  const initial=a.step({t:0});
  assert.deepEqual(b.step({t:0}),initial);
  checkPose(initial);
  initial.rot[7][0]=NaN;
  assert.deepEqual(a.step({t:.1}),b.step({t:.1}));
  assert.equal(send(a,7,{phase:'start'}).held,'leftHand');
  assert.equal(b.step({t:7/60}).held,null);
  a.close(); a.close();
  assert.throws(()=>a.step({t:1}),/closed/);
  assert.equal(b.step({t:1}).seq,3);
});

test('validate the whole tick before applying a grip', () => {
  const solver=createSolver();
  for (const tick of [
    {t:-1}, {t:Infinity}, {observer:[0,0,NaN]}, {desktop:{pet:-1.01}}, {desktop:{invite:'hips'}},
    {desktop:{touch:'back'}}, {desktop:{wave:1}}, {events:[grab(0),grab(1,{target:new Array(3)})]},
    {events:[grab(0,{bone:'missing'})]}, {events:[grab(0,{source_to_world:[1,2,3,4]})]},
    {events:[grab(0,{stale:true})]}, {events:[grab(0,{cancelled:true})]},
  ]) assert.throws(()=>solver.step({t:0,...tick}),/invalid tick/);
  const f=solver.step({t:0});
  assert.equal(f.seq,0);
  assert.equal(f.held,null);
  assert.throws(()=>solver.step({t:0}),/invalid tick/);
  assert.throws(()=>createSolver({travelRadius:.05}),/travelRadius/);
  assert.throws(()=>createSolver({shoulderSlope:NaN}),/shoulderSlope/);
});

test('all 13 contacts can drag, only 11 lock after 600 ms', () => {
  assert.equal(new Set(interactionPoints).size,13);
  assert.deepEqual(interactionPoints.filter(p=>!liftPoints.includes(p)),['head','chest']);
  for (const bone of interactionPoints) {
    const solver=createSolver();
    for (let i=0;i<=36;i++) {
      const f=send(solver,i,{bone});
      assert.equal(f.held,bone);
      assert.equal(f.rigid,i===36 && liftPoints.includes(bone),bone);
      checkPose(f);
    }
    assert.equal(send(solver,37,{bone,lift:true,target:[.01,.01,0]}).rigid,liftPoints.includes(bone));
    assert.equal(send(solver,38,{bone,phase:'end',cancelled:true}).held,null);
  }
});

test('a drag or a gap cannot silently become a rigid grip', () => {
  const drag=createSolver(), explicit=createSolver(), gap=createSolver();
  for (let i=0;i<=65;i++) {
    assert.equal(send(drag,i,{target:[i ? .046 : 0,0,0]}).rigid,false);
    assert.equal(send(explicit,i,i ? {lift:false} : {}).rigid,false);
    const f=i>15 && i<42 ? gap.step({t:i/60}) : send(gap,i);
    assert.equal(f.rigid,false);
  }
  assert.ok(send(explicit,66,{lift:true}).rigid);
  assert.ok(send(drag,66,{lift:true}).rigid);
  for (let i=66;i<=78;i++) assert.equal(send(gap,i).rigid,i===78);
});

test('stale frames freeze position without counting dwell, eventually cancel, never re-grab', () => {
  const a=createSolver(), b=createSolver();
  for (let i=0;i<=61;i++) {
    const actual=send(a,i,i ? {stale:true,lift:true,target:[.8,1,0]} : {});
    const expected=i ? b.step({t:i/60,observer}) : send(b,0);
    assert.deepEqual(actual,expected);
    assert.equal(actual.held,i<=60 ? 'leftHand' : null);
  }
  assert.equal(send(a,62,{lift:true}).held,null);
  assert.equal(send(a,63,{phase:'start',id:2}).held,'leftHand');
  const c=createSolver();
  for (let i=0;i<=66;i++) {
    assert.equal(send(c,i,{stale:i>=24 && i<30}).rigid,i===66);
  }
});

test('the 1000 ms hold deadline is inclusive for fractional timestamps', () => {
  const s=createSolver();
  const step=(t,seq,stale=false)=>s.step({t,events:[grab(seq-1,{t,stale,lift:false})]});
  assert.equal(step(1.003,1).held,'leftHand');
  assert.equal(step(2.003,2,true).held,'leftHand');
  assert.equal(step(2.004,3,true).held,null);
});

test('drop duplicate sequence numbers, out-of-order timestamps and foreign grip events', () => {
  const s=createSolver();
  send(s,0);
  assert.equal(send(s,1,{seq:1,phase:'end'}).held,'leftHand');
  send(s,2);
  const badEnds = [{t:0},{seq:2},{id:2},{bone:'rightHand'}];
  for (const [i,opts] of badEnds.entries())
    assert.equal(send(s,i+3,{phase:'end',...opts}).held,'leftHand');
  assert.equal(send(s,7,{phase:'end',cancelled:true}).held,null);
  assert.equal(send(s,8,{phase:'start'}).held,null);
  assert.equal(send(s,9,{phase:'start',id:2}).held,'leftHand');
});

test('inverse bind rotation and optional depth mirroring give equivalent pulls', () => {
  const a=createSolver(), b=createSolver({reflectZ:false});
  const q=[0,Math.SQRT1_2,0,Math.SQRT1_2];
  for (let i=0;i<=25;i++) {
    const f=send(a,i,{target:[1-i*.004,0,0],source_to_world:i?[0,0,0,1]:q});
    const g=send(b,i,{target:[0,0,i*.004]});
    assert.equal(f.state,g.state);
    for (let j=0;j<f.rot.length;j++)
      assert.ok(f.rot[j].every((x,k)=>Math.abs(x-g.rot[j][k])<1e-9));
  }
});

test('airborne poses release foot locks and respect the host travel radius', () => {
  for (const travelRadius of [.25,1.75]) {
    const solver=createSolver({travelRadius,shoulderSlope:0,includePoints:true});
    let f;
    for (let i=0;i<=210;i++) {
      f=send(solver,i,{bone:'hips',lift:i>=10,target:[0,Math.max(0,i-15)/100,0]});
      checkPose(f);
      checkPoints(f);
      assert.ok(Math.hypot(...f.root.pos)<=travelRadius+1e-9);
    }
    assert.equal(f.state,'suspended');
    assert.equal(f.feet,undefined);
    assert.equal(f.fall,undefined);
    assert.equal(f.root.pos[1],travelRadius);
  }
});

test('both fall directions automatically release and stand up in a bare JS host', () => {
  const previous = globalThis.structuredClone;
  try {
    globalThis.structuredClone = undefined;
    for (const z of [-1.5,1.5]) {
      const solver=createSolver({includePoints:true});
      send(solver,0,{bone:'hips'});
      let f=send(solver,1,{bone:'hips',target:[0,0,z]});
      assert.equal(f.held,null);
      assert.equal(f.state,'stumble');
      const states=new Set();
      for (let i=2;i<=270;i++) {
        f=solver.step({t:i/60});
        checkPose(f);
        checkPoints(f);
        states.add(f.state);
      }
      assert.equal(states.has('lying'),z>0);
      assert.ok(states.has('rise'));
      assert.equal(f.state,'idle');
    }
  } finally {
    globalThis.structuredClone=previous;
  }
});

test('petting the head at the center is a continuous expression without a grip', () => {
  const solver=createSolver();
  let f;
  for (let i=0;i<=36;i++) f=solver.step({t:i/60,desktop:{pet:0,notice:'head'}});
  assert.ok(f.pet>.95 && f.expr.blink>.6);
  assert.equal(f.held,null);
  for (let i=37;i<=100;i++) f=solver.step({t:i/60});
  assert.ok(f.pet<.01);
});

test('touch and wave respect attention, grabbing overrides gestures and a cancelled tap is silent', () => {
  const s=createSolver();
  assert.equal(s.step({t:0,observer,desktop:{wave:true}}).state,'wave');
  assert.equal(s.step({t:.1,observer,events:[grab(0)],desktop:{wave:true,pet:.9}}).state,'hold');
  assert.equal(s.step({t:.2,observer,events:[grab(1,{phase:'end',cancelled:true})]}).state,'idle');
  const unseen=createSolver();
  assert.equal(unseen.step({t:0,observer:[0,.6,-1.9],desktop:{wave:true}}).state,'idle');
  const touched=createSolver();
  touched.step({t:0,observer,desktop:{touch:'chest'}});
  assert.equal(touched.step({t:.05,observer}).focus,'contact');
  const tap=createSolver();
  const f=tap.step({t:.5,observer,events:[grab(0,{bone:'chest'}),grab(30,{bone:'chest',phase:'end',pressSeconds:.15})]});
  assert.equal(f.state,'nod');
  const afterGap=createSolver();
  send(afterGap,0);
  assert.equal(send(afterGap,8,{phase:'end',tap:false,pressSeconds:.08}).state,'idle');
  const flick=createSolver();
  send(flick,0,{bone:'hips'});
  const thrown=send(flick,3,{phase:'end',bone:'hips',tap:false,target:[0,0,-1.5]});
  assert.equal(thrown.state,'stumble');
});

test('an invitation waits for the touch reflex, fires once, and can be accepted', () => {
  const s=createSolver();
  let f;
  for (let i=0;i<=600;i++) {
    f=s.step({t:i/60,observer,desktop:{invite:'leftHand',touch:i ? null : 'leftHand'}});
    if (i===0) assert.equal(f.offer,null);
    if (i===100) assert.equal(f.offer,'leftHand');
  }
  assert.equal(f.offer,null);
  s.step({t:10.1,observer});
  assert.equal(s.step({t:10.2,observer,desktop:{invite:'rightHand'}}).offer,'rightHand');
  const accepted=send(s,630,{phase:'start',bone:'rightHand'});
  assert.equal(accepted.held,'rightHand');
  assert.equal(accepted.offer,null);
});
