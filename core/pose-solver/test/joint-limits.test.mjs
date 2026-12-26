import test from 'node:test';
import assert from 'node:assert/strict';
import {Quaternion, Vector3} from 'three';
import {Body} from '../src/actor/body.mjs';
import {bones, clampTwist, encodePose, shoulderBasis, swingTwist} from '../src/output/pose-encoder.mjs';
import {createSolver, createScene, defaultJointLimits, resolveJointLimits} from '../src/index.mjs';

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

test('swingTwist and clampTwist preserve swing axis while clamping axial twist', () => {
  const axis = new Vector3(1, 0, 0);
  const swingOnly = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.7);
  const overTwisted = swingOnly.clone().multiply(new Quaternion().setFromAxisAngle(axis, 140 * DEG));

  const {swing, angle} = swingTwist(overTwisted, axis);
  assert.ok(Math.abs(angle - 140 * DEG) < 1e-6);
  const dirBefore = axis.clone().applyQuaternion(overTwisted);
  const dirSwing = axis.clone().applyQuaternion(swing);
  assert.ok(dirBefore.distanceTo(dirSwing) < 1e-6);

  const clamped = clampTwist(overTwisted, axis, -85 * DEG, 95 * DEG);
  const after = swingTwist(clamped, axis);
  assert.ok(Math.abs(after.angle - 95 * DEG) < 1e-6);
  assert.ok(axis.clone().applyQuaternion(clamped).distanceTo(dirBefore) < 1e-6);
});

test('resolveJointLimits handles engine, host, partial overrides and invalid configs', () => {
  const def = resolveJointLimits();
  assert.equal(def.enabled, true);
  assert.equal(def.mode, 'engine');
  assert.deepEqual(def.twist, defaultJointLimits.twist);

  const host = resolveJointLimits('host');
  assert.deepEqual(host, {enabled: false, mode: 'host'});
  assert.deepEqual(resolveJointLimits(false), {enabled: false, mode: 'host'});

  const custom = resolveJointLimits({twist: {UpperArm: [-60, 70]}, clavicle: {elevateMaxDeg: 15}});
  assert.equal(custom.enabled, true);
  assert.deepEqual(custom.twist.UpperArm, [-60, 70]);
  assert.deepEqual(custom.twist.LowerArm, defaultJointLimits.twist.LowerArm);
  assert.equal(custom.clavicle.elevateMaxDeg, 15);
  assert.equal(custom.physics.kneePlaneDeg, defaultJointLimits.physics.kneePlaneDeg);

  assert.equal(resolveJointLimits({twist: {UpperArm: [50, 20]}}), null);
  assert.equal(resolveJointLimits({twist: {Unknown: [0, 10]}}), null);
  assert.equal(resolveJointLimits({clavicle: {elevateMaxDeg: 90}}), null);
  assert.equal(resolveJointLimits('unknown'), null);
});

test('encodePose clamps extreme twists in engine mode and skips clamping in host mode', () => {
  const body = new Body();
  const pose = structuredClone(body.pose);
  const shoulders = shoulderBasis(0.125);
  const idx = bones.indexOf('leftUpperArm');
  const over = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 150 * DEG);
  const prevRot = bones.map(() => [0, 0, 0, 1]);
  prevRot[idx] = over.toArray();
  // Raise arm horizontally forward so shortest swing differs from carried 150 deg twist.
  pose.leftElbow = [pose.leftShoulder[0], pose.leftShoulder[1], pose.leftShoulder[2] + 0.28];
  pose.leftHand = [pose.leftElbow[0], pose.leftElbow[1], pose.leftElbow[2] + 0.26];

  const eng = encodePose(pose, body.pose.hips, {rot: prevRot}, shoulders, 1.5, resolveJointLimits('engine'));
  const engTwist = swingTwist(new Quaternion().fromArray(eng.rot[idx]), new Vector3(1, 0, 0)).angle * RAD;
  assert.ok(engTwist <= 95 + 1e-3 && engTwist >= -85 - 1e-3, 'clamped twist: ' + engTwist);

  const host = encodePose(pose, body.pose.hips, {rot: prevRot}, shoulders, 1.5, resolveJointLimits('host'));
  const hostTwist = swingTwist(new Quaternion().fromArray(host.rot[idx]), new Vector3(1, 0, 0)).angle * RAD;
  assert.ok(hostTwist > 110, 'host mode skips twist clamping: ' + hostTwist);
});

test('overhead arm lift elevates clavicle while preserving world upper-arm orientation', () => {
  const body = new Body();
  const pose = structuredClone(body.pose);
  const shoulders = shoulderBasis(0.125);
  pose.leftElbow = [pose.leftShoulder[0], pose.leftShoulder[1] + 0.28, pose.leftShoulder[2]];
  pose.leftHand = [pose.leftElbow[0], pose.leftElbow[1] + 0.26, pose.leftElbow[2]];

  const sIdx = bones.indexOf('leftShoulder');
  const uIdx = bones.indexOf('leftUpperArm');
  const withElev = encodePose(pose, body.pose.hips, null, shoulders, 1.5, resolveJointLimits('engine'));
  const noElev = encodePose(pose, body.pose.hips, null, shoulders, 1.5, resolveJointLimits({clavicle: {elevateMaxDeg: 0}}));

  const qClav = new Quaternion().fromArray(withElev.rot[sIdx]);
  assert.ok(qClav.angleTo(new Quaternion()) > 0.2, 'clavicle should elevate overhead');

  const worldWith = qClav.clone().multiply(new Quaternion().fromArray(withElev.rot[uIdx]));
  const worldNo = new Quaternion().fromArray(noElev.rot[sIdx]).multiply(new Quaternion().fromArray(noElev.rot[uIdx]));
  assert.ok(worldWith.angleTo(worldNo) < 1e-5, 'world upper-arm orientation preserved');
});

test('Body, createSolver and createScene accept jointLimits switch and reject invalid configs', () => {
  assert.throws(() => new Body({jointLimits: 'bad'}), TypeError);
  assert.throws(() => createSolver({jointLimits: {clavicle: {elevateMaxDeg: -1}}}), TypeError);

  const sHost = createSolver({jointLimits: 'host'});
  const out = sHost.step({t: 0});
  assert.equal(out.rot.length, bones.length);

  const scene = createScene();
  assert.deepEqual(scene({v: 1, op: 'init', jointLimits: 'bad'}), {v: 1, error: 'invalid_request'});
  assert.equal(scene({v: 1, op: 'init', jointLimits: 'host'}).v, 1);
  assert.equal(scene({v: 1, op: 'init', jointLimits: {twist: {UpperArm: [-70, 80]}}}).v, 1);
});
