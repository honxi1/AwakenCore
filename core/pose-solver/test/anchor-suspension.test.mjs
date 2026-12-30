import test from 'node:test';
import assert from 'node:assert/strict';
import {Body} from '../src/actor/body.mjs';
import {standardRig} from '../src/model/rig.mjs';
import {createScene} from '../src/scene/index.mjs';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function assertValidPose(p) {
  for (const key of ['hips','spine','chest','neck','head',
    'leftShoulder','leftElbow','leftHand','rightShoulder','rightElbow','rightHand',
    'leftHip','leftKnee','leftAnkle','rightHip','rightKnee','rightAnkle']) {
    assert.ok(Array.isArray(p[key]) && p[key].length === 3 && p[key].every(Number.isFinite), key);
  }
  for (const side of ['left', 'right']) {
    const r = standardRig[side];
    assert.ok(Math.abs(dist(p[side + 'Shoulder'], p[side + 'Elbow']) - r.upper) < 1e-4, side + ' upper');
    assert.ok(Math.abs(dist(p[side + 'Elbow'], p[side + 'Hand']) - r.fore) < 1e-4, side + ' fore');
    assert.ok(Math.abs(dist(p[side + 'Hip'], p[side + 'Knee']) - r.thigh) < 1e-4, side + ' thigh');
    assert.ok(Math.abs(dist(p[side + 'Knee'], p[side + 'Ankle']) - r.shin) < 1e-4, side + ' shin');
  }
}

function advance(body, seconds, hz = 60) {
  const steps = Math.round(seconds * hz);
  for (let i = 0; i < steps; i++) body.advance(1 / hz);
}

test('fixing both ends of a resting bone never launches or inverts the standing body', () => {
  const wrists = ['leftHand', 'rightHand'];
  for (const parts of [
    ['leftHand', 'leftElbow'], ['rightElbow', 'rightShoulder'],
    [...wrists, 'leftElbow', 'rightElbow'], ['leftKnee', 'leftAnkle'],
  ]) {
    const solve = createScene();
    let {frame} = solve({v:1, op:'init', trial:true, hoverReach:false, stationaryIdle:true, idleSeed:42});
    const pins = parts.map(p => ['pin', p, [...frame.pose[p]]]);
    const height = frame.pose.hips[1];
    for (let i = 0; i < 144; ++i) {
      const result = solve({v:1, op:'step', dt:1/72, commands:i ? [] : pins, observer:[0,1.6,1.2]});
      assert.equal(result.error, undefined);
      frame = result.frame;
      const {hips, chest} = frame.pose;
      assert.ok(Math.abs(hips[1] - height) < .08 && chest[1] - hips[1] > .32, parts+' at '+i);
      assert.notEqual(frame.state, 'suspended');
      for (const [,part,target] of pins) {
        assert.deepEqual(frame.anchors.find(a => a.part === part)?.target, target);
        assert.ok(dist(frame.pose[part], target) < .01, part);
      }
    }
  }
});

test('single hard anchor suspends without an active grip and preserves bone lengths', () => {
  const body = new Body();
  const target = [0.25, 2.25, 0];
  assert.equal(body.pin('leftHand', target), true);
  assert.equal(body.grip, null);
  advance(body, 1.5);
  assertValidPose(body.pose);
  assert.equal(body.state, 'suspended');
  assert.ok(dist(body.pose.leftHand, target) < 0.02, 'hand near target: ' + dist(body.pose.leftHand, target));
  assert.ok(body.pose.leftAnkle[1] > 0.25);
  assert.ok(body.pose.rightAnkle[1] > 0.25);
});

test('two-wrist suspension stays airborne, symmetric and bone-exact', () => {
  const body = new Body();
  const L = [0.35, 2.05, 0], R = [-0.35, 2.05, 0];
  assert.equal(body.pin('leftHand', L), true);
  assert.equal(body.pin('rightHand', R), true);
  advance(body, 2.0);
  assertValidPose(body.pose);
  assert.equal(body.state, 'suspended');
  assert.ok(dist(body.pose.leftHand, L) < 0.03);
  assert.ok(dist(body.pose.rightHand, R) < 0.03);
  assert.ok(body.pose.leftAnkle[1] > 0.2 && body.pose.rightAnkle[1] > 0.2);
  assert.ok(Math.abs(body.pose.leftAnkle[1] - body.pose.rightAnkle[1]) < 0.05);
});

test('two-ankle inverted suspension hangs under gravity without numerical instability', () => {
  const body = new Body();
  const L = [0.16, 2.1, 0.25], R = [-0.16, 2.1, 0.25];
  assert.equal(body.pin('leftAnkle', L), true);
  assert.equal(body.pin('rightAnkle', R), true);
  advance(body, 2.5);
  assertValidPose(body.pose);
  assert.equal(body.state, 'suspended');
  assert.ok(dist(body.pose.leftAnkle, L) < 0.04);
  assert.ok(dist(body.pose.rightAnkle, R) < 0.04);
  assert.ok(body.pose.head[1] < body.pose.hips[1]);
});

test('over-constrained anchors never stretch bones or produce NaN', () => {
  const body = new Body();
  assert.equal(body.pin('leftHand', [2.0, 1.5, 0]), true);
  assert.equal(body.pin('rightHand', [-2.0, 1.5, 0]), true);
  advance(body, 1.5);
  assertValidPose(body.pose);
  assert.ok(body.pose.leftHand[0] > 0.4 && body.pose.rightHand[0] < -0.4);
});

test('rope anchor allows slack and supports weight at maximum rope length', () => {
  const body = new Body();
  const anchor = [0.22, 1.9, 0];
  const rope = 0.4;
  assert.equal(body.pin('leftHand', anchor, {rope}), true);
  advance(body, 2.0);
  assertValidPose(body.pose);
  const d = dist(body.pose.leftHand, anchor);
  assert.ok(d <= rope + 0.03, 'distance within rope: ' + d);
  assert.ok(d > rope * 0.7, 'gravity pulls rope taut: ' + d);
  assert.ok(body.pose.leftHand[1] < anchor[1]);
});

test('unpin transitions smoothly to remaining anchor and unpinAll lands and rises cleanly', () => {
  const body = new Body();
  body.pin('leftHand', [0.3, 2.0, 0]);
  body.pin('rightHand', [-0.3, 2.0, 0]);
  advance(body, 1.0);
  assert.equal(body.pinned.length, 2);

  assert.equal(body.unpin('rightHand'), true);
  assert.equal(body.pinned.length, 1);
  advance(body, 0.8);
  assertValidPose(body.pose);
  assert.equal(body.state, 'suspended');

  assert.equal(body.unpinAll(), true);
  assert.equal(body.pinned.length, 0);
  assert.equal(body.state, 'landing');
  advance(body, 5.0);
  assertValidPose(body.pose);
  assert.equal(body.anchors, null);
  assert.equal(body.state, 'idle');
});

test('createScene handles pin, unpin, unpinAll commands, snapshots and validation', () => {
  const scene = createScene();
  assert.equal(scene({v:1, op:'init'}).v, 1);
  assert.deepEqual(scene({v:1, op:'step', dt:1/60, commands:[['pin','unknown',[0,1,0]]]}), {v:1, error:'invalid_request'});
  assert.deepEqual(scene({v:1, op:'step', dt:1/60, commands:[['pin','leftHand',[0,1,0],{rope:-1}]]}), {v:1, error:'invalid_request'});
  assert.deepEqual(scene({v:1, op:'step', dt:1/60, commands:[['unpin','bad']]}), {v:1, error:'invalid_request'});

  const s1 = scene({v:1, op:'step', dt:1/60, commands:[
    ['pin','leftHand',[0.3,2.0,0]],
    ['pin','rightHand',[-0.3,2.0,0],{rope:0.25}],
  ]});
  assert.equal(s1.v, 1);
  assert.equal(s1.frame.anchors.length, 2);
  assert.deepEqual(s1.frame.anchors[1], {part:'rightHand', target:[-0.3,2.0,0], rope:0.25});

  for (let i = 0; i < 60; i++) {
    const r = scene({v:1, op:'step', dt:1/60});
    if (i >= 30) assert.equal(r.frame.state, 'suspended');
  }
  const s2 = scene({v:1, op:'step', dt:1/60, commands:[['unpin','leftHand']]});
  assert.equal(s2.frame.anchors.length, 1);
  assert.ok(s2.frame.exertion && Number.isFinite(s2.frame.exertion.fatigue));
  const s3 = scene({v:1, op:'step', dt:1/60, commands:[['unpinAll']]});
  assert.equal(s3.frame.anchors, undefined);
  assert.equal(s3.frame.state, 'landing');
});

test('cruciform suspension builds fatigue, intermittent struggle peaks, head droop, breathing, and recovers on release', () => {
  const body = new Body();
  body.pin('leftHand', [0.65, 1.95, 0]);
  body.pin('rightHand', [-0.65, 1.95, 0]);
  const trace = [];
  for (let i = 0; i < 30 * 60; i++) {
    body.advance(1 / 60);
    if (i % 6 === 0) {
      assertValidPose(body.pose);
      trace.push({
        t: i / 60,
        fatigue: body.exertion.fatigue,
        struggle: body.exertion.struggle,
        breath: body.exertion.breath,
        headDroop: body.exertion.headDroop,
        blink: body.pose.gaze.blink,
        oh: body.pose.expression.oh,
      });
    }
  }
  const end = trace.at(-1);
  assert.ok(end.fatigue > 0.6, 'fatigue accumulates: ' + end.fatigue);
  assert.ok(end.headDroop > 0.4, 'head droops when fatigued: ' + end.headDroop);
  assert.ok(end.blink > 0.3, 'eyelids droop when fatigued: ' + end.blink);
  const ohs = trace.slice(-60).map(x => x.oh);
  assert.ok(Math.max(...ohs) - Math.min(...ohs) > 0.1, 'breath modulates expression.oh');

  const earlyPeak = Math.max(...trace.filter(x => x.t < 8).map(x => x.struggle));
  const latePeak = Math.max(...trace.filter(x => x.t > 20).map(x => x.struggle));
  const midRest = Math.min(...trace.filter(x => x.t > 4 && x.t < 6.5).map(x => x.struggle));
  assert.ok(earlyPeak > 0.5, 'early struggle burst: ' + earlyPeak);
  assert.ok(midRest < 0.05, 'rest valley between bursts: ' + midRest);
  assert.ok(latePeak > 0.1 && latePeak < earlyPeak, 'late burst weaker than early: ' + latePeak + ' vs ' + earlyPeak);

  const beforeDrop = body.exertion.fatigue;
  body.unpinAll();
  advance(body, 2.5);
  assert.ok(body.exertion === null || body.exertion.fatigue < beforeDrop, 'fatigue recovers after release');
});

test('sequential multi-anchor grab and pin clears body.grip without locking further grabs', () => {
  const body = new Body();
  assert.equal(body.pin('leftHand', [0.45, 1.85, 0]), true);
  assert.equal(body.grip, null);

  assert.equal(body.grab('rightHand', [-0.45, 1.85, 0]), true);
  assert.equal(body.grip?.part, 'rightHand');
  assert.equal(body.pin('rightHand', [-0.45, 1.85, 0]), true);
  assert.equal(body.grip, null);

  assert.equal(body.grab('leftAnkle', [0.18, 0.55, 0]), true);
  assert.equal(body.move([0.24, 0.65, 0]), true);
  assert.equal(body.pin('leftAnkle', [0.24, 0.65, 0]), true);
  assert.equal(body.pinned.length, 3);
  assert.equal(body.grip, null);
  advance(body, 0.5);
  assertValidPose(body.pose);
});

test('pinning at standing height keeps standing support until lifted overhead', () => {
  const body = new Body();
  const lStart = [...body.pose.leftHand];
  const rStart = [...body.pose.rightHand];

  assert.equal(body.pin('leftHand', lStart), true);
  advance(body, 1.0);
  assertValidPose(body.pose);
  assert.equal(body.state, 'locked');
  assert.ok(body.pose.hips[1] > 0.80, 'single standing pin stays upright: ' + body.pose.hips[1]);
  assert.ok(body.pose.leftAnkle[1] < 0.14 && body.pose.rightAnkle[1] < 0.14);

  assert.equal(body.pin('rightHand', rStart), true);
  advance(body, 1.0);
  assertValidPose(body.pose);
  assert.equal(body.state, 'locked');
  assert.ok(body.pose.hips[1] > 0.75, 'two standing pins stay upright: ' + body.pose.hips[1]);

  assert.equal(body.pin('leftHand', [0.35, 2.05, 0]), true);
  assert.equal(body.pin('rightHand', [-0.35, 2.05, 0]), true);
  advance(body, 1.2);
  assertValidPose(body.pose);
  assert.equal(body.state, 'suspended');
  assert.ok(body.pose.leftAnkle[1] > 0.16 && body.pose.rightAnkle[1] > 0.16);
});

test('single-wrist suspension damps axial yaw spin without rapid spinning', () => {
  const body = new Body();
  assert.equal(body.pin('leftHand', [0.25, 2.2, 0]), true);
  let prev = body.pose.yaw;
  let totalYaw = 0;
  let steadyYaw = 0;
  let steadyMaxRate = 0;
  for (let i = 0; i < 300; i++) {
    body.advance(1 / 60);
    assertValidPose(body.pose);
    let dy = body.pose.yaw - prev;
    while (dy > Math.PI) dy -= 2 * Math.PI;
    while (dy < -Math.PI) dy += 2 * Math.PI;
    totalYaw += Math.abs(dy);
    if (i >= 90) {
      steadyYaw += Math.abs(dy);
      steadyMaxRate = Math.max(steadyMaxRate, Math.abs(dy) * 60);
    }
    prev = body.pose.yaw;
  }
  assert.ok(totalYaw < 8.0, 'total yaw too large: ' + totalYaw);
  assert.ok(steadyYaw < 4.0, 'steady-state yaw too large: ' + steadyYaw);
  assert.ok(steadyMaxRate < 5.0, 'steady-state yaw rate too fast: ' + steadyMaxRate);
});

test('two-point suspension damps hinge-axis spinning and somersaulting across configs', () => {
  const wrap = d => {
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return d;
  };
  const cases = [
    ['2hands_narrow', 'leftHand', [0.15, 2.1, 0], 'rightHand', [-0.15, 2.1, 0]],
    ['hand_ankle_opp', 'leftHand', [0.3, 2.0, 0], 'rightAnkle', [-0.3, 1.4, 0]],
    ['2hands_asym', 'leftHand', [0.4, 2.1, 0], 'rightHand', [-0.2, 1.6, 0]],
  ];
  for (const [label, p1, t1, p2, t2] of cases) {
    const body = new Body();
    assert.equal(body.pin(p1, t1), true);
    assert.equal(body.pin(p2, t2), true);
    let prevY = body.pose.yaw, prevL = body.pose.lean, prevR = body.pose.roll;
    let steadyYaw = 0, steadyLean = 0, steadyRoll = 0;
    for (let i = 0; i < 360; i++) {
      body.advance(1 / 60);
      assertValidPose(body.pose);
      if (i >= 120) {
        steadyYaw += Math.abs(wrap(body.pose.yaw - prevY));
        steadyLean += Math.abs(wrap(body.pose.lean - prevL));
        steadyRoll += Math.abs(wrap(body.pose.roll - prevR));
      }
      prevY = body.pose.yaw;
      prevL = body.pose.lean;
      prevR = body.pose.roll;
    }
    assert.ok(steadyYaw < 3.0, label + ' steadyYaw=' + steadyYaw.toFixed(2));
    assert.ok(steadyLean < 4.0, label + ' steadyLean=' + steadyLean.toFixed(2));
    assert.ok(steadyRoll < 4.0, label + ' steadyRoll=' + steadyRoll.toFixed(2));
  }
});

test('near-ground upright suspension activates tiptoe footing search and downward gaze', () => {
  const body = new Body();
  assert.equal(body.pin('leftHand', [0.22, 1.98, 0]), true);
  assert.equal(body.pin('rightHand', [-0.22, 1.98, 0]), true);
  advance(body, 2.2);
  assertValidPose(body.pose);
  assert.equal(body.state, 'suspended');
  const ex = body.pose.exertion;
  assert.ok(ex, 'expected exertion snapshot');
  assert.equal(ex.posture, 'upright');
  assert.ok(ex.groundReach > 0.2, 'expected groundReach > 0.2, got ' + ex.groundReach);
  assert.ok(body.pose.gaze.y > 0.1, 'expected downward gaze toward feet, got ' + body.pose.gaze.y);
});

test('two-ankle z=0 suspension flips head-down and braces hands when head approaches floor', () => {
  const body = new Body();
  assert.equal(body.pin('leftAnkle', [0.16, 1.85, 0]), true);
  assert.equal(body.pin('rightAnkle', [-0.16, 1.85, 0]), true);
  advance(body, 3.0);
  assertValidPose(body.pose);
  assert.ok(body.pose.head[1] < body.pose.hips[1], 'expected head below hips after z=0 flip');
  assert.equal(body.pose.exertion?.posture, 'inverted');

  // Lower ankles so inverted head approaches the floor -> instinctive hand floor-brace
  assert.equal(body.pin('leftAnkle', [0.16, 1.35, 0]), true);
  assert.equal(body.pin('rightAnkle', [-0.16, 1.35, 0]), true);
  advance(body, 1.5);
  assertValidPose(body.pose);
  assert.ok(body.pose.exertion.floorBrace > 0.2, 'expected floorBrace > 0.2, got ' + body.pose.exertion.floorBrace);
});

test('touching unpinned body parts while suspended triggers tactile reflexes safely', () => {
  const body = new Body();
  assert.equal(body.pin('leftHand', [0.28, 2.2, 0]), true);
  assert.equal(body.pin('rightHand', [-0.28, 2.2, 0]), true);
  advance(body, 1.2);
  // Cursor looming anticipation before click
  body.notice('hips');
  advance(body, 0.25);
  assertValidPose(body.pose);
  assert.ok(body.pose.exertion.loom > 0.3, 'expected loom > 0.3, got ' + body.pose.exertion.loom);
  assert.ok(body.pose.exertion.squeeze > 0.2, 'expected preemptive knee squeeze > 0.2');
  body.notice(null);
  // Cascade touch reflex (0->30->60ms)
  assert.equal(body.touch('hips'), true);
  advance(body, 0.12);
  assertValidPose(body.pose);
  assert.ok(body.pose.exertion.squeeze > 0.5, 'expected squeeze > 0.5 on hips touch');
  assert.ok(body.pose.exertion.flinch > 0.3, 'expected flinch > 0.3 on hips touch');
  advance(body, 0.25);
  assert.equal(body.touch('leftAnkle'), true);
  advance(body, 0.35);
  assertValidPose(body.pose);
  assert.equal(body.state, 'suspended');
});

test('resting upright suspension engages natural ankle crossing and clears near ground', () => {
  const body = new Body();
  assert.equal(body.pin('leftHand', [0.28, 2.35, 0]), true);
  assert.equal(body.pin('rightHand', [-0.28, 2.35, 0]), true);
  advance(body, 4.6);
  assertValidPose(body.pose);
  assert.ok(body.pose.exertion.ankleCross > 0.2, 'expected ankleCross > 0.2 while resting airborne');
});

test('standing single-hand pin keeps life layer, touch, looming and head-pat active via pinned mask', () => {
  const body = new Body();
  assert.equal(body.pin('leftHand', [...body.pose.leftHand]), true);
  assert.equal(body.isFree('leftHand'), false);
  assert.equal(body.isFree('rightHand'), true);
  assert.equal(body.isFree('head'), true);
  advance(body, 0.4);
  assertValidPose(body.pose);
  assert.equal(body.state, 'locked');

  // Head-patting works when grounded and head is free
  assert.equal(body.petHead(0.6), true);
  advance(body, 0.12);
  assertValidPose(body.pose);
  assert.ok((body.pose.gaze.pet ?? 0) > 0.2, 'expected head-pat active during standing single-hand pin');

  // Looming and touch reflexes work on unpinned parts
  body.notice('chest');
  advance(body, 0.25);
  assert.ok((body.pose.exertion?.loom ?? 0) > 0.2, 'expected looming active during standing single-hand pin');
  assert.equal(body.touch('hips'), true);
  advance(body, 0.1);
  assert.ok((body.pose.exertion?.flinch ?? 0) > 0.3, 'expected flinch active during standing single-hand pin');
});

test('dragging a free part far away while both hands are rigidly pinned cannot overpower pins or slingshot', () => {
  const body = new Body();
  const L = [0.35, 2.05, 0], R = [-0.35, 2.05, 0];
  assert.equal(body.pin('leftHand', L), true);
  assert.equal(body.pin('rightHand', R), true);
  advance(body, 1.0);
  // Drag hips far away like a slingshot
  assert.equal(body.grab('hips', [2.5, 0.2, 0]), true);
  advance(body, 0.6);
  assertValidPose(body.pose);
  assert.ok(dist(body.pose.leftHand, L) < 0.03, 'leftHand moved off pin: ' + dist(body.pose.leftHand, L));
  assert.ok(dist(body.pose.rightHand, R) < 0.03, 'rightHand moved off pin: ' + dist(body.pose.rightHand, R));
  // Release drag: must settle calmly with zero slingshot launch
  body.release();
  advance(body, 0.15);
  assertValidPose(body.pose);
  const speed = Math.hypot(...body.velocity);
  assert.ok(speed < 1.8, 'slingshot rebound speed too high: ' + speed);
});

test('single-hand suspension triggers Moro liftoff startle and later free-arm wrist guard', () => {
  const body = new Body();
  assert.equal(body.pin('leftHand', [0.25, 2.25, 0]), true);
  let sawMoro = false;
  let sawMoroOpen = false;
  for (let i = 0; i < 60; i++) {
    body.advance(1 / 60);
    assertValidPose(body.pose);
    if ((body.pose.exertion?.moro ?? 0) > 0.3) sawMoro = true;
    if ((body.pose.exertion?.moroOpen ?? 0) > 0.2) sawMoroOpen = true;
  }
  assert.ok(sawMoro, 'expected Moro startle on sudden liftoff');
  assert.ok(sawMoroOpen, 'expected initial finger-splay phase during Moro startle');

  // After settling into rest, free arm should gently rise to steady the pinned wrist
  advance(body, 3.6);
  assertValidPose(body.pose);
  assert.ok((body.pose.exertion?.wristGuard ?? 0) > 0.2, 'expected wristGuard > 0.2 during single-hand rest');
});

test('gravity load scales with cruciform spread, dual-knee midair pin holds upright seated balance', () => {
  const narrow = new Body();
  narrow.pin('leftHand', [0.22, 2.15, 0]);
  narrow.pin('rightHand', [-0.22, 2.15, 0]);
  advance(narrow, 1.5);

  const wide = new Body();
  wide.pin('leftHand', [0.58, 2.05, 0]);
  wide.pin('rightHand', [-0.58, 2.05, 0]);
  advance(wide, 1.5);
  assertValidPose(narrow.pose);
  assertValidPose(wide.pose);
  assert.ok(wide.pose.exertion.gravityLoad > narrow.pose.exertion.gravityLoad,
    'expected wide spread gravityLoad > narrow: ' + wide.pose.exertion.gravityLoad + ' vs ' + narrow.pose.exertion.gravityLoad);

  // Dual-knee midair pin: trunk balances upright against gravity like a seated suspension
  const seated = new Body();
  assert.equal(seated.pin('leftKnee', [0.16, 1.05, 0.25]), true);
  assert.equal(seated.pin('rightKnee', [-0.16, 1.05, 0.25]), true);
  advance(seated, 2.0);
  assertValidPose(seated.pose);
  assert.ok(seated.pose.head[1] > seated.pose.hips[1] + 0.35, 'expected seated trunk upright against gravity');
});

test('touch startle transitions into guard aftermath, escalates on streak, and ends with relief exhale', () => {
  const body = new Body();
  assert.equal(body.pin('leftHand', [0.25, 2.25, 0]), true);
  advance(body, 2.6);
  assert.equal(body.touch('hips'), true);
  advance(body, 0.9);
  assertValidPose(body.pose);
  assert.equal(body.pose.exertion.aftermath?.kind, 'touch');
  assert.equal(body.pose.exertion.aftermath?.phase, 'guard');
  assert.equal(body.pose.exertion.aftermath?.streak, 0);

  // Repeated poke escalates streak
  assert.equal(body.touch('hips'), true);
  advance(body, 0.4);
  assert.equal(body.pose.exertion.aftermath?.streak, 1);

  // Advance into exhale phase then complete settle
  advance(body, 2.3);
  assertValidPose(body.pose);
  assert.equal(body.pose.exertion.aftermath?.phase, 'exhale');
  advance(body, 1.0);
  assert.equal(body.pose.exertion.aftermath, null);
});

test('lowering two-hand suspension to ground lets feet plant and push hips upright', () => {
  const body = new Body();
  assert.equal(body.pin('leftHand', [0.30, 2.15, 0]), true);
  assert.equal(body.pin('rightHand', [-0.30, 2.15, 0]), true);
  advance(body, 1.2);
  assert.equal(body.state, 'suspended');

  // Lower hands back down so feet reach the floor and push off to stand
  assert.equal(body.pin('leftHand', [0.28, 1.25, 0.12]), true);
  assert.equal(body.pin('rightHand', [-0.28, 1.25, 0.12]), true);
  advance(body, 1.8);
  assertValidPose(body.pose);
  assert.equal(body.state, 'locked');
  assert.ok(body.pose.hips[1] > 0.72, 'expected feet to push hips upright, got ' + body.pose.hips[1]);
});

for (const pins of [
  [['rightHand', [-0.28, 2.15, 0]]],
  [['leftAnkle', [0.16, 1.85, 0]], ['rightAnkle', [-0.16, 1.85, 0]]],
]) {
  test('rapid head hover stays continuous while suspended by ' + pins.map(([part]) => part).join(' and '), () => {
    const body = new Body();
    body.setObserver([0, 1.55, 3]);
    for (const [part, target] of pins) assert.ok(body.pin(part, target));
    advance(body, 3.5, 120);
    assert.equal(body.state, 'suspended');
    if (pins.length === 2) assert.ok(body.pose.head[1] < body.pose.hips[1]);

    // Ignore the swinging torso's translation, rotation and ±π angle wraps.
    const offset = p => p.head.map((v, i) => v - p.neck[i]);
    const angle = d => Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
    function hover(part, steps) {
      body.notice(part);
      for (let i = 0; i < steps; i++) {
        const a = body.pose;
        body.advance(1 / 120);
        const b = body.pose;
        const step = ' at ' + body.time.toFixed(3) + 's';
        assert.ok(dist(offset(a), offset(b)) < 0.008, 'head position jumped' + step);
        assert.ok(angle((b.headYaw - b.yaw) - (a.headYaw - a.yaw)) < 0.06, 'head yaw jumped' + step);
        assert.ok(angle((b.headPitch - b.lean) - (a.headPitch - a.lean)) < 0.06, 'head pitch jumped' + step);
      }
    }
    // Four 25 ms passes, then a deliberate 300 ms hover and release.
    for (let i = 0; i < 4; i++) {
      hover('head', 3);
      hover(null, 3);
    }
    hover('head', 36);
    assert.ok(body.pose.exertion.loom > 0.4, 'a sustained hover should still elicit anticipation');
    hover(null, 90); // Include the next involuntary shudder after withdrawal.
  });
}
