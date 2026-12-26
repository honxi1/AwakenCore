import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3,Ray,Line3} from 'three';
import {createScene} from '../src/scene/index.mjs';

const rig={
  left:{upper:.237304018757798,fore:.23194584179381414,thigh:.4035251675968225,shin:.4664747725426109},
  right:{upper:.2373085200813373,fore:.23194429375960127,thigh:.4035248682028813,shin:.46647519165768553},
  shoulderWidth:.2352569463825028,shoulderHeight:.43959273549670086,
};
const v=a=>new Vector3(...a);
function interpolate(from,to,t) {
  return from.map((x,i)=>x+(to[i]-x)*t*t*(3-2*t));
}

test('a folding elbow does not launch the forearm during a feet-first release',()=>{
  // Two staged grips, one above the shoulder and one at the waist. Use
  // rounded measurements from the web input and retain 120 Hz substeps.
  const limb={upper:.237,fore:.232,thigh:.404,shin:.466};
  const rig={left:limb,right:limb,shoulderWidth:.235,shoulderHeight:.44};
  const scene=createScene(),left='leftHand',right='rightHand';
  scene({v:1,op:'init',trial:true,idleSeed:42,rig});
  const a=[.301,1.681,.094],b=[-.389,.931,-.014],start=[-.339,.931,-.014];
  const commands=new Map([
    [18,['grab',left]],[55,['lift',left,[-.083,.096,.011]]],[126,['pin',left,a]],
    [139,['grab',right]],[242,['pin',right,b]],[270,['unpin',right]],[303,['unpinAll']],
  ]);
  let previous,peak=0,count=0,state;
  for(let i=0;i<720;i++){
    const batch=commands.has(i)?[commands.get(i)]:[];
    // 690 ms before each drag, 380 ms travel. Smaller motions inside
    // the tap radius at the beginning of each stroke have no move command.
    const time=at=>Math.min(1,((i-at)/60-.69)/.38);
    if(i>=62 && i<=83)batch.push(['move',interpolate([.301,.931,.094],a,time(18))]);
    if(i===139)batch.push(['move',start]);
    if(i>=190 && i<=204)batch.push(['move',interpolate(start,b,time(139))]);
    const r=scene({op:'step',v:1,commands:batch,dt:1/60,capture:i>=302});
    state=r.frame.state;
    for(const f of r.samples??[]){
      const ray=v(f.pose.leftHand).sub(v(f.pose.leftElbow));
      if(i>=303 && f.state==='landing'){
        peak=Math.max(peak,ray.angleTo(previous)*180/Math.PI);
        count++;
      }
      previous=ray;
    }
    if(i>303 && state==='idle')break;
  }
  assert.ok(count>45 && peak<14,'landing forearm degrees per substep '+peak);
  assert.equal(state,'idle');
});

// Test both the wrist and the surface beyond it, all the way back to
// the elbow. A clear endpoint can still leave a forearm through a thigh.
function gap(elbow,tip,start,end) {
  const a=v(start),b=v(end),hit=new Vector3();
  const path=new Ray(elbow,tip.clone().sub(elbow).normalize());
  const sq=path.distanceSqToSegment(a,b,hit);
  if (hit.distanceToSquared(elbow)>tip.distanceToSquared(elbow))
    return new Line3(a,b).closestPointToPoint(tip,true,hit).distanceTo(tip);
  return Math.sqrt(Math.max(0,sq));
}

function checkRelease(p,prior,at) {
  for (const side of ['left','right']) {
    const shoulder=v(p[side+'Shoulder']),elbow=v(p[side+'Elbow']),hand=v(p[side+'Hand']);
    const tag=side+' at release step '+at;
    assert.ok(Math.abs(elbow.distanceTo(shoulder)-rig[side].upper)<1e-5,'upper length '+tag);
    assert.ok(Math.abs(hand.distanceTo(elbow)-rig[side].fore)<1e-5,'lower length '+tag);
    assert.ok(shoulder.distanceTo(v(prior[side+'Shoulder']))<.03,'shoulder jump '+tag);
    assert.ok(elbow.distanceTo(v(prior[side+'Elbow']))<.035,'elbow jump '+tag);
    assert.ok(hand.distanceTo(v(prior[side+'Hand']))<.055,'wrist jump '+tag);
    const tip=hand.clone().add(hand.clone().sub(elbow).setLength(.14));
    assert.ok(gap(elbow,tip,p.hips,p.chest)>.15,'trunk '+tag);
    for (const leg of ['left','right']) {
      assert.ok(gap(elbow,tip,p[leg+'Hip'],p[leg+'Knee'])>.11,leg+' thigh '+tag);
    }
  }
}

for (const pair of [true,false]) test(pair ?
  'releasing both wrists after a cross-body pull clears the trunk and thighs' :
  'the released hand stays outside the body as a single lift falls',()=>{
  const scene=createScene();
  const start=scene({v:1,op:'init',trial:true,hoverReach:false,idleSeed:42,rig}).frame.pose;
  const first=pair?[.28,1.13,0]:[.30,2,0];
  const last=pair?[-.32,1.13,0]:[-.15,1.25,0];
  const move=pair?96:100,release=42+move+50+1;
  let prior=start,landed=false,stood=false;
  for (let i=1;i<release+700;i++) {
    const commands=[];
    if (i===1) {
      if (pair) commands.push(['pin','rightHand',[-.27,.94,.06]]);
      else commands.push(['grab','leftHand'],['lift','leftHand',[0,0,0]]);
    }
    if (i<release) {
      const target=i<=42 ? interpolate(start.leftHand,first,i/42) :
        interpolate(first,last,Math.min(1,(i-42)/move));
      commands.push(pair ? ['pin','leftHand',target] : ['move',target]);
    } else if (i===release) commands.push(pair ? ['unpinAll'] : ['release',false]);
    const {samples}=scene({v:1,op:'step',dt:1/120,observer:[0,1.55,3],commands,capture:true});
    const {pose,state}=samples[0];
    if (i>=release && (state==='landing' || state==='rise')) {
      checkRelease(pose,prior,i-release);
      if (state==='landing') landed=true;
    } else if (landed && state==='idle') {
      stood=true;
      break;
    }
    prior=pose;
  }
  assert.ok(landed,'expected the release to reach the landing controller');
  assert.ok(stood,'expected to finish standing');
});

function palmGap(p) {
  const [a,b,c,d]=['left','right'].flatMap(side=>{
    const elbow=v(p[side+'Elbow']),hand=v(p[side+'Hand']);
    return [elbow,hand.clone().add(hand.clone().sub(elbow).setLength(.14))];
  });
  return gap(a,b,c.toArray(),d.toArray());
}

for(const side of ['left','right'])test(side+' palm clears the other forearm as both grips return from head height',()=>{
  const scene=createScene();
  const start=scene({v:1,op:'init',trial:true,hoverReach:false,idleSeed:42,rig}).frame.pose;
  const held=side==='left'?'rightHand':'leftHand',moving=side+'Hand';
  const sign=side==='left'?1:-1;
  const from=[.30*sign,1.58,.03],to=[-.28*sign,1.58,.03],other=[-.28*sign,1.45,.10];
  let prior=start;
  for(let i=1;i<=243;i++){
    const commands=[];
    if(i===1)commands.push(['pin',held,other]);
    if(i<=182){
      const target=i<=42?interpolate(start[moving],from,i/42):interpolate(from,to,Math.min(1,(i-42)/90));
      commands.push(['pin',moving,target]);
    }else if(i===183)commands.push(['unpinAll']);
    const {frame}=scene({v:1,op:'step',dt:1/120,commands,observer:[0,1.55,3]});
    if(i>182){
      const distance=palmGap(frame.pose);
      assert.ok(distance>.06,'return clearance '+distance+' at '+i);
      checkRelease(frame.pose,prior,i-182);
    }
    prior=frame.pose;
  }
});

for(const side of ['left','right'])test(side+' wrist release leaves room for the palms throughout a sit-up',()=>{
  const scene=createScene(),part=side+'Hand',s=side==='left'?1:-1;
  let prior=scene({v:1,op:'init',trial:true,hoverReach:false,idleSeed:42,rig}).frame.pose;
  const start=prior[part],high=[.30*s,2,0],low=[-.15*s,1.25,0];
  const move=(a,b,t)=>a.map((x,j)=>x+(b[j]-x)*(t*t*(3-2*t)));
  let steps=0,state;
  for(let i=1;i<=912;i++){
    const commands=[];
    if(i<=192)commands.push(['pin',part,i<=42 ? move(start,high,i/42) : move(high,low,Math.min(1,(i-42)/100))]);
    if(i===193)commands.push(['unpinAll']);
    const {samples}=scene({v:1,op:'step',dt:1/120,commands,observer:[0,1.55,3],capture:true});
    const {pose}=samples[0];
    state=samples[0].state;
    if(state==='rise'){
      if(pose.recline>0)steps++;
      const distance=palmGap(pose);
      assert.ok(distance>.104,'return clearance '+distance+' at '+i);
      checkRelease(pose,prior,i-192);
    }
    prior=pose;
    if(i>192 && state==='idle')break;
  }
  assert.ok(steps>30,'expected a reclined recovery');
  assert.equal(state,'idle');
});
