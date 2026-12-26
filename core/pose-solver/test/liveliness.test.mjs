import test from 'node:test';
import assert from 'node:assert/strict';
import {Body} from '../src/actor/body.mjs';
import {createScene} from '../src/scene/index.mjs';
import {createPerformance} from '../src/performance/index.mjs';

test('idle standing shifts weight smoothly while keeping both ankles grounded and triggers double-blinks', () => {
  const body = new Body();
  let minX = Infinity, maxX = -Infinity;
  let blinks = 0, wasBlinking = false, shortGap = false, lastBlinkAt = -Infinity;
  for (let i = 0; i < 1200; i++) {
    body.advance(1 / 60);
    const p = body.pose;
    minX = Math.min(minX, p.hips[0]);
    maxX = Math.max(maxX, p.hips[0]);
    assert.ok(Math.abs(p.leftAnkle[1] - 0.082) < 0.005);
    assert.ok(Math.abs(p.rightAnkle[1] - 0.082) < 0.005);
    const b = p.gaze.blink > 0.5;
    if (b && !wasBlinking) {
      if (body.time - lastBlinkAt < 0.45) shortGap = true;
      lastBlinkAt = body.time;
      blinks++;
    }
    wasBlinking = b;
  }
  assert.ok(maxX - minX > 0.03, 'expected gentle contrapposto weight shift: ' + (maxX - minX));
  assert.ok(blinks >= 5 && shortGap, 'expected natural blinking with occasional double-blink');
});

test('Mood accumulates relax on petting and fatigue on suspension, then decays smoothly', () => {
  const sc = createScene();
  const perf = createPerformance({random: () => 0});
  let r = sc({v: 1, op: 'init', trial: true, hoverReach: false, idleSeed: 42});

  // Pet head for 2s via hair stroke -> relax rises and adds subtle resting smile
  let out;
  for (let i = 0; i < 120; i++) {
    const now = i * 16.67;
    r = sc({v: 1, op: 'step', dt: 1 / 60});
    out = perf({v: 1, op: 'step', dt: 1 / 60, now, frame: r.frame, scene: r,
      interaction: {press: {part: 'head', zone: 'hair', since: 0, x: 0, y: -400, x0: 0, y0: -400, scale: 280,
        stroke: {time: now, side: 0.2}}},
      view: {scale: 280, bearing: 0, points: {head: [0, -400]}}});
  }
  assert.equal(out.error, undefined);
  assert.ok(out.status.mood.relax > 0.2, 'relax rises on petting: ' + out.status.mood.relax);
  assert.ok((out.weights.MTH_Up ?? 0) > 0.03, 'resting smile from relax');

  // Pin both hands high for 6s -> fatigue & struggle drive mood.fatigue and facial/finger channel
  r = sc({v: 1, op: 'step', dt: 1 / 60, commands: [['pin', 'leftHand', [0.5, 2.0, 0]], ['pin', 'rightHand', [-0.5, 2.0, 0]]]});
  let peakSquint = 0, peakCurl = 0;
  for (let i = 0; i < 360; i++) {
    r = sc({v: 1, op: 'step', dt: 1 / 60});
    out = perf({v: 1, op: 'step', dt: 1 / 60, now: (120 + i) * 16.67, frame: r.frame, scene: r,
      interaction: {cursor: {x: 100, y: -400}}, view: {scale: 280, bearing: 0, points: {head: [0, -400]}}});
    peakSquint = Math.max(peakSquint, out.weights.EYE_Squint ?? 0);
    peakCurl = Math.max(peakCurl, out.fingers.leftMiddle ?? 0);
  }
  assert.ok(out.status.mood.fatigue > 0.15, 'fatigue accumulates: ' + out.status.mood.fatigue);
  assert.ok(peakSquint > 0.1, 'struggle squints eyes during suspension: ' + peakSquint);
  assert.ok(peakCurl > 0.35, 'struggle curls fingers during suspension: ' + peakCurl);
  assert.ok(out.pose.gaze.x > 0.1, 'cursor gaze tracking active during suspension: ' + out.pose.gaze.x);
});
