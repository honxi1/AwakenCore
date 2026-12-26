import test from 'node:test';
import assert from 'node:assert/strict';
import {Body} from '../src/actor/body.mjs';

const hz=120;
function wrists(b,x,y,z,w=.27) {
  b.pin('rightHand',[x-w,y,z]);
  b.pin('leftHand',[x+w,y,z]);
}
const dist=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const tilt=p=>Math.acos((p.chest[1]-p.hips[1])/dist(p.chest,p.hips));
function tick(b,n=1) {
  for (let i=0;i<n;i++) b.advance(1/hz);
  return b.pose;
}

for (const direction of [-1,1]) test('two-arm lateral pull transfers support, direction '+direction,()=>{
  const b=new Body();
  const lead=direction>0?'leftAnkle':'rightAnkle';
  let step=0,maxTilt=0;
  for(let i=0;i<330;i++){
    const u=Math.min(i/192,1);
    const x=direction*.77*u*u*(3-2*u);
    wrists(b,x,1.19,.11);
    const p=tick(b);
    step=Math.max(step,p[lead][1]-.082);
    maxTilt=Math.max(maxTilt,tilt(p));
    assert.ok(p.leftAnkle[0]>p.rightAnkle[0],'no crossed stance');
    assert.ok(Math.min(p.leftAnkle[1],p.rightAnkle[1])<.10,'one shoe in support');
    assert.ok(!p.rigid.airborne);
    if(i>12) assert.ok(dist(p.leftHand,[x+.27,1.19,.11])<.015);
  }
  assert.ok(step>.008,'actually lift the leading shoe');
  assert.ok(b.pose[lead][0]*direction>.29,'place foot in pull direction');
  assert.ok(maxTilt<.59,'no lateral collapse');
});

test('low backward pull bends the knees without a false flight',()=>{
  const b=new Body();
  let lowest=1,peak=0;
  for(let i=0;i<420;i++){
    const u=Math.min(1,i/215),v=Math.max(0,Math.min(1,(i-240)/120));
    wrists(b,0,1.05-.24*v,-.77*u,.16);
    const p=tick(b);
    lowest=Math.min(lowest,p.hips[1]);
    peak=Math.max(peak,tilt(p));
    assert.ok(!p.rigid.airborne);
  }
  assert.ok(lowest<.87 && lowest>.54);
  assert.ok(peak<.9);
});

function releaseAt(y){
  const b=new Body();
  wrists(b,0,2.24,0);
  tick(b,150);
  assert.equal(b.state,'suspended');
  for(let i=1;i<=120;i++){
    wrists(b,0,2.24+(y-2.24)*i/120,0);
    tick(b);
  }
  b.unpinAll();
  return b;
}

test('slow release just above the floor uses the first planted leg and unwinds gaze continuously',()=>{
  const b=releaseAt(1.85);
  let largest=0,minHip=1,planted=false;
  for(let i=0;i<220;i++){
    const last=b.pose.head,p=tick(b);
    if(i<50) largest=Math.max(largest,dist(last,p.head));
    minHip=Math.min(minHip,p.hips[1]);
    if(b.anchors?.lift?.plant){
      planted=true;
      assert.equal(b.state,'landing');
    }
  }
  assert.ok(planted && minHip>.79);
  assert.ok(largest<.022,'head jump '+largest);
  assert.equal(b.anchors,null);
});

test('a fresh pin takes over during a controlled landing',()=>{
  const b=releaseAt(1.85);
  tick(b,35);
  assert.ok(b.anchors?.lift?.plant);
  const target=[...b.pose.leftHand];
  b.pin('leftHand',target);
  tick(b,120);
  assert.equal(b.state,'locked');
  assert.ok(dist(b.pose.leftHand,target)<.01);
});

test('high release outside the support budget stays ballistic through impact',()=>{
  const b=releaseAt(2.67);
  let lowest=Infinity;
  for(let i=0;i<220;i++){
    const p=tick(b);
    assert.ok(!b.anchors?.lift?.plant);
    lowest=Math.min(lowest,p.hips[1]);
  }
  assert.ok(lowest<.5,'no assisted landing from an excessive height');
});
