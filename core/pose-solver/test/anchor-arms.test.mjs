import test from 'node:test';
import assert from 'node:assert/strict';
import {Line3,Ray,Vector3} from 'three';
import {createScene} from '../src/scene/index.mjs';

// Measured in metres, with independently calibrated upper/forearm lengths.
const rig={
  left:{upper:.237304018757798,fore:.23194584179381414,thigh:.4035251675968225,shin:.4664747725426109},
  right:{upper:.2373085200813373,fore:.23194429375960127,thigh:.4035248682028813,shin:.46647519165768553},
};
const measured={...rig,shoulderWidth:.2352569463825028,shoulderHeight:.43959273549670086};
const sides=['left','right'];
const hz=120;
// Time, wrist midpoint and half-width. Only the two wrists are driven.
const keys=[
  [0,.005,.925,.08,.284],[.55,0,1.15,.12,.265],[1.65,.78,1.31,.17,.27],[2.45,.78,1.31,.17,.27],
  [4,0,1.08,.04,.25],[5.5,0,1.06,-.76,.17],[6.5,0,1.06,-.76,.17],
  [7.7,.14,.79,-.85,.14],[8.25,.14,.79,-.85,.14],[9,.05,1.23,-.55,.23],
  [10.55,0,2.24,-.22,.3],[12,0,2.24,-.22,.3],[12.95,0,1.85,-.10,.32],
];
function pins(i){
  const t=i/hz;
  const end=keys.findIndex(k=>k[0]>=t);
  const a=keys[end<0?keys.length-1:end-1],b=keys[end<0?keys.length-1:end];
  const u=a===b?0:(t-a[0])/(b[0]-a[0]);
  const [,x,y,z,w]=a.map((v,j)=>v+(b[j]-v)*u*u*(3-2*u));
  return [['pin','rightHand',[x-w,y,z]],['pin','leftHand',[x+w,y,z]]];
}
function player(shape=rig){
  const scene=createScene();
  const initial=scene({v:1,op:'init',trial:true,hoverReach:false,idleSeed:42,rig:shape}).frame.pose;
  const step=(commands=[])=>scene({v:1,op:'step',dt:1/hz,observer:[0,1.55,3],capture:true,commands});
  return {initial,step};
}
const v=point=>new Vector3(...point);
const distance=(a,b)=>v(a).distanceTo(v(b));

// Check the whole forearm against the trunk with independent Three geometry.
// If the closest point of the ray lies past the wrist, use the endpoint.
function clearance(elbow,wrist,hips,chest){
  const ray=new Ray(elbow,wrist.clone().sub(elbow).normalize());
  const hit=new Vector3();
  const squared=ray.distanceSqToSegment(hips,chest,hit);
  if(hit.distanceToSquared(elbow)<=wrist.distanceToSquared(elbow))return Math.sqrt(squared);
  return new Line3(hips,chest).closestPointToPoint(wrist,true,hit).distanceTo(wrist);
}

function checkArm(p,side,i){
  const shoulder=v(p[side+'Shoulder']),elbow=v(p[side+'Elbow']),hand=v(p[side+'Hand']);
  assert.ok(Math.abs(shoulder.distanceTo(elbow)-rig[side].upper)<1e-5,side+' upper arm at '+i);
  assert.ok(Math.abs(hand.distanceTo(elbow)-rig[side].fore)<1e-5,side+' forearm at '+i);
  return {shoulder,elbow,hand};
}

// Measure along the torso, so a lean or a turn cannot change socket height.
function shoulders(p){
  const left=v(p.leftShoulder),right=v(p.rightShoulder);
  const up=v(p.neck).sub(v(p.hips)).normalize();
  return {width:left.distanceTo(right),height:left.lerp(right,.5).sub(v(p.hips)).dot(up)};
}

for(const side of sides)test('a dragged '+side+' wrist shares the measured rig without becoming a second pin',()=>{
  const {step}=player(measured);
  const other=side==='left'?'right':'left',sign=side==='left'?1:-1;
  const moving=side+'Hand',fixed=other+'Hand',goal=[-sign*.27,.94,.06];
  let start,previous=0;
  for(let i=0;i<240;i++){
    const commands=[];
    if(i===0)commands.push(['pin',fixed,goal]);
    if(i===60)commands.push(['grab',moving]);
    if(i>=60 && i<204){
      const t=Math.min(1,(i-60)/96);
      commands.push(['move',start.clone().lerp(v([-sign*.32,1.13,0]),t*t*(3-2*t)).toArray()]);
    }
    if(i===204)commands.push(['release',false]);
    const {frame,samples}=step(commands);
    const p=samples[0].pose;
    if(i===59)start=v(p[moving]);
    if(i<60)continue;
    assert.deepEqual(frame.anchors.map(a=>a.part),[fixed]);
    assert.equal(frame.grip?.part,i<204?moving:undefined);
    assert.ok(distance(p[fixed],goal)<.001,'fixed wrist slipped at '+i);
    for(const s of sides)checkArm(p,s,i);
    const w=p.rigid.wrists?.[side]??0;
    assert.ok(Math.abs(w-previous)<.13,'wrist pressure jumped at '+i);
    if(i>=90 && i<204){
      assert.equal(w,1);
      assert.ok(Math.abs(shoulders(p).width-measured.shoulderWidth)<1e-4);
      assert.ok(Math.abs(shoulders(p).height-measured.shoulderHeight)<1e-4);
    }
    if(i===203)assert.ok(distance(p[moving],[-sign*.32,1.13,0])<.003);
    if(i>=230)assert.equal(w,0);
    previous=w;
  }
});

for(const shape of [rig,measured])test('both hard wrists stay locked through a lateral pull, reversal, low pull and lift'+
  (shape===measured?' with measured shoulders':''),()=>{
  const {initial,step}=player(shape),prior={};
  const start=shoulders(initial);
  let weight=0,extended=0;
  for(let i=1;i<13*hz;i++){
    const commands=pins(i);
    const {samples,frame}=step(commands);
    // The display deliberately interpolates one step behind the pin target.
    const p=samples[0].pose;
    if(shape===measured){
      const {width,height}=shoulders(p);
      if(i===Math.round(.21*hz/2)){
        assert.ok(width<start.width && width>shape.shoulderWidth,'shoulder width should blend in');
        assert.ok(height>start.height && height<shape.shoulderHeight,'shoulder height should blend in');
      }
      if(i>=30){
        assert.ok(Math.abs(width-shape.shoulderWidth)<1e-4,'shoulder width at '+i);
        assert.ok(Math.abs(height-shape.shoulderHeight)<1e-4,'shoulder height at '+i);
      }
      if(i<=9*hz){
        assert.equal(p.rigid.airborne,false,'false liftoff at '+i);
        assert.equal(frame.state,'locked','lost support at '+i);
      }
      if(i>=10.55*hz && i<=12*hz){
        assert.equal(p.rigid.airborne,true,'feet should leave the floor at '+i);
        assert.equal(frame.state,'suspended','lift at '+i);
      }
    }
    const {left,right}=p.rigid.wrists;
    assert.equal(left,right);
    assert.ok(left>=weight && left-weight<.13 && left<=1,'grip ramp at '+i);
    if(i===7)assert.ok(left>.2 && left<.8);
    if(i>=18)assert.equal(left,1);
    weight=left;
    for(const [,part,target] of commands){
      const side=part==='rightHand'?'right':'left';
      const {shoulder,elbow,hand}=checkArm(p,side,i);
      assert.ok(hand.distanceTo(v(target))<1e-5,part+' drift at '+i);
      const gap=clearance(elbow,hand,v(p.hips),v(p.chest));
      assert.ok(gap>.145,side+' forearm to trunk '+gap+' m at '+i);
      // The shoulder itself is inside the torso envelope. Check the arm
      // beyond that socket even if both its elbow and wrist are clear.
      const shaft=shoulder.clone().lerp(elbow,.5);
      assert.ok(clearance(shaft,elbow,v(p.hips),v(p.chest))>.14,side+' upper arm to trunk at '+i);
      const reach=hand.clone().sub(shoulder);
      const pole=elbow.clone().sub(shoulder).projectOnPlane(reach.clone().normalize());
      const previous=prior[side];
      if(shape===measured && i<=30){
        const before=previous?.shoulder??v(initial[side+'Shoulder']);
        assert.ok(shoulder.distanceTo(before)<.015,side+' shoulder jump at '+i);
      }
      if(previous){
        assert.ok(elbow.distanceTo(previous.elbow)<.03,side+' elbow jump at '+i);
        if(reach.length()>.985*(rig[side].upper+rig[side].fore)){
          extended++;
          assert.ok(pole.angleTo(previous.pole)<.14,side+' elbow swivel at '+i);
        }
      }
      prior[side]={shoulder,elbow,pole};
      if(i>=18)assert.equal(frame.pose.rigid.wrists[side],1);
    }
  }
  assert.ok(extended>0,'the trial must actually reach near-full extension');
});

// Move the target through the trunk. A wrist-only test misses fingers
// entering the body while the hand is turned inward.
for(const drag of [false,true])for(const travel of [96,9]){
  test(`cross-body ${drag?'drag':'pin'} clears the trunk in a ${travel}-tick sweep`,()=>{
    const {initial,step}=player(measured);
    const start=v([.28,1.13,0]),end=v([-.32,1.13,0]);
    const prep=42;
    let previous;
    for(let i=1;i<=prep+travel+50;i++){
      const commands=[];
      if(i===1){
        commands.push(['pin','rightHand',[-.27,.94,.06]]);
        if(drag)commands.push(['grab','leftHand']);
      }
      const t=i<=prep?i/prep:Math.min(1,(i-prep)/travel);
      const target=(i<=prep?v(initial.leftHand):start.clone())
        .lerp(i<=prep?start:end,t*t*(3-2*t)).toArray();
      commands.push(drag?['move',target]:['pin','leftHand',target]);
      const p=step(commands).samples[0].pose;
      if(i<prep)continue;
      const {elbow,hand}=checkArm(p,'left',i);
      const tip=hand.clone().addScaledVector(hand.clone().sub(elbow).normalize(),.11);
      const gap=clearance(elbow,tip,v(p.hips),v(p.chest));
      assert.ok(gap>.16,'forearm through fingertips to trunk '+gap+' m at '+i);
      if(previous)assert.ok(hand.distanceTo(previous)<.05,'wrist jumped at '+i);
      previous=hand;
    }
    assert.ok(previous.x<0,'the wrist must reach the opposite side');
  });
}

for(const side of sides)test(side+' upper arm clears the neck during a pinned sweep across the face',()=>{
  const {step,initial}=player(measured);
  const other=side==='left'?'right':'left',s=side==='left'?1:-1;
  const start=v([s*.30,1.58,.03]),end=v([-s*.28,1.58,.03]);
  const fixed=[-s*.28,1.45,.1];
  for(let i=1;i<=182;i++){
    const to=i<=42?start:end;
    const t=i<=42?i/42:Math.min(1,(i-42)/90);
    const target=(i<=42?v(initial[side+'Hand']):start.clone()).lerp(to,t*t*(3-2*t));
    const commands=i===1?[['pin',other+'Hand',fixed]]:[];
    commands.push(['pin',side+'Hand',target.toArray()]);
    const p=step(commands).samples[0].pose;
    if(i<42)continue;
    const {shoulder,elbow,hand}=checkArm(p,side,i);
    const shaft=shoulder.clone().lerp(elbow,.5);
    const axis=new Line3(shaft,elbow);
    assert.ok(clearance(shaft,elbow,v(p.chest),v(p.head))>.138,'upper arm to neck at '+i);
    assert.ok(axis.closestPointToPoint(v(p.head),true,new Vector3()).distanceTo(v(p.head))>.19,
      'upper arm to head at '+i);
    assert.ok(hand.distanceTo(target)<1e-5,side+' wrist drift at '+i);
  }
});

for(const [at,command] of [[145,['unpinAll']],[157,['unpinAll']],[166,['unpin','rightHand']]]){
  test('elbows and wrist weights remain continuous on '+command.join(' ')+' after frame '+at,()=>{
    const {step}=player(),single=command[0]==='unpin';
    let previous;
    for(let i=1;i<=at;i++)previous=step(pins(i));
    const anchor=previous.samples[0].pose.leftHand;
    for(let i=1;i<=36;i++){
      const current=step(i===1?[command]:[]);
      const p=current.samples[0].pose;
      for(const side of sides){
        checkArm(p,side,at+i);
        const joint=side+'Elbow';
        for(const [before,after] of [[previous.samples[0].pose,p],[previous.frame.pose,current.frame.pose]]){
          const shift=distance(before[joint],after[joint]);
          assert.ok(shift<.03,joint+' moved '+shift+' m at '+(at+i));
        }
        const held=single && side==='left';
        if(held)assert.ok(distance(p.leftHand,anchor)<1e-5,'remaining hand drifted');
        if(i<=24){
          const from=previous.samples[0].pose.rigid.wrists[side],to=p.rigid.wrists[side];
          if(held)assert.equal(to,1);
          else{
            assert.ok(to>=0 && to<=from && from-to<.09,side+' grip release at '+(at+i));
            if(i===12)assert.ok(to>.2 && to<.8);
            if(i===24)assert.ok(to<.01);
          }
        }
      }
      previous=current;
    }
    assert.deepEqual((previous.frame.anchors??[]).map(a=>a.part),single?['leftHand']:[]);
  });
}
