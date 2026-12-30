// SPDX-License-Identifier: MIT
// Copyright (c) 2026 npc-runtime contributors
// Adapted from npc-runtime 06ee9ff (web/avatar.mjs, web/figure.mjs and src/poser.mjs).
// Use AwakenCore bones, pose encoder and presentation hooks. See licenses/npc-runtime-MIT.txt.
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {VRMLoaderPlugin, VRMUtils} from '@pixiv/three-vrm';
import {chain, clamp, dot, ease, mix, mul, sub} from './engine/model/math.mjs';
import {bones,encodePose} from './engine/output/pose-encoder.mjs';
import {measuredRig, standardRig} from './engine/model/rig.mjs';


function shoulderCorrection(offset) {
  const horizontal = Math.hypot(offset.x, offset.z);
  if (horizontal < 1e-6) return new T.Quaternion();
  const axis = new T.Vector3().crossVectors(offset, new T.Vector3(0,-1,0)).normalize();
  const angle = Math.atan2(.1, .8) + Math.atan2(offset.y, horizontal);
  return new T.Quaternion().setFromAxisAngle(axis, angle);
}

function dollFrames(p,feet={},dt) {
  const span = (a,b)=>new T.Vector3().fromArray(p[a]).sub(new T.Vector3().fromArray(p[b]));
  const frame = (y,lateral,fallback)=>{
    y.normalize();
    const z = lateral.clone().cross(y);
    if (z.lengthSq()<1e-10) return fallback.clone();
    z.normalize();
    return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(y.clone().cross(z),y,z));
  };
  const align = (base,axis,dir)=>{
    if (dir.lengthSq()<1e-10) return base.clone();
    const local = dir.normalize().applyQuaternion(base.clone().invert());
    return base.clone().multiply(new T.Quaternion().setFromUnitVectors(axis,local));
  };
  const pelvis = span('leftHip','rightHip'), shoulders = span('leftShoulder','rightShoulder');
  const hips = frame(span('spine','hips'),pelvis,new T.Quaternion());
  const spine = frame(span('chest','spine'),pelvis,hips);
  const chest = frame(span('neck','chest'),shoulders,spine);
  const head = align(chest,new T.Vector3(0,1,0),span('head','neck'));
  if (p.neckYaw) head.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),p.neckYaw));
  const foot = side=>{
    // A toe projected perpendicular to the shin becomes ambiguous when the
    // shin points forward. Bound that local turn while following every roll.
    const toe = span(side+'Toe',side+'Ankle').applyQuaternion(hips.clone().invert());
    const q = align(new T.Quaternion(),new T.Vector3(0,-.045,.15).normalize(),toe);
    if (feet[side] && dt>=0 && dt<=.15) feet[side].rotateTowards(q,dt*13);
    else feet[side] = q;
    return hips.clone().multiply(feet[side]);
  };
  return {hips,spine,chest,head,leftFoot:foot('left'),rightFoot:foot('right')};
}

const sides = ['left','right'];
const pos = node => node.getWorldPosition(new T.Vector3());
const rot = node => node.getWorldQuaternion(new T.Quaternion());
const aliases = {Shoulder:'UpperArm', Elbow:'LowerArm', Hip:'UpperLeg', Knee:'LowerLeg', Ankle:'Foot', Toe:'Toes'};
const bone = part => part.replace(/(Shoulder|Elbow|Hip|Knee|Ankle|Toe)$/,suffix => aliases[suffix]);

function aim(node, child, target) {
  const from = pos(node);
  const delta = new T.Quaternion().setFromUnitVectors(
    pos(child).sub(from).normalize(),new T.Vector3().fromArray(target).sub(from).normalize());
  node.quaternion.copy(rot(node.parent).invert().multiply(delta).multiply(rot(node)));
}

// Re-target a limb while preserving the wrist or ankle orientation.
function placeLimb(base,joint,tip,target,pole,a,b) {
  const orientation = rot(tip);
  const [mid,end] = chain(pos(base).toArray(),target,pole,a,b);
  aim(base,joint,mid);
  aim(joint,tip,end);
  tip.quaternion.copy(rot(joint).invert().multiply(orientation));
}

function placeFoot({hip,knee,foot,a,b,pole},target,scale) {
  placeLimb(hip,knee,foot,target,pole,a*scale,b*scale);
}

// Reconcile an actual floor contact after pinning a differently proportioned
// avatar. Preserve the existing bend, shortening horizontal reach only if
// the supporting limb cannot otherwise meet the floor.
function supportLimb(base,joint,tip,a,b,height,weight) {
  const origin=pos(base), end=pos(tip);
  if (weight<=0 || end.y<=height+.0005) return;
  const axis=end.clone().sub(origin).normalize();
  const pole=pos(joint).sub(origin).projectOnPlane(axis);
  const dy=Math.max(height-origin.y,.002-a-b);
  const span=Math.sqrt(Math.max(0,(a+b-.002)**2-dy*dy));
  const target=end.clone().sub(origin).setY(0).clampLength(0,span).setY(dy).add(origin);
  placeLimb(base,joint,tip,end.lerp(target,weight).toArray(),pole.toArray(),a,b);
}

// Ease the last two centimetres of extension. Solving against a hard reach
// limit makes an elbow or knee snap straight as its endpoint leaves range.
function reachLimit(base,target,radius) {
  const d = base.distanceTo(target);
  const limit = Math.min(d,radius)-Math.max(0,.02-Math.abs(d-radius))**2/.08;
  return target.lerp(base,1-limit/Math.max(.0001,d));
}

// A shorter arm can still reach much of the lift without moving the feet.
// Use the elbow's existing bend plane, then let the collar rise under load.
function reachPin({upper,lower,hand,collar,a,b},node,target) {
  const lift = ease((target.y-pos(node).y)/.052);
  if (!lift) return;
  const base = pos(upper);
  const span = node===hand ? a+b : a;
  const load = lift*ease((target.distanceTo(base)-span+.055)/.12)*ease((target.y-base.y+.03)/.17);
  if (collar && load) {
    const axis = base.clone().sub(pos(collar)).cross(new T.Vector3(0,1,0)).normalize();
    if (axis.lengthSq()) {
      const before = rot(upper);
      const shrug = new T.Quaternion().setFromAxisAngle(axis,.62*load);
      collar.quaternion.copy(rot(collar.parent).invert().multiply(shrug).multiply(rot(collar)));
      upper.quaternion.copy(rot(upper.parent).invert().multiply(before));
      base.copy(pos(upper));
    }
  }
  const goal = pos(node).lerp(target,lift);
  if (node===lower) {
    const before = rot(lower);
    aim(upper,lower,goal.toArray());
    lower.quaternion.copy(rot(lower.parent).invert().multiply(before));
    return;
  }
  const pole = pos(lower).sub(base).projectOnPlane(pos(hand).sub(base).normalize());
  const end = reachLimit(base,goal,span-.002).lerp(pos(hand),1-lift);
  const [mid,wrist] = chain(base.toArray(),end.toArray(),pole.toArray(),a,b);
  aim(upper,lower,mid);
  aim(lower,hand,wrist);
}

function setEndHeight(joint,tip,y,yaw) {
  const base = pos(joint), span = pos(tip).sub(base);
  const radius = span.length(), h = clamp(y-base.y,-radius,radius);
  span.y = 0;
  if (span.lengthSq()<1e-12) span.set(-Math.sin(yaw),0,-Math.cos(yaw));
  span.setLength(Math.sqrt(Math.max(0,radius*radius-h*h))).y = h;
  const orientation = rot(tip);
  aim(joint,tip,base.add(span).toArray());
  tip.quaternion.copy(rot(joint).invert().multiply(orientation));
}

// A knee pin fixes the thigh's length, not the ankle's position. Choose
// the closest hip on the sphere about the pin that still lets the other
// leg reach its planted boot. The two hips keep their relative offset.
function reachKnee(p,leg,other,pin,scale) {
  const {hip,knee,foot,side}=leg;
  const base=pos(hip), radius=leg.a*scale;
  const radial=base.clone().sub(pin).normalize();
  const anchor=new T.Vector3(...other.target).sub(pos(other.hip)).add(base).sub(pin);
  const d=anchor.length(), span=(other.a+other.b)*scale-.001;
  const contact=1-ease((p[other.side+'Ankle'][1]-.082)/.04);
  if (d>1e-6 && contact) {
    anchor.divideScalar(d);
    const limit=clamp((d*d+radius*radius-span*span)/(2*d*radius),-1,1);
    if (radial.dot(anchor)<limit) {
      const tangent=radial.clone().projectOnPlane(anchor);
      if (tangent.lengthSq()<1e-12) tangent.copy(pos(knee).sub(base)).projectOnPlane(anchor);
      const closest=tangent.setLength(Math.sqrt(1-limit*limit)).addScaledVector(anchor,limit);
      radial.lerp(closest,contact).normalize();
    }
  }
  const shoe=rot(foot);
  aim(hip,knee,base.addScaledVector(radial,-radius).toArray());
  const shin=new T.Vector3(...sub(p[side+'Ankle'],p[side+'Knee']));
  aim(knee,foot,pos(knee).add(shin).toArray());
  foot.quaternion.copy(rot(knee).invert().multiply(shoe));
}

// The grabbed landmark is on the rendered skeleton, which has its own arm
// lengths, shoulder sockets and shoes. Measure the error after retargeting
// and translate the whole rig once. Keep a released joint on its way down.
function pinLift(p,node,group,legs,arms,scale,vita) {
  const {part,target,offset,weight} = p.rigid;
  const pin = new T.Vector3().fromArray(weight===1 ? target : p[part]);
  if (offset) pin.add(new T.Vector3().fromArray(offset));
  pin.lerp(pos(node),1-weight);
  const arm = arms.find(a=>a.hand===node || a.lower===node);
  if (arm) reachPin(arm,node,pin);
  const held=legs.find(l=>l.knee===node && p.held===part);
  if (held) reachKnee(p,held,legs.find(l=>l!==held),pin,scale);
  const shift = pin.sub(pos(node));
  if (shift.lengthSq()<1e-16) return;
  group.position.add(shift);
  for (const leg of legs) {
    const {side,knee,foot} = leg;
    const ankle = side+'Ankle';
    if (part===ankle) continue;
    // Grounded feet stay in world space. A dangling foot moves with its
    // hip, fading to the planted solve over the last 12 cm of clearance.
    const clearance = Math.max(0,p[ankle][1]-.082);
    const carry = ease(clearance/.12);
    if (carry===1 && shift.y>=-clearance) continue;
    const goal = new T.Vector3().fromArray(leg.target).addScaledVector(shift,carry);
    goal.y = Math.max(goal.y,leg.target[1]-clearance);
    if (part!==side+'Knee') {
      if (!held) reachLimit(pos(leg.hip),goal,(leg.a+leg.b)*scale-.001);
      placeFoot(leg,goal.toArray(),scale);
      // Vita's shorter arms can run out of reach before the solver's. Rise
      // onto the toes over the last few centimetres instead of lifting flat.
      if (vita) {
        const gap = pos(foot).y-leg.target[1];
        foot.rotateX(-clamp(gap/.115,0,.50)*(1-carry));
      }
      continue;
    }
    // A pinned knee cannot move to plant its foot. Keep the shin length
    // and rotate only below the knee to intersect the support plane.
    setEndHeight(knee,foot,goal.y,p.yaw);
  }
}

// Footprints can be on a toe or the side of a boot. Cache the actual
// shoe vertices in the bind frame, independent of material names.
function shoeSurface(group,raw,side) {
  const foot = raw(side+'Foot'), toe = raw(side+'Toes'), shin = raw(side+'LowerLeg');
  const pivot = pos(foot), surface = [];
  group.traverse(mesh=>{
    if (!mesh.isSkinnedMesh) return;
    const {skinIndex,skinWeight} = mesh.geometry.attributes;
    if (!skinIndex || !skinWeight) return;
    const ids = mesh.skeleton.bones.map(b=>b===foot || b===toe);
    if (!ids.includes(true)) return;
    for (let i=0;i<skinIndex.count;i++) {
      let w = 0, calf = 0;
      for (let j=0;j<4;j++) {
        const bone = skinIndex.getComponent(i,j);
        if (ids[bone]) w += skinWeight.getComponent(i,j);
        if (mesh.skeleton.bones[bone]===shin) calf += skinWeight.getComponent(i,j);
      }
      // On its side a boot can rest on a collar vertex mostly weighted
      // to the shin. Retain the full ankle seam for those contacts.
      if (w<.5 && (w<.001 || w+calf<.99)) continue;
      const point = mesh.getVertexPosition(i,new T.Vector3()).applyMatrix4(mesh.matrixWorld).sub(pivot);
      if (point.lengthSq()<.16) surface.push({point,calf});
    }
  });
  return surface;
}

// A heel can be partly skinned to the calf. Both transforms pivot about
// the same ankle, so their weighted support height is cheap to evaluate.
function soleDepth({foot,knee,surface},bind,fallback) {
  if (!surface.length) return fallback;
  const down = node=>new T.Vector3(0,-1,0).applyQuaternion(rot(node).invert()).applyQuaternion(bind);
  const sole = down(foot), shin = down(knee).sub(sole);
  let depth = 0;
  for (const {point,calf} of surface) depth = Math.max(depth,point.dot(sole)+calf*point.dot(shin));
  return depth;
}

// The held ankle cannot move. Roll a toe or heel off the ground only as
// far as necessary, without changing the world position of the cursor.
function clearPinnedBoot(leg,bind,height) {
  const {foot} = leg, local = foot.quaternion.clone();
  const world = rot(foot), up = new T.Vector3(0,1,0);
  const flat = new T.Quaternion().setFromUnitVectors(up.clone().applyQuaternion(world),up);
  flat.multiply(world).premultiply(rot(foot.parent).invert());
  let lo = 0, hi = 1;
  for (let i=0;i<7;i++) {
    const mid = .5*(lo+hi);
    foot.quaternion.slerpQuaternions(local,flat,mid);
    if (soleDepth(leg,bind,height)>height) lo = mid;
    else hi = mid;
  }
  foot.quaternion.slerpQuaternions(local,flat,hi);
}

// Solve the whole palm about its fixed wrist. When the forearm points down,
// opposing fingertips must not take turns flipping the correction axis.
function clearFingers(arm,p,dt) {
  const {hand,tips,upper,lower,a,b,side} = arm;
  const wrist = pos(hand);
  const descent = dt===0 ? arm.descent ?? 0 :
    dt>0 && dt<=.15 && arm.height!=null ? (arm.height-wrist.y)/dt : 0;
  arm.height = wrist.y;
  arm.descent = descent;
  if (!p.rigid || !(dt>=0 && dt<=.15)) arm.palmLift = 0;
  if ((wrist.y>.30 && !arm.palmLift) || !tips.length) {
    arm.bearing = null;
    return;
  }
  if (!(dt>=0 && dt<=.15)) arm.bearing = null;
  const up = new T.Vector3(0,1,0);
  const offsets = [], spread = new T.Vector3();
  for (const joint of tips) {
    // Check both ends of the final phalanx, including a curled thumb.
    const end = pos(joint), tip = end.clone().lerp(pos(joint.parent),-.85);
    offsets.push(end.sub(wrist),tip.sub(wrist));
    spread.add(tip);
  }
  const world = rot(hand);
  // Carry the last bearing through vertical. A momentary change in the
  // forearm's projected direction must not turn the palm over in one frame.
  spread.y = 0;
  if (spread.length()<.12) spread.copy(arm.bearing ?? up.clone().applyQuaternion(world)).setY(0);
  if (spread.lengthSq()<1e-10) spread.set(0,0,1);
  spread.normalize();
  if (arm.bearing && dt>=0 && dt<=.15) {
    const angle = Math.atan2(up.dot(arm.bearing.clone().cross(spread)),arm.bearing.dot(spread));
    spread.copy(arm.bearing).applyAxisAngle(up,clamp(angle,-12*dt,12*dt));
  }
  arm.bearing = spread;
  // Begin opening the wrist before a fast impact. Release the anticipation
  // as the fingers meet the plane so a resting hand still makes contact.
  const lead = clamp(descent*.022,0,.074)*ease((.30-wrist.y)/.10)*ease((wrist.y-.08)/.13);
  const height = wrist.y-lead;
  let tilt = 0;
  for (const v of offsets) {
    if (height+v.y>=.011) continue;
    const along = spread.dot(v);
    const lift = Math.asin(clamp((.011-height)/Math.max(1e-8,Math.hypot(along,v.y)),-1,1));
    tilt = Math.max(tilt,Math.atan2(-v.y,along)+lift);
  }
  // Share a steep contact with the elbow instead of folding the wrist.
  const fixed = heldWrist(p,arm);
  tilt = Math.min(tilt,fixed ? 1.48 : 1.23);
  if (p.rigid) {
    // A free elbow can share a fast impact. Release the final contact
    // more slowly so the palm cannot snap back to neutral in one tick.
    if (dt>0 && dt<=.15) {
      const last = arm.palmLift ?? 0;
      tilt = clamp(tilt,last-8*dt,fixed ? Infinity : last+22*dt);
    }
    arm.palmLift = tilt;
  }
  if (!tilt) return;
  const turn = new T.Quaternion().setFromAxisAngle(spread.clone().cross(up),tilt);
  if (!fixed) {
    const normal = up.clone().applyQuaternion(turn.clone().invert());
    const y = Math.max(...offsets.map(v=>.011-normal.dot(v)));
    if (y>wrist.y+.0001) {
      if (p.held===side+'Elbow') setEndHeight(lower,hand,y,p.yaw);
      else {
        const base = pos(upper);
        const pole = pos(lower).sub(base).projectOnPlane(wrist.clone().sub(base).normalize());
        placeLimb(upper,lower,hand,wrist.setY(y).toArray(),pole.toArray(),a,b);
      }
    }
  }
  hand.quaternion.copy(rot(hand.parent).invert().multiply(turn).multiply(world));
}

// Transport the previous twist onto the solved direction, then unwind toward
// the requested roll. Swing must never lag a moving grip.
function carryTwist(axis,previous,dir,goal,step) {
  const before = axis.clone().applyQuaternion(previous);
  const carried = new T.Quaternion().setFromUnitVectors(before,dir).multiply(previous);
  return carried.rotateTowards(goal,step);
}

function limbFrame(frame,link,p,dt) {
  const {from,to,axis,previous} = link;
  const dir = new T.Vector3(...sub(p[to],p[from])).applyQuaternion(frame.clone().invert()).normalize();
  const swing = new T.Quaternion().setFromUnitVectors(axis,dir);
  if (previous && dt>=0 && dt<=.15) {
    const step = axis.dot(dir)>-.96 ? dt*9 : 0;
    swing.copy(carryTwist(axis,previous,dir,swing,step));
  }
  link.previous = swing;
  return frame.clone().multiply(swing);
}

function heldWrist(p,arm) {
  return p.held===arm.side+'Hand' || (arm.pin && !arm.release);
}

// A single translation cannot align two different shoulder widths. Reach
// from each displayed shoulder and fade just the freed hand into the pose.
function fitArmPins({pin,release,upper,lower,hand,a,b,collar,elbowPin,elbowRelease,shoulderPinned}) {
  const base = pos(upper), wrist = pos(hand);
  const goal = pin?.clone().lerp(wrist,ease(release/.20));
  const pole = pos(lower).sub(base).projectOnPlane(wrist.sub(base).normalize());
  if (elbowPin) {
    // Resolve the shoulder socket first so the elbow stays in room space
    // while the torso settles. Keep the original wrist the hard endpoint.
    const weight = 1-ease(elbowRelease/.20);
    const elbow = elbowPin.clone();
    if (pin && !release && elbow.distanceToSquared(goal)>1e-8)
      elbow.sub(goal).setLength(b).add(goal);
    if (collar && !shoulderPinned) {
      const origin = pos(collar), lever = base.clone().sub(origin);
      if (lever.lengthSq()>1e-8) {
        const [socket] = chain(origin.toArray(),elbow.toArray(),lever.toArray(),lever.length(),a);
        const before = rot(upper), start = collar.quaternion.clone();
        aim(collar,upper,socket);
        const angle = start.angleTo(collar.quaternion);
        // Limit the shrug on an unreachable or nearly folded chain.
        const fraction = angle>Math.PI/4 ? (Math.PI/4)/angle : 1;
        collar.quaternion.slerp(start,1-weight*fraction);
        upper.quaternion.copy(rot(upper.parent).invert().multiply(before));
      }
    }
    if (!pin || release) {
      const before = rot(lower), orientation = pin && rot(hand);
      aim(upper,lower,pos(lower).lerp(elbow,weight).toArray());
      lower.quaternion.copy(rot(upper).invert().multiply(before));
      if (pin) {
        // Release toward the free wrist relative to the corrected elbow.
        // The uncorrected wrist would jump on the last blend frame.
        const rest = lower.quaternion.clone();
        aim(lower,hand,pin.toArray());
        lower.quaternion.slerp(rest,ease(release/.20));
        hand.quaternion.copy(rot(lower).invert().multiply(orientation));
      }
      return;
    }
    pole.lerp(elbow.sub(pos(upper)),weight);
  }
  placeLimb(upper,lower,hand,goal.toArray(),pole.toArray(),a,b);
}

// Even two continuous rolls can jump when support changes the blend in one
// tick. Limit only the final roll about the avatar's own elbow-to-wrist axis.
function steadyGrip(arm,p,dt) {
  const {side,axis,lower,twist} = arm;
  if (p.rigid?.part !== side+'Hand' && !arm.pin) {
    arm.twist = null;
    return;
  }
  const world = rot(lower);
  if (twist && dt>=0 && dt<=.15) {
    const dir = axis.clone().applyQuaternion(world);
    world.copy(carryTwist(axis,twist,dir,world,dt*9));
    lower.quaternion.copy(rot(lower.parent).invert().multiply(world));
  }
  arm.twist = world;
}

// When the bend plane asks for excessive shoulder twist, swivel the
// elbow about the shoulder-to-wrist line. Both links rotate together,
// so the visible hand remains exactly on the pin or the floor.
function swivelElbow(arm,p,shaft,chain,dt) {
  const {side,upper,axis,a,b} = arm;
  if (arm.elbowPin || p.rigid.part===side+'Elbow') {
    arm.swivel = 0;
    return;
  }
  const q = upper.quaternion;
  const ray = shaft.clone().applyQuaternion(q).multiplyScalar(a)
    .addScaledVector(axis.clone().applyQuaternion(chain),b).normalize();
  const project = t=>shaft.x*t.x+shaft.y*t.y+shaft.z*t.z;
  const axial = 2*Math.atan2(project(q)*Math.sign(q.w),Math.abs(q.w));
  const stop = clamp(axial,-1.65,1.65);
  let angle = 0;
  if (stop!==axial) {
    // The residual rotation after subtracting the stop must have zero
    // component on the upper arm axis. Solve its half-angle on the circle.
    const residual = q.clone().multiply(new T.Quaternion().setFromAxisAngle(shaft,-stop));
    const orthogonal = new T.Quaternion(...ray.toArray(),0).multiply(residual);
    const want = 2*Math.atan2(-project(residual),project(orthogonal));
    angle = clamp(Math.atan2(Math.sin(want),Math.cos(want)),-1.55,1.55);
  }
  // A grounded elbow already has a bend plane. Rolling around the wrist
  // to relieve shoulder twist must not swing that elbow through the floor.
  if (p.ragdoll) {
    const room=T.MathUtils.smoothstep(p[side+'Elbow'][1],.065,.29);
    angle=clamp(angle,-1.55*room,1.55*room);
  }
  if (arm.swivel!=null && dt>=0 && dt<=.15)
    angle = clamp(angle,arm.swivel-dt*14,arm.swivel+dt*14);
  arm.swivel = angle;
  if (angle) q.premultiply(new T.Quaternion().setFromAxisAngle(ray,angle));
}

// A suspended elbow is fixed, leaving the wrist free to follow its
// hinge. Resolve the singularity as it passes directly overhead by
// limiting shoulder roll and flexion speed, blending out near the floor.
function followElbow(arm,shaft,forearm,hinge,direction,weight,dt) {
  if (!weight) {
    arm.fold = arm.roll = null;
    return;
  }
  const q = arm.upper.quaternion;
  const axial = 2*Math.atan2(new T.Vector3(q.x,q.y,q.z).dot(shaft),q.w);
  let roll = Math.atan2(Math.sin(axial),Math.max(.18,Math.cos(axial)));
  let fold = shaft.angleTo(forearm);
  if (dt>=0 && dt<=.15 && arm.roll!=null) {
    roll = clamp(roll,arm.roll-4*dt,arm.roll+4*dt);
    fold = clamp(fold,arm.fold-7*dt,arm.fold+7*dt);
  }
  arm.roll = roll;
  arm.fold = fold;
  q.slerp(q.clone().multiply(new T.Quaternion().setFromAxisAngle(shaft,roll-axial)),weight);
  direction.lerp(shaft.clone().applyAxisAngle(hinge,fold),weight).normalize();
}

// Fit the bend plane by rolling the humerus about the actual bind axis,
// then bound pronation independently of elbow flexion.
function guideArm(arm,p,dt) {
  if (!p.rigid) {
    arm.humerus = arm.pronation = arm.swivel = arm.fold = arm.roll = null;
    return;
  }
  const {side,upper,lower,axis,hand} = arm;
  const forward = dt>=0 && dt<=.15;
  const shaft = lower.position.clone().normalize();
  const forearm = axis.clone().applyQuaternion(lower.quaternion);
  const bend = shaft.clone().cross(forearm).normalize();
  const hinge = new T.Vector3(0,side==='left' ? -1 : 1,0).projectOnPlane(shaft).normalize();
  const error = Math.atan2(shaft.dot(hinge.clone().cross(bend)),hinge.dot(bend));
  const flex = T.MathUtils.smoothstep(1-shaft.dot(forearm),.004,.05);
  const load = Math.max(p.ragdoll ?? 0,T.MathUtils.smoothstep(Math.abs(error),.27,.64));
  const chain = upper.quaternion.clone().multiply(lower.quaternion);
  const turn = upper.quaternion.clone().multiply(new T.Quaternion().setFromAxisAngle(shaft,error*flex*load));
  if (forward && arm.humerus) {
    const dir = shaft.clone().applyQuaternion(turn);
    const speed = heldWrist(p,arm) ? 8 : 14;
    turn.copy(carryTwist(shaft,arm.humerus,dir,turn,dt*speed));
  }
  upper.quaternion.copy(turn);
  arm.humerus = turn;
  const local = turn.clone().invert().multiply(chain);
  swivelElbow(arm,p,shaft,chain,dt);
  const direction = axis.clone().applyQuaternion(local);
  const follow = p.rigid.part===side+'Elbow' ?
    (p.ragdoll ?? 0)*T.MathUtils.smoothstep(pos(lower).y,.29,.55)*(arm.pin ? ease(arm.release/.20) : 1) : 0;
  followElbow(arm,shaft,forearm,hinge,direction,follow,dt);
  const swing = new T.Quaternion().setFromUnitVectors(axis,direction);
  const roll = swing.clone().invert().multiply(local);
  const angle = 2*Math.atan2(new T.Vector3(roll.x,roll.y,roll.z).dot(axis),roll.w);
  // Outside the usable range, relax toward neutral through the wrap at
  // +/- pi. A plain clamp would alternate between the two hard stops.
  let target = Math.atan2(Math.sin(angle),Math.max(.22,Math.cos(angle)));
  if (forward && arm.pronation!=null)
    target = clamp(target,arm.pronation-dt*7,arm.pronation+dt*7);
  arm.pronation = target;
  lower.quaternion.copy(swing).multiply(new T.Quaternion().setFromAxisAngle(axis,target));
  // The floor pass starts with a relaxed wrist; never counter-rotate
  // the hand to pay back a roll rejected at the elbow.
  hand.quaternion.slerp(new T.Quaternion(),p.ragdoll ?? 0);
}

// Keep the hinge on the same side of the limb when a shoe, the pelvis or a
// shorter forearm changes the length and direction of the reach.
function bend(p,side,a,b,c) {
  const u = sub(p[side+b],p[side+a]), v = sub(p[side+c],p[side+a]);
  return sub(u,mul(v,dot(u,v)/Math.max(1e-8,dot(v,v))));
}

// Supinate about this avatar's actual elbow-to-wrist axis. This keeps the
// wrist over its grab marker and leaves the hand aligned with the forearm.
function offerTurn({side,lower,axis},yaw) {
  if (!axis.lengthSq()) return 0;
  const inward = side==='left' ? -1 : 1;
  const goal = new T.Vector3(.66*inward,.75,0).applyAxisAngle(new T.Vector3(0,1,0),yaw)
    .applyQuaternion(rot(lower).invert()).projectOnPlane(axis);
  // The normalized T-pose palm faces down. Dampen the angle as the arm
  // passes through the palm target during pickup, lowering or a sharp tug.
  const sine = new T.Vector3(0,-1,0).cross(goal).dot(axis);
  const angle = clamp(Math.atan2(inward*sine,Math.max(.25,-goal.y)),0,1.15);
  return inward*angle;
}

// Use independent VRoid brow and lid shapes where present. Full-face presets
// also drive the mouth and would fight the two syllables during a blink.
function expressions(vrm,parser) {
  const manager = vrm.expressionManager;
  const shapes = [];
  vrm.scene.traverse(node => {
    if (!node.morphTargetInfluences) return;
    // Some VRM 0.x exports put target names on each primitive. Three only
    // reads mesh-level names, leaving a numeric dictionary in that case.
    const link = parser.associations.get(node);
    const primitive = parser.json.meshes?.[link?.meshes]?.primitives[link?.primitives];
    const names = primitive?.extras?.targetNames;
    const keys = {};
    for (const [label,index] of Object.entries(node.morphTargetDictionary)) {
      const name = names?.[index] ?? label;
      const key = typeof name === 'string' && name.split('Fcl_')[1];
      if (key) keys[key] = index;
    }
    if (keys.BRW_Sorrow != null) shapes.push({keys,weights:node.morphTargetInfluences});
  });
  // Some custom avatars only expose whole-face presets. A binary smile or
  // one that blocks gaze/blinking would take over the waiting expression.
  const smilePreset = !shapes.some(({keys})=>keys.MTH_Up!=null || keys.MTH_Fun!=null) &&
    ['happy','relaxed'].find(name=>{
      const e = manager?.getExpression(name);
      return e && !e.isBinary && e.overrideBlink==='none' && e.overrideLookAt==='none';
    });
  let smiling = false;
  return (p,dt) => {
    const f = p.expression;
    const blink = clamp(p.gaze.blink);
    const surprise = f?.surprise ?? 0, pain = f?.pain ?? 0;
    const smile = f ? 0 : clamp(p.offer?.smile ?? 0);
    if (smilePreset && (smile || smiling)) manager.setValue(smilePreset,.32*smile*(1-blink));
    manager?.setValue('blink',blink);
    for (const key of ['aa','ih','ou','oh']) manager?.setValue(key,f?.[key] ?? 0);
    if (!shapes.length) {
      manager?.setValue('surprised',surprise*.65);
      manager?.setValue('sad',pain*.54);
    }
    vrm.update(dt);
    for (const {keys,weights} of shapes) {
      const values = {BRW_Sorrow:1.25*pain,BRW_Angry:.4*pain,BRW_Surprised:surprise,
        EYE_Surprised:surprise*(1-blink),EYE_Sorrow:pain*.54*(1-blink),
        MTH_Down:pain*.18,MTH_Sorrow:pain*1.12,MTH_Angry:.24*pain};
      if (!smilePreset && (smile || smiling)) {
        values.BRW_Joy=.20*smile;
        values.EYE_Joy=.10*smile*(1-blink);
        values.MTH_Up=.38*smile;
        values.MTH_Fun=.24*smile;
      }
      for (const [key,value] of Object.entries(values)) if (keys[key]!=null) weights[keys[key]]=value;
    }
    smiling = smile>0;
  };
}

// Keep the two solved segments, but derive axial rotation as a single
// articulated chain. Independent hip-relative swings can twist the shin
// through a half turn as the knee passes above the pelvis.
function hingeLeg(leg,bind,w,dt,swivel,pinned,keepSole=false) {
  const {hip,knee,foot} = leg;
  const thighAxis = knee.position.clone().normalize();
  const shinAxis = foot.position.clone().normalize();
  const thigh = thighAxis.clone().applyQuaternion(hip.quaternion);
  const lower = hip.quaternion.clone().multiply(knee.quaternion);
  const shin = shinAxis.clone().applyQuaternion(lower);
  const shoe = lower.clone().multiply(foot.quaternion);
  // Turn the thigh toward the bend plane, easing off near extension.
  const bend = thigh.clone().cross(shin);
  if (bend.lengthSq()>1e-8) {
    const axis = new T.Vector3(1,0,0).applyQuaternion(bind.clone().invert())
      .applyQuaternion(hip.quaternion).projectOnPlane(thigh).normalize();
    bend.normalize();
    const roll = Math.atan2(thigh.dot(axis.clone().cross(bend)),axis.dot(bend));
    // A large correction can be necessary even for a legal knee when
    // the thigh points up. Bound the change from the last solved frame,
    // never the error to the provisional, independently aimed bones.
    const amount = T.MathUtils.smoothstep(1-thigh.dot(shin),.001,.032);
    hip.quaternion.premultiply(new T.Quaternion().setFromAxisAngle(thigh,roll*amount*w));
  }
  if (leg.thighTurn && dt>=0 && dt<=.15)
    hip.quaternion.slerp(carryTwist(thighAxis,leg.thighTurn,thigh,hip.quaternion,dt*16),w);
  // When the bend plane outruns the twist budget, turn the knee on
  // its hip-to-ankle circle. This keeps the boot fixed without allowing
  // the remaining error to become a sideways bend. A pinned knee has
  // no such freedom.
  if (pinned) {
    // With the knee fixed, spend the remaining bend-plane correction at
    // the free boot. The thigh can still roll, but cannot swivel the pin.
    const axis = new T.Vector3(1,0,0).applyQuaternion(bind.clone().invert())
      .projectOnPlane(thighAxis).normalize().applyQuaternion(hip.quaternion);
    const angle = Math.min(2.60,thigh.angleTo(shin));
    shin.copy(thigh).applyAxisAngle(axis,angle);
  } else if (swivel) {
    const axis = new T.Vector3(1,0,0).applyQuaternion(bind.clone().invert())
      .projectOnPlane(thighAxis).normalize();
    const dir = shin.clone().applyQuaternion(hip.quaternion.clone().invert());
    const n = thighAxis.clone().cross(dir);
    const error = Math.atan2(thighAxis.dot(axis.clone().cross(n)),axis.dot(n));
    const limit = Math.asin(Math.min(1,.105/Math.max(1e-6,n.length())));
    const amount = T.MathUtils.smoothstep(n.length(),.06,.15);
    const adjust = (clamp(error,-limit,limit)-error)*amount*T.MathUtils.smoothstep(w,.75,1);
    if (adjust) {
      const ray = thigh.clone().multiplyScalar(leg.a).addScaledVector(shin,leg.b).normalize();
      const next = dir.applyAxisAngle(thighAxis,adjust).applyQuaternion(hip.quaternion);
      const changed = thigh.clone().multiplyScalar(leg.a).addScaledVector(next,leg.b).normalize();
      const turn = new T.Quaternion().setFromUnitVectors(changed,ray);
      hip.quaternion.premultiply(turn);
      next.applyQuaternion(turn);
      lower.premultiply(new T.Quaternion().setFromUnitVectors(shin,next));
      shin.copy(next);
    }
  }
  leg.thighTurn = hip.quaternion.clone();
  const local = hip.quaternion.clone().invert();
  const hinge = new T.Quaternion().setFromUnitVectors(shinAxis,shin.applyQuaternion(local));
  knee.quaternion.copy(local.clone().multiply(lower)).slerp(hinge,w);
  const toe = knee.quaternion.clone().invert().multiply(local).multiply(shoe);
  if (keepSole) {
    foot.quaternion.copy(toe);
    return;
  }
  // A toe alone cannot determine roll. Near a reversed foot, prefer the
  // shin's natural direction rather than twisting the boot inside out.
  const neutral = new T.Quaternion();
  toe.slerp(neutral,w*T.MathUtils.smoothstep(toe.angleTo(neutral),.60,2.45));
  if (leg.footTurn && dt>=0 && dt<=.15) toe.slerp(leg.footTurn.rotateTowards(toe,dt*8),w);
  leg.footTurn = toe;
  foot.quaternion.copy(toe);
}

// Let the pelvis tip back as a thigh closes against the abdomen. A knee
// behind the hip must not trigger the same motion. The spine and the leg
// targets keep their world directions, even when the torso is inverted.
function pelvicTilt(p,frame) {
  if (!p.rigid) return 0;
  const local = frame.clone().invert();
  let tilt = 0;
  for (const side of sides) {
    const thigh = new T.Vector3(...sub(p[side+'Knee'],p[side+'Hip'])).normalize().applyQuaternion(local);
    const reach = T.MathUtils.smoothstep(thigh.y,.32,.87)*T.MathUtils.smoothstep(thigh.z,-.42,-.02);
    tilt = Math.max(tilt,.58*reach);
  }
  return tilt;
}

function fit(vrm,parser) {
  const group = new T.Group();
  group.add(vrm.scene);
  const raw = key => vrm.humanoid.getRawBoneNode(key);
  const norm = key => vrm.humanoid.getNormalizedBoneNode(key);
  const joints = bones.map(norm);
  const legacy = vrm.meta.metaVersion === '0';
  const vita = parser.json.extensions?.VRM?.meta?.title === 'Vita';
  VRMUtils.rotateVRM0(vrm);
  const legs = sides.map(side => {
    const [hip,knee,foot] = ['UpperLeg','LowerLeg','Foot'].map(key => norm(side+key));
    const a = pos(hip).distanceTo(pos(knee)), b = pos(knee).distanceTo(pos(foot));
    if (!(a > .001 && b > .001)) throw new Error('Invalid leg length');
    return {side,hip,knee,foot,a,b};
  });
  const scale = 2*standardRig.left.leg/legs.reduce((sum,l) => sum+l.a+l.b,0);
  group.scale.setScalar(scale);
  const root = pos(norm('hips'));
  const center = pos(legs[0].hip).lerp(pos(legs[1].hip),.5).sub(root);
  // The solver's ankle is 82 mm above its sole. Preserve the avatar's own
  // shoe height, moving hip and ankle by the same vertical difference.
  const shoes = .5*(pos(legs[0].foot).y + pos(legs[1].foot).y)-.082;
  if (!Number.isFinite(shoes) || Math.abs(shoes) > .5) throw new Error('Invalid foot origin');
  const shoulders = {};
  const arms = sides.map(side => {
    const [upper,lower,hand] = ['UpperArm','LowerArm','Hand'].map(key => norm(side+key));
    // Measure after rotateVRM0 so both formats use the encoder's +X left.
    // Shoulder is optional in VRM. Never counter-rotate an arm without one.
    const collar = norm(side+'Shoulder');
    if (collar) shoulders[side] = shoulderCorrection(pos(upper).sub(pos(collar)));
    const a = pos(upper).distanceTo(pos(lower)), b = pos(lower).distanceTo(pos(hand));
    const tips = ['Thumb','Index','Middle','Ring','Little'].map(key=>norm(side+key+'Distal')).filter(Boolean);
    return {side,upper,lower,hand,collar,a,b,tips,axis:hand.position.clone().normalize(),turn:0};
  });
  // Leg measurements precede the uniform scale. The arms were measured
  // afterwards in world space, so applying it again would extend the reach.
  const rig = measuredRig(Object.fromEntries(arms.map(({side,a,b},i)=>[side,{
    upper:a,fore:b,thigh:legs[i].a*scale,shin:legs[i].b*scale,
  }])));
  const spine = norm('spine');
  const face = expressions(vrm,parser);
  const fingers = [];
  for (const side of sides) {
    for (const [i,finger] of ['Index','Middle','Ring','Little'].entries()) {
      for (const [j,joint] of ['Proximal','Intermediate','Distal'].entries()) {
        const node = norm(side+finger+joint);
        if (node) fingers.push({side,node,angle:(legacy === (side==='left') ? 1 : -1)*
          ([.13,.23,.12][j]+.035*i)});
      }
    }
  }
  // The studio also lights a rough, non-toon floor. Keep MToon highlights
  // within display range without dimming the floor or flattening the shadows.
  for (const mat of vrm.materials ?? []) {
    if (mat.isMToonMaterial) {
      mat.color.multiplyScalar(.56);
      mat.shadeColorFactor.multiplyScalar(.56);
    }
  }
  vrm.scene.traverse(node => {
    if (!node.isMesh) return;
    node.frustumCulled = false;
    node.castShadow = true;
  });
  const pelvis = new T.Quaternion(), angles = new T.Euler();
  let last, previous, hanging, entryTrunk;
  function upright(p,time,jump) {
    if (p.rigid) {
      const pitch = p.pelvisPitch ?? 0;
      pelvis.setFromEuler(angles.set(pitch,p.yaw,0,'YXZ'));
      p = {...p,pelvisPitch:pitch-pelvicTilt(p,pelvis)};
    }
    // Shared local rotation convention with Poser, but never clamp preview travel.
    previous = encodePose(p,p.hips,jump ? null : previous,shoulders,1.5);
    for (const [i,joint] of joints.entries()) {
      if (!joint) continue;
      const [x,y,z,w] = previous.rot[i];
      joint.quaternion.set(legacy ? -x : x,y,legacy ? -z : z,w);
    }
    // Rotate the hip socket offset with the pelvis, even on a VRM0 bind pose.
    pelvis.setFromEuler(angles.set(p.pelvisPitch ?? 0,p.yaw,0,'YXZ'));
    group.position.fromArray(p.hips).sub(root).sub(center.clone().applyQuaternion(pelvis));
    group.position.y += shoes;
    // Allow for shoe height and the avatar's torso. Kneel over the forefoot
    // or sit on the hips, then tip the spine to let both palms reach support.
    // Unload before the first ankle swings underneath the hip. Holding the
    // low kneel through toe-off would fold a high-heeled leg onto itself.
    const brace = p.support ?? 0;
    const front = p.seated ? 0 : 1;
    for (const arm of arms) {
      arm.support = p[arm.side+'Support'] ?? brace;
      if (arm.support) arm.palm = rot(arm.hand);
      if (brace && arm.support < 1) arm.swing = rot(arm.upper);
    }
    if (brace) {
      const head = norm('head');
      const facing = rot(head);
      group.position.y -= brace*(shoes+.084*front);
      // Lower the pelvis for the knees, but only lean the chest farther
      // when a hand has to reach the floor.
      const pitch = (legacy ? -1 : 1)*Math.min(brace,Math.max(arms[0].support,arms[1].support));
      spine.rotateX(pitch*(.996*front-.55));
      if (p.seated) {
        // Round the neck over the sternum as the hands catch behind.
        norm('neck')?.rotateX(.6*pitch);
      }
      if (p.recline && vita) {
        // A VRM's neck pivot is behind the shoulder line. Round the spine
        // over the back of the ribcage and lift the head off its pivot.
        const bend = (legacy ? -1 : 1)*p.recline;
        group.position.y += .010*p.recline;
        spine.rotateX(-.33*bend);
        norm('chest')?.rotateX(.395*bend);
        norm('neck')?.rotateX(1.05*bend);
      }
      head.quaternion.copy(rot(head.parent).invert().multiply(facing));
    }
    for (const leg of legs) {
      const {side,b} = leg;
      const target = [...p[side+'Ankle']];
      const toe = sub(p[side+'Toe'],p[side+'Ankle']);
      const pitch = Math.atan2(-toe[1],Math.hypot(toe[0],toe[2]))-Math.atan2(.045,.15);
      // Project the heel offset as the sole rolls forward. Vita's toe
      // contact sits about 28 mm behind the solver's for 71 mm of heel.
      const roll = Math.max(0,pitch);
      target[1] += shoes*Math.max(0,Math.cos(roll)-.40*Math.sin(roll));
      // A rigid ankle already has the measured shoe offset. Estimating
      // it from the toe angle moves the whole avatar when the boot rolls.
      if (p.rigid?.part===side+'Ankle' && p.rigid.offset) {
        const pinned=p[side+'Ankle'];
        for (let k=0;k<3;k++) target[k]+=(pinned[k]+p.rigid.offset[k]-target[k])*p.rigid.weight;
      }
      if (brace && front) {
        // In a low kneel a longer shin bunches up against the lowered hip.
        // Carry the extra length along the shin during the airborne arc.
        // The solver's two sole contacts and 26 mm swing define the blend.
        const floor = Math.max(.076*Math.cos(roll)+.178*Math.sin(roll),.082*Math.cos(roll)+.161*Math.sin(roll));
        const lift = ease((p[side+'Ankle'][1]-floor)/.026);
        const shin = sub(p[side+'Ankle'],p[side+'Knee']);
        const amount = brace*lift*Math.max(0,b*scale-standardRig[side].shin)/Math.max(.22,Math.hypot(shin[0],shin[2]));
        target[0] += shin[0]*amount;
        target[2] += shin[2]*amount;
      }
      const pole = p[side+'KneePole'] ?? bend(p,side,'Hip','Knee','Ankle');
      if (p.seated && pitch < -1e-6 && vita) {
        // Vita's heel is skinned to both the foot and the shin. Predict
        // the shin once more after lowering the ankle to its new height.
        const hip = pos(leg.hip).toArray();
        const shin = pos(leg.foot).sub(pos(leg.knee)).normalize();
        const orientation = rot(leg.knee);
        const c = Math.cos(pitch), s = Math.sin(pitch);
        const lift = p[side+'Ankle'][1]-.082;
        for (let pass=0; pass<2; pass++) {
          const [mid,end] = chain(hip,target,pole,leg.a*scale,b*scale);
          const axis = new T.Vector3().fromArray(sub(end,mid)).normalize();
          const swing = new T.Quaternion().setFromUnitVectors(shin,axis);
          const normal = new T.Vector3(0,1,0).applyQuaternion(swing.multiply(orientation).invert());
          if (legacy) {normal.x *= -1; normal.z *= -1;}
          if (side==='right') normal.x *= -1;
          // Bind-pose sole extrema in mm, mirrored at the ankle. Scale
          // with the model's shoe height and allow for sub-mm rounding.
          const depth = (x,y,z,w) => (1-w)*(y*c+z*s)+w*(y*normal.y-x*normal.x-z*normal.z);
          const heel = Math.max(153*c+34*s,depth(-31,153,2,.06),
            depth(4,152,-43,.12),depth(-10,152,-48,.14));
          target[1] = lift+heel*(shoes+.082)/153+.0007;
        }
      } else if (p.seated && pitch < 0) {
        // Estimate heel depth for an unfamiliar shoe from the ankle height.
        const height = shoes+.082;
        target[1] += height*(Math.cos(pitch)-.6*Math.sin(pitch)-1);
      }
      leg.pole = pole;
      leg.target = target;
    }
    // With neither hand available a high heel can hold both knees visibly
    // above the ground. Find the least forward shift bringing one kneecap
    // down, keeping both ankle targets in world space throughout the solve.
    if (front && brace && !arms.some(arm=>arm.support) && p.hips[1]<.60) {
      const forward = [Math.sin(p.yaw),0,Math.cos(p.yaw)];
      const bases = legs.map(leg=>pos(leg.hip).toArray());
      const lowest = shift => Math.min(...legs.map(({target,pole,a,b},i)=>{
        const base = bases[i].map((x,j)=>x+forward[j]*shift);
        return chain(base,target,pole,a*scale,b*scale)[0][1];
      }));
      // Vita's knee skin lies 21–23 mm below the joint in this pose.
      const radius = .024;
      let lo=0, hi=.115;
      if (lowest(lo)>radius && lowest(hi)<lowest(lo)) {
        for (let k=0;k<8;k++) {
          const mid=(lo+hi)/2;
          if (lowest(mid)>radius) lo=mid;
          else hi=mid;
        }
        const shift = lo*brace*ease((.60-p.hips[1])/.15);
        group.position.addScaledVector(new T.Vector3(...forward),shift);
      }
    }
    for (const leg of legs) placeFoot(leg,leg.target,scale);
    for (const {side,upper,lower,hand,a,b,palm,support,swing} of arms) {
      // A free arm travels with its shoulder without inheriting the extra
      // torso pitch used to put the opposite palm on the floor.
      if (brace && support < 1) upper.quaternion.slerp(rot(upper.parent).invert().multiply(swing),1-support);
      if (!support) continue;
      const target = mix(pos(hand).toArray(),p[side+'Hand'],support);
      // Wrist to palm thickness in the normalized preview scale.
      target[1] += .022*Math.sin(Math.PI*support)-.012*support;
      const pole = bend(p,side,'Shoulder','Elbow','Hand');
      const base = pos(upper);
      const distance = base.distanceTo(new T.Vector3().fromArray(target));
      // Ease into extension over the last 15 mm. A hard clamp to a straight
      // arm gives the elbow near-infinite angular speed at lift-off.
      const limit = a+b-.003;
      const reach = Math.min(distance,limit)-Math.max(0,.015-Math.abs(distance-limit))**2/.06;
      const adjusted = mix(base.toArray(),target,reach/Math.max(.001,distance));
      const [mid,end] = chain(base.toArray(),adjusted,pole,a,b);
      // Even with a matching wrist the natural elbow can sit off the IK
      // bend plane. Fade both local rotations before the hand lifts.
      const freeUpper = upper.quaternion.clone(), freeLower = lower.quaternion.clone();
      aim(upper,lower,mid);
      aim(lower,hand,end);
      const free = (1-support)**2;
      upper.quaternion.slerp(freeUpper,free);
      lower.quaternion.slerp(freeLower,free);
      hand.quaternion.copy(rot(lower).invert().multiply(palm));
    }
  }

  const bind = rot(norm('hips'));
  const links = [];
  for (const {side,hip,knee,foot} of legs) {
    const {upper,lower,hand} = arms.find(arm=>arm.side===side);
    const link = (node,child,from,to,basis)=>{
      const axis = pos(child).sub(pos(node)).normalize();
      links.push({node,axis,from:side+from,to:side+to,basis});
    };
    link(hip,knee,'Hip','Knee','hips');
    link(knee,foot,'Knee','Ankle','hips');
    link(upper,lower,'Shoulder','Elbow','chest');
    link(lower,hand,'Elbow','Hand',side+'Forearm');
  }
  group.updateMatrixWorld(true);
  for (const leg of legs) leg.surface = shoeSurface(group,raw,leg.side);

  function guideLegs(p,dt) {
    const grip=p.rigid?.part;
    const knee=grip?.endsWith('Knee');
    const raised=knee ? p.rigid.weight : grip?.endsWith('Ankle') ? ease((p[grip][1]-.082)/.16) : 0;
    // A seated rise unloads the hands while both legs are still folded.
    // Keep the hinge aligned as the pelvis rises. Only change axial twist
    // since the recovery already placed the knee and the entire sole.
    const recovery=vita && !p.rigid && !p.ragdoll ? Math.max(
      ease((p.support ?? 0)/.16),p.seated ? 1-ease((p.hips[1]-.62)/.24) : 0) : 0;
    for (const leg of legs) {
      const part = leg.side+'Ankle';
      const amount = Math.max(p.ragdoll ?? 0,raised,recovery);
      if (amount) {
        // Keep the supporting sole's orientation when guiding both knees.
        const pinned=knee && p.held===leg.side+'Knee';
        const plant=pinned ? 1-ease((p[part][1]-.082)/.08) : 1;
        const sole=raised && part!==grip && !p.ragdoll && plant ? rot(leg.foot) : null;
        hingeLeg(leg,bind,amount,dt,p.rigid,pinned,!!recovery);
        if (sole) leg.foot.quaternion.slerp(rot(leg.knee).invert().multiply(sole),plant);
        if (knee && plant && !p.ragdoll && p[part][1]<.16) {
          const height=pos(leg.foot).y;
          if (height<soleDepth(leg,bind,.082+shoes)) clearPinnedBoot(leg,bind,height);
        }
      }
      else leg.thighTurn = leg.footTurn = null;
    }
  }

  let paired = false, beforePair;
  const carry = new T.Vector3();
  // Keep a lifted avatar in place when the second grip arrives. Only shift
  // the torso if a pin is outside arm reach. Share excessive span evenly.
  function supportWrists(dt) {
    if (beforePair) {
      carry.copy(beforePair).sub(group.position);
      beforePair = null;
    } else if (carry.lengthSq()) carry.multiplyScalar(Math.exp(-dt*14));
    const reach = [];
    for (const {pin,release,upper,a,b} of arms) {
      if (pin && !release) reach.push({delta:pin.clone().sub(pos(upper)),span:a+b-.001});
    }
    const error = new T.Vector3(), delta = new T.Vector3();
    for (let i=0;i<4;i++) {
      error.set(0,0,0);
      let count = 0;
      for (const r of reach) {
        const length = delta.subVectors(r.delta,carry).length();
        if (length<=r.span) continue;
        error.addScaledVector(delta,1-r.span/length);
        count++;
      }
      if (!count) break;
      carry.addScaledVector(error,1/count);
    }
    group.position.add(carry.clampLength(0,.20));
    if (!paired && carry.lengthSq()<1e-8) carry.set(0,0,0);
  }

  const feet = {};
  function doll(p,elapsed) {
    const dt = hanging ? elapsed : NaN;
    const w = clamp(p.ragdoll);
    const f = dollFrames(p,feet,dt);
    const tilt = pelvicTilt(p,f.hips);
    if (tilt) f.hips.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),-tilt));
    const start = new Map();
    if (w<1) for (const joint of joints) if (joint) start.set(joint,entryTrunk?.get(joint) ?? rot(joint));
    function orient(joint,frame,axis) {
      if (!joint) return;
      const world = frame.clone().multiply(bind);
      if (w<1 && axis) {
        // Blend the direction separately from roll. Otherwise crossing the
        // half-turn branch moves the ankle and the pin jerks the whole body.
        const from = start.get(joint);
        const local = axis.clone().applyQuaternion(bind.clone().invert());
        const swing = new T.Quaternion().setFromUnitVectors(local.clone().applyQuaternion(from),local.applyQuaternion(world));
        const roll = swing.clone().invert().multiply(world);
        world.identity().slerp(swing,w).multiply(from.clone().slerp(roll,w));
      } else if (w<1) world.slerp(start.get(joint),1-w);
      joint.quaternion.copy(rot(joint.parent).invert().multiply(world));
    }
    // During free flight there is no shoe-height bias on the pelvis.
    group.position.lerp(new T.Vector3(...p.hips).sub(root).sub(center.clone().applyQuaternion(f.hips)),w);
    // A broad support is calibrated in the standing display frame. Dropping
    // the shoe offset would move all skin surfaces through the hands on entry.
    if(p.rigid?.supported)group.position.y+=shoes*w;
    orient(norm('hips'),f.hips);
    orient(spine,f.spine);
    orient(norm('chest'),f.chest);
    orient(norm('neck'),f.chest.clone().slerp(f.head,.35));
    orient(norm('head'),f.head);
    for (const {side,collar} of arms) {
      orient(collar,f.chest);
      const turn = side==='left' ? -Math.PI/2 : Math.PI/2;
      // Match encodePose's forward tilt when reaching overhead. A straight
      // down reference puts an upward forearm at the 180° swing singularity.
      // Measure elevation in chest space so the pose can tumble as a unit.
      const dir = new T.Vector3(...sub(p[side+'Hand'],p[side+'Elbow'])).normalize();
      const lift = T.MathUtils.smoothstep(dir.applyQuaternion(f.chest.clone().invert()).y,0,.8);
      const reference = new T.Quaternion().setFromEuler(new T.Euler(-lift*Math.PI/3,0,turn));
      f[side+'Forearm'] = f.chest.clone().multiply(reference);
    }
    for (const link of links) {
      const axis = link.basis==='hips' ? link.axis : null;
      orient(link.node,limbFrame(f[link.basis],link,p,dt),axis);
    }
    for (const {side,foot} of legs) orient(foot,f[side+'Foot']);
    // The held leg already has a roll history before the trunk loses support.
    guideLegs(p,elapsed);
    for (const {hand} of arms) hand.quaternion.slerp(new T.Quaternion(),w);
    // The socket offset stays in world space, even if the body rolls 180°.
    // Do not solve a second reach toward the cursor once the grip is gone.
    const lock = p.rigid;
    // Older skeleton-only takes have no avatar calibration. Reapplying
    // their raw Kino joint as a Vita pin would shift the whole character.
    if (!paired && lock?.weight>0 && lock.offset) {
      const pin = new T.Vector3(...(p.held ? lock.target : p[lock.part]));
      pin.add(new T.Vector3(...lock.offset));
      group.position.addScaledVector(pin.sub(pos(norm(bone(lock.part)))),lock.weight);
    }
    if (paired || carry.lengthSq()) supportWrists(elapsed);
    // When an inverted ankle carries the body, the boot's socket offset
    // lifts every other contact. Restore only hands and feet seeking ground.
    const ankleHold=lock?.part.endsWith('Ankle');
    if (ankleHold || p.seated) for (const {side,upper,lower,hand,a,b} of arms) {
      // The seated prop is behind the hips. Match its contact even when
      // the original grip was a knee or hand, without lowering the torso.
      const brace=p.seated ? p[side+'Brace'] ?? 0 : 0;
      // A narrower avatar raises the lower shoulder when lying sideways.
      // Transfer support from the elbow to the hand as the chest rises.
      if (brace) {
        const elbow=p[side+'Elbow'][1], y=pos(lower).y;
        const contact=w*brace*ease((.16-elbow)/.10);
        if (contact && y>elbow) {
          setEndHeight(upper,lower,y+(elbow-y)*contact,p.yaw);
          const wrist=pos(hand).y;
          if (wrist<.061) setEndHeight(lower,hand,.061,p.yaw);
        }
      }
      const height=.077-.011*brace;
      const gap=Math.max(0,p[side+'Hand'][1]-height);
      const grounded=w*ease(1-gap/.14);
      const palm=brace*ease((p[side+'Elbow'][1]-.085)/.115);
      if (ankleHold) supportLimb(upper,lower,hand,a,b,height+gap,grounded*(1-brace));
      if (palm && grounded) {
        // A straightening elbow can use up the entire horizontal reach.
        // Follow the palm in world space, rolling off its heel if necessary
        // instead of sliding it back beneath the moving shoulder.
        const origin=pos(upper), target=new T.Vector3(...p[side+'Hand']);
        const goal=reachLimit(origin,target,a+b-.001);
        const end=pos(hand).lerp(goal,grounded*palm);
        placeLimb(upper,lower,hand,end.toArray(),bend(p,side,'Shoulder','Elbow','Hand'),a,b);
      }
    }
    for (const leg of legs) {
      const {side,foot,knee} = leg;
      let ankle = pos(foot);
      if (ankle.y>.4) continue;
      let radius = soleDepth(leg,bind,.082+shoes);
      if (ankleHold && p.held!==side+'Ankle') {
        const gap=Math.max(0,p[side+'Ankle'][1]-.082);
        if (gap<.15 && ankle.y>radius+gap+.001) {
          supportLimb(leg.hip,knee,foot,leg.a*scale,leg.b*scale,radius+gap+.001,w*ease(1-gap/.15));
          ankle=pos(foot);
          radius=soleDepth(leg,bind,.082+shoes);
        }
      }
      if (ankle.y>=radius) continue;
      if (p.held===side+'Ankle') clearPinnedBoot(leg,bind,ankle.y);
      else if (p.held===side+'Knee') setEndHeight(knee,foot,radius,p.yaw);
      else {
        leg.pole = bend(p,side,'Hip','Knee','Ankle');
        ankle.y = radius;
        placeFoot(leg,ankle.toArray(),scale);
      }
    }
  }

  function update(p,time,wristOffsets) {
    const dt = time-last;
    const jump = !(dt >= 0 && dt <= .15);
    last = time;
    const pins = p.rigid?.anchors;
    // An elbow can remain fixed after its wrist is released. Only a
    // wrist should put the torso into the paired reach calculation.
    const wrists = wristOffsets?.leftHand || wristOffsets?.rightHand;
    const resetPins = jump || (!wristOffsets && (p.held || !p.rigid));
    if (resetPins) {
      beforePair = null;
      carry.set(0,0,0);
    } else if (wrists && !paired) beforePair = group.position.clone();
    paired = !!wrists;
    for (const arm of arms) {
      const part = arm.side+'Hand';
      const offset = wristOffsets?.[part];
      const target = offset && pins?.find(a=>a.part===part)?.target;
      const elbow = arm.side+'Elbow';
      const calibration = wristOffsets?.[elbow];
      const joint = calibration && pins?.find(a=>a.part===elbow);
      arm.shoulderPinned = pins?.some(a=>a.part===arm.side+'Shoulder');
      if (resetPins) arm.pin = arm.elbowPin = null;
      if (joint) {
        arm.elbowPin = new T.Vector3(...joint.target).add(new T.Vector3(...calibration));
        arm.elbowRelease = 0;
      } else if (arm.elbowPin) {
        arm.elbowRelease += dt;
        if (arm.elbowRelease>=.20) arm.elbowPin = null;
      }
      if (target) {
        arm.pin = new T.Vector3(...target).add(new T.Vector3(...offset));
        arm.release = 0;
      } else if (arm.pin) {
        arm.release += dt;
        if (arm.release>=.20) arm.pin = null;
      }
    }
    // The first suspended tick replaces pelvis and gaze angles with trunk
    // angles. Blend from the last rendered trunk, never across a replay seek.
    if (jump || !(p.ragdoll>0 && p.ragdoll<1)) entryTrunk = null;
    else if (!hanging) {
      const start = [norm('hips'),spine,norm('chest'),norm('neck'),norm('head')];
      // Keep the shrug made by reachPin as this arm begins to bear weight.
      for (const arm of arms)
        if (heldWrist(p,arm) || p.held===arm.side+'Elbow') start.push(arm.collar);
      entryTrunk = new Map(start.filter(Boolean).map(node=>[node,rot(node)]));
    }
    if (!(p.ragdoll>=1)) upright(p,time,jump);
    else previous = null;
    if (p.ragdoll>0) doll(p,dt);
    else if (hanging) for (const arm of arms) arm.height = arm.bearing = arm.descent = arm.palmLift = null;
    hanging = p.ragdoll>0;
    const brace = p.support ?? 0;
    const offer = p.offer && !brace ? p.offer : null;
    for (const arm of arms) {
      const weight = offer?.side===arm.side ? offer.weight : 0;
      if (!weight && !arm.turn) continue;
      // A fall can take the offer away in one tick. Unwind before a palm
      // needs to brace, and never carry residual twist through a replay seek.
      const target = weight ? weight*offerTurn(arm,p.yaw) : 0;
      const step = jump || !dt || brace ? Infinity : 9*dt;
      arm.turn = clamp(target,arm.turn-step,arm.turn+step);
      arm.lower.rotateOnAxis(arm.axis,arm.turn);
    }
    for (const {node,side,angle} of fingers) {
      const opening = p[side+'Brace'] ?? p.brace ?? 0;
      const grasp = p.rigid?.wrists?.[side] ?? (p.grasp?.side===side+'Hand' ? p.grasp.weight : 0);
      const relax = offer?.side===side ? .42*offer.weight*(1-grasp) : 0;
      node.rotation.z = angle*(1-opening)*(1+1.4*grasp-relax);
    }
    if (!paired && !hanging && p.rigid?.weight>0 && p.rigid.offset) pinLift(p,norm(bone(p.rigid.part)),group,legs,arms,scale,vita);
    if (!hanging) {
      if (paired || carry.lengthSq()) supportWrists(dt);
      guideLegs(p,dt);
    }
    for (const arm of arms) {
      if (arm.pin || arm.elbowPin) fitArmPins(arm);
      steadyGrip(arm,p,dt);
      guideArm(arm,p,dt);
      if (hanging || (brace && !arm.support)) clearFingers(arm,p,dt);
    }
    if (vrm.lookAt) {
      vrm.lookAt.yaw = p.gaze.x*72;
      vrm.lookAt.pitch = p.gaze.y*58;
    }
    face(p,jump ? 0 : Math.min(dt,1/30));
    group.updateMatrixWorld(true);
    if (jump) vrm.springBoneManager?.reset();
  }
  function point(name) {
    const key = bone(name);
    const node = raw(key === 'chest' && raw('upperChest') ? 'upperChest' : key);
    return node && pos(node).toArray();
  }
  function syncBones() {
    vrm.humanoid.update();
    group.updateMatrixWorld(true);
  }
  // Match this avatar's actual palm span, not a controller-to-wrist
  // offset. This final display pass never changes the pointer or rig.
  function meetPalm({side,center,along,back,weight,curl}) {
    if (!(weight>0)) return;
    const {upper,lower,hand,a,b} = arms.find(arm=>arm.side===side);
    const index=norm(side+'IndexProximal'), little=norm(side+'LittleProximal');
    if (!index || !little) return;
    const origin=pos(hand), mid=pos(index).lerp(pos(little),.5);
    const reach=mid.sub(origin), span=reach.length();
    const sign=side==='left' ? -1 : 1;
    const across=pos(index).sub(pos(little)).multiplyScalar(sign);
    if (span<.025 || across.length()<.018) return;
    const normal=reach.normalize().clone().cross(across).normalize();
    const out=back.clone().negate();
    // Cross the fingers diagonally over the other palm, leaving room
    // beside the heel for the curled fingertips and opposing thumb.
    const dir=along.clone().negate().projectOnPlane(out).normalize()
      .applyAxisAngle(out,-sign*.78);
    if (normal.lengthSq()<.9 || dir.lengthSq()<.9) return;
    const palm=center.clone().addScaledVector(along,.019).addScaledVector(out,.038);
    // Lower invitations leave less room to bend the wrist. Turn the
    // fingers in the palm plane towards the forearm instead of folding
    // the hand back onto its sleeve.
    const shaft=palm.clone().sub(pos(upper)).normalize();
    const natural=shaft.clone().projectOnPlane(out);
    if(natural.lengthSq()>.08){
      const angle=Math.atan2(out.dot(dir.clone().cross(natural)),dir.dot(natural));
      dir.applyAxisAngle(out,clamp(angle-clamp(angle,-.84,.84),-.78,.78));
    }
    const goal=palm.addScaledVector(dir,-span*.83);
    const elbow=pos(lower).sub(pos(upper));
    const outward=pos(upper).sub(pos(arms.find(arm=>arm.side!==side).upper)).normalize();
    const pole=elbow.normalize().lerp(outward.multiplyScalar(.62).setY(-1),weight);
    const basis=(y,z)=>new T.Quaternion().setFromRotationMatrix(
      new T.Matrix4().makeBasis(y.clone().cross(z),y,z));
    const target=basis(dir,out).multiply(basis(reach,normal).invert()).multiply(rot(hand));
    const saved=new Map([upper,lower,hand].map(n=>[n,n.quaternion.clone()]));
    try {
      placeLimb(upper,lower,hand,origin.lerp(goal,weight).toArray(),pole.toArray(),a,b);
      const world=rot(hand).slerp(target,weight);
      // Share roll with the forearm. Swivelling around its own axis
      // preserves both segment lengths and the position of the wrist.
      const axis=pos(hand).sub(pos(lower)).normalize();
      const start=normal.clone().projectOnPlane(axis).normalize();
      const end=out.clone().projectOnPlane(axis).normalize();
      const twist=Math.atan2(axis.dot(start.clone().cross(end)),start.dot(end));
      lower.quaternion.multiply(new T.Quaternion().setFromAxisAngle(
        axis.applyQuaternion(rot(lower).invert()),clamp(twist,-1.2,1.2)*weight));
      hand.quaternion.copy(rot(lower).invert().multiply(world));
      const bend=dir.clone().cross(out).negate();
      const fold=(node,angle,hinge)=>{
        if(!node)return;
        saved.set(node,node.quaternion.clone());
        const local=hinge.clone().applyQuaternion(rot(node.parent).invert());
        node.quaternion.slerp(new T.Quaternion().setFromAxisAngle(local,angle),weight);
      };
      for(const [i,finger] of ['Index','Middle','Ring','Little'].entries()){
        const f=side+finger, close=curl*(.86+i*.06);
        fold(norm(f+'Proximal'),.05+.23*close,bend);
        fold(norm(f+'Intermediate'),.10+.81*close,bend);
        fold(norm(f+'Distal'),.06+.51*close,bend);
      }
      // The thumb opposes the other fingers from the side of the palm.
      const thumb=norm(side+'ThumbProximal');
      if(thumb){
        const hinge=pos(thumb).sub(pos(hand)).normalize().cross(out).negate().normalize();
        fold(norm(side+'ThumbMetacarpal'),.08+.29*curl,hinge);
        fold(thumb,.12+.44*curl,hinge);
        fold(norm(side+'ThumbDistal'),.05+.34*curl,hinge);
      }
      syncBones();
    } finally {
      // Keep the displayed raw bones. Restore the normalized animation
      // inputs immediately so no rotation accumulates on the next tick.
      for(const [node,q] of saved)node.quaternion.copy(q);
    }
  }
  return {group,rig,update,point,legacy,vita,raw,normalized:norm,syncBones,meetPalm,dispose:() => VRMUtils.deepDispose(group)};
}

export async function loadAvatar(source = './assets/Vita.vrm') {
  let bytes;
  if (typeof source === 'string') {
    const response = await fetch(source);
    if (!response.ok) throw new Error('Missing avatar');
    bytes = await response.arrayBuffer();
  } else {
    if (source.size > 100*1024*1024) throw new RangeError('File too large');
    bytes = await source.arrayBuffer();
  }
  const view = new DataView(bytes);
  if (view.getUint32(0,true)!==0x46546c67 || view.getUint32(4,true)!==2 ||
      view.getUint32(8,true)!==bytes.byteLength) throw new Error('Invalid VRM');
  // Only the file chosen by the user and its embedded resources are needed.
  const manager = new T.LoadingManager();
  manager.setURLModifier(url => {
    if (!/^(data|blob):/.test(url)) throw new Error('External resource in VRM');
    return url;
  });
  const loader = new GLTFLoader(manager);
  loader.register(parser => new VRMLoaderPlugin(parser));
  const gltf = await loader.parseAsync(bytes,'');
  try {
    const {vrm} = gltf.userData;
    if (!vrm?.humanoid) throw new Error('Missing humanoid');
    VRMUtils.removeUnnecessaryVertices(vrm.scene);
    VRMUtils.combineSkeletons(vrm.scene);
    return fit(vrm,gltf.parser);
  } catch (error) {
    VRMUtils.deepDispose(gltf.scene);
    throw error;
  }
}
