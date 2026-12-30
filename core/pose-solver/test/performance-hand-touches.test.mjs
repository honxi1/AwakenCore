// SPDX-License-Identifier: AGPL-3.0-only
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPerformance} from '@awaken-core/pose-solver/performance';
import {createResponse} from '@awaken-core/pose-solver/interaction';
import {createScene} from '@awaken-core/pose-solver/scene';
import {standingFrame} from '../../examples/performance/frame.mjs';

const run=()=>createPerformance({random:()=>.5});
const hair=(hand='left',patch={})=>({hand,part:'head',zone:'hair',source:'index',
  normal:[0,1,0],velocity:[0,0,.3],point:[0,1.75,0],depth:.012,since:0,...patch});
const arm=(hand='right')=>hair(hand,{part:'leftElbow',zone:'forearm',source:'palm'});
const front=(part,zone,patch={})=>hair('left',{part,zone,normal:[0,0,1],velocity:[.23,0,0],
  point:[0,part==='head'?1.61:1.3,.12],...patch});
const cheek=(side,hand='left')=>front('head','cheek',{side,hand});
const tick=(n,touches,over={})=>({v:1,op:'step',dt:.016,now:n*16,frame:standingFrame(n*.016),
  interaction:touches?{touches}:{},...over});

test('the measured stroke reaches relaxation memory once, independent of hand count and order',()=>{
  const actors=[run(),run(),run(),run()];
  for(let i=0;i<240;i++){
    const contacts=i<96?[hair(),hair('right')]:[];
    const [one,both,reverse,baseline]=[contacts.slice(0,1),contacts,[...contacts].reverse(),[]]
      .map((touches,j)=>actors[j](tick(i,touches)));
    assert.equal(one.status.mood.relax,both.status.mood.relax);
    assert.equal(one.status.mood.relax,reverse.status.mood.relax);
    assert.equal(one.pose.headYaw,baseline.pose.headYaw);
    for(const key of ['head','hips','leftHand','rightHand'])assert.deepEqual(both.pose[key],baseline.pose[key]);
    if(i===95)assert.ok(one.status.mood.relax>.30&&one.status.mood.relax<.39);
    if(i===239){
      assert.ok(one.status.mood.relax>.28&&one.status.mood.relax<.45);
      assert.equal(one.status.pet,0);
      assert.deepEqual(one.pose,baseline.pose);
      assert.ok(one.weights.MTH_Up>.04);
    }
  }
});

test('an acceptance is one pulse on the actual grip, equal on full and projected scene feedback',()=>{
  for(const dt of [1/60,1/120]){
    const solve=createScene(),respond=createResponse(),full=run();
    solve({v:1,op:'init',trial:true,idleSeed:42,stationaryIdle:true});
    let seen=0,last=0,peak=0;
    for(let n=0;n<Math.round(4/dt);n++){
      const grab=Math.round(1.2/dt);
      const commands=n===0?[['offer','leftHand']]:n===grab?[['grab','leftHand']]:
        n===grab+Math.round(.58/dt)?[['release',false]]:[];
      const q={v:1,op:'step',dt,commands,observer:[0,1.2,3]};
      const r=solve(q);
      if(r.frame.grip?.offered)seen++;
      const x=full({...q,scene:r,frame:r.frame});
      const y=respond(r,q,{});
      last=x.status.mood.relax;
      assert.equal(last,y.status.mood.relax);
      if(n<grab)assert.equal(last,0);
      peak=Math.max(last,peak);
    }
    assert.ok(seen>10);
    assert.ok(peak>.025&&peak<.055);
    assert.ok(last<peak&&last>peak*.9);
  }
});

test('pointer cancellation preserves independent touch memory but suspension stops all contacts',()=>{
  const contact=run(),cancel=run(),paused=run();
  for(let n=0;n<20;n++){
    const a=contact(tick(n,[hair()]));
    const b=cancel(tick(n,[hair()],{events:[{type:'cancel'}]}));
    const c=paused(tick(n,[hair()],{events:[{type:'suspend'}]}));
    assert.equal(a.status.pet,b.status.pet);
    assert.equal(a.status.mood.relax,b.status.mood.relax);
    assert.equal(c.status.pet,0);
    assert.equal(c.status.mood.relax,0);
  }
});

test('depth-axis brushing differs from a tap, both fade, and neither turns the head away from the observer',()=>{
  const swipe=run(),tap=run(),control=run();
  let peak=0;
  for(let n=0;n<110;n++){
    const a=swipe(tick(n,n<22?[hair()]:null));
    const b=tap(tick(n,n<22?[hair('left',{velocity:[0,-.35,0]})]:null));
    const c=control(tick(n));
    for(const k of ['yaw','headYaw','hips','head','neck','leftHand','rightHand','leftAnkle','rightAnkle']){
      assert.deepEqual(a.pose[k],c.pose[k],k);
    }
    assert.deepEqual(a.fingers,c.fingers);
    if(n===12){
      assert.ok(a.status.pet>.85&&b.status.pet>.20&&b.status.pet<.45);
      assert.ok(a.pose.headPitch>b.pose.headPitch+.045);
      assert.ok(a.weights.MTH_Up>.25&&a.pose.gaze.blink>.5);
    }
    if(n<22)peak=a.status.pet;
    if(n===22)assert.ok(a.status.pet<peak&&a.status.pet>peak*.8);
    if(n>100){
      assert.equal(a.status.pet,0);
      assert.equal(b.status.pet,0);
      assert.deepEqual(a.pose,c.pose);
      assert.deepEqual(b.pose,c.pose);
    }
  }
});

test('the order of the two hands does not change the response and one head cannot be stroked twice as hard',()=>{
  const actors=[run(),run(),run(),run()];
  const one=hair('left',{normal:[.6,.8,0]}),two=hair('right',{normal:[-.6,.8,0]});
  for(let n=0;n<40;n++){
    const [a,b,c,d]=[[one],[one,two],[two,one],[]].map((q,i)=>actors[i](tick(n,q)));
    assert.deepEqual(c,b);
    assert.equal(a.status.pet,b.status.pet);
    assert.equal(a.pose.gaze.blink,b.pose.gaze.blink);
    assert.equal(a.pose.headPitch,b.pose.headPitch);
    assert.equal(b.pose.roll,d.pose.roll);
    if(n===30)assert.ok(a.pose.roll-d.pose.roll>.08);
  }
});

test('a shoulder or forearm retains its own reaction across a head contact and a primary-pointer cancellation',()=>{
  const actor=run(),control=run();
  for(let n=0;n<60;n++){
    const contacts=n<30?[hair(),arm()]:[arm()];
    const request=tick(n,contacts,n===30?{events:[{type:'cancel'}]}:{});
    const saved=structuredClone(request);
    const a=actor(request),b=control(tick(n));
    assert.deepEqual(request,saved);
    assert.deepEqual(a.pose.leftHand,b.pose.leftHand);
    assert.deepEqual(a.pose.leftElbow,b.pose.leftElbow);
    if(n>=26)assert.ok(a.pose.gaze.x>b.pose.gaze.x+.07);
    if(n===30)assert.ok(a.status.pet>.75);
    if(n===59)assert.ok(a.status.pet<.05);
  }
  const stop=actor(tick(60,[hair(),arm()],{events:[{type:'suspend'}]}));
  assert.equal(stop.status.pet,0);
  assert.deepEqual(stop.pose,run()(tick(60)).pose);
});

test('while falling, recovering, bracing or holding the head, contact cannot override the physical pose',()=>{
  for(const patch of [
    {state:'suspended'},{state:'brace'},{recovery:{time:.1}},
    {grip:{part:'head',target:[0,1.6,0]}},{anchors:[{part:'head',target:[0,1.6,0]}]},
    {pose:{...standingFrame().pose,ragdoll:1}},
    {pose:{...standingFrame().pose,rigid:{part:'leftHand',target:[0,1,0],airborne:true}}},
  ]){
    const frame={...standingFrame(),...patch};
    const show=run()(tick(0,[hair()],{frame}));
    assert.equal(show.error,undefined);
    assert.equal(show.status.pet,0);
    assert.deepEqual(show,run()(tick(0,[],{frame})));
  }
});

test('body contacts use paired handles and leave the physical pose and heading intact',()=>{
  for(const [part,zone] of [['hips','waist'],['hips','back'],['rightKnee','thigh'],['leftKnee','shin']]){
    const touch=hair('right',{part,zone,normal:[1,0,0]});
    const show=run()(tick(0,[touch])),base=run()(tick(0,[]));
    assert.equal(show.error,undefined);
    for(const key of ['yaw','headYaw','hips','leftKnee','rightKnee','leftAnkle','rightAnkle']){
      assert.deepEqual(show.pose[key],base.pose[key]);
    }
    const wrong=hair('left',{part:part==='hips'?'leftKnee':'hips',zone});
    assert.equal(run()(tick(1,[wrong])).error,'invalid_request');
  }
});

test('unknown inputs and malformed or duplicate contacts fail without advancing the performance clock',()=>{
  const a=run(),b=run();
  const wrong=[{},[null],Array(1),[hair(),hair()],[hair(),arm(),hair()],
    ...[{hand:'both'},{source:'ray'},{point:[0,0]},{depth:-.01},{depth:2},{velocity:[NaN,0,0]},
      {since:Infinity},{zone:'forearm'},{part:'chest'},{normal:[0,0,0]},{normal:[0,2,0]}]
      .map(t=>[hair('left',t)])];
  for(const side of [0,2,'1',NaN,null])wrong.push([cheek(side)]);
  for(const [part,zone] of [['head','chest'],['chest','cheek'],['head','lips'],['hips','collar'],
    ['chest','belly'],['leftElbow','palm'],['rightHand','chin'],['leftHand','forehead']]){
    wrong.push([front(part,zone)]);
  }
  for(const contacts of wrong)assert.equal(a(tick(5,contacts)).error,'invalid_request');
  for(let i=0;i<18;i++){
    const request=tick(i,[hair(),arm()]);
    const result=a(request);
    request.interaction.touches[0].normal[0]=4;
    assert.deepEqual(result,b(JSON.parse(JSON.stringify(tick(i,[hair(),arm()])))));
  }
  assert.deepEqual(a({v:1,op:'reset'}),{v:1,ok:true});
  assert.deepEqual(a(tick(0)),run()(tick(0,[])));
});

test('cheeks follow the face side, not hand order, and do not steal camera yaw or duplicate expression',()=>{
  const actors=Array.from({length:6},run);
  for(let n=0;n<120;n++){
    const frame=standingFrame(n*.016);
    frame.pose.headYaw=Math.sin(n*.073)*.64;
    const l=cheek(1,'right'),r=cheek(-1);
    const [left,right,both,swap,same,base]=[[l],[r],[l,r],[r,l],[l,cheek(1)],[]]
      .map((contacts,i)=>actors[i](tick(n,n<28?contacts:[],{frame})));
    assert.deepEqual(both,swap);
    assert.deepEqual(same,left);
    for(const show of [left,right,both]){
      for(const k of ['headYaw','yaw','hips','chest','head','neck','leftHand','rightHand']){
        assert.deepEqual(show.pose[k],base.pose[k],k);
      }
      assert.equal(show.status.pet,0);
      assert.equal(show.pose.gaze.blink,left.pose.gaze.blink);
    }
    assert.equal(both.pose.roll,base.pose.roll);
    assert.equal(both.pose.gaze.x,base.pose.gaze.x);
    if(n===6)assert.ok(left.pose.gaze.blink>.65);
    if(n===22){
      assert.ok(left.pose.roll>.10&&left.pose.gaze.x>.18);
      assert.ok(right.pose.roll<-.10&&right.pose.gaze.x<-.18);
      assert.ok(left.weights.EYE_Joy>.24&&left.status.blush>.24&&left.status.active);
    }
    if(n===28)assert.ok(left.pose.roll>.09&&left.pose.roll<.13);
    if(n>105)assert.deepEqual(left.pose,base.pose);
  }
  const frame=standingFrame();
  frame.pose.headYaw=Math.PI/2;
  const side=front('head','cheek',{point:[.08,1.62,-.04]});
  assert.deepEqual(run()(tick(0,[side],{frame})),run()(tick(0,[{...side,side:1}],{frame})));
});

test('forehead, chin and cheek transition smoothly without accumulating pitch, yaw or roll',()=>{
  const play=run(),control=run();
  const sites=[front('head','forehead'),cheek(-1),front('head','chin')];
  let pitch=0,roll=0;
  for(let n=0;n<150;n++){
    const site=sites[Math.floor(n/26)];
    const show=play(tick(n,site?[{...site,since:(n-n%26)*16}]:[])),base=control(tick(n));
    const d=show.pose.headPitch-base.pose.headPitch,r=show.pose.roll-base.pose.roll;
    assert.equal(show.pose.headYaw,base.pose.headYaw);
    assert.ok(Math.abs(d-pitch)<.04&&Math.abs(r-roll)<.035,n);
    if(n===21)assert.ok(show.status.pet>.6&&show.status.pet<.8&&d>.05);
    if(n===46)assert.ok(r<-.1);
    if(n===77)assert.ok(d<-.11&&show.pose.gaze.y<-.15&&show.status.active);
    if(n===78)assert.ok(d>pitch&&d<-.08);
    if(n===149)assert.deepEqual(show.pose,base.pose);
    pitch=d;roll=r;
  }
});

test('torso dabs and strokes glance down once without offset, drag, or a lingering blink',()=>{
  const actors=Array.from({length:5},run);
  const touch=front('chest','chest');
  const contacts=[[touch],[{...touch,velocity:[0,0,-.23]}],[front('chest','collar')],[front('hips','belly')],[]];
  for(let n=0;n<150;n++){
    const [stroke,dab,collar,belly,base]=contacts.map((list,i)=>actors[i](tick(n,n<90?list:[])));
    for(const show of [stroke,dab,collar,belly]){
      assert.equal(show.cue,null);
      assert.equal(show.status.pet,0);
      assert.equal(show.status.blush,0);
      assert.equal(Object.hasOwn(show.status,'chestOffset'),false);
      for(const k of ['headYaw','yaw','roll','chest','hips','neck','head','leftHand','rightHand']){
        assert.deepEqual(show.pose[k],base.pose[k],k);
      }
    }
    if(n===6)assert.ok(dab.pose.gaze.blink>.65&&dab.pose.gaze.y>.24);
    if(n===20){
      assert.ok(stroke.weights.BRW_Surprised>.36&&stroke.status.active);
      assert.ok(stroke.pose.headPitch>dab.pose.headPitch+.022);
      assert.ok(stroke.pose.gaze.y>collar.pose.gaze.y+.1);
      assert.ok(belly.pose.gaze.y>stroke.pose.gaze.y+.1);
    }
    if(n===88)assert.ok(stroke.pose.gaze.y<.28&&stroke.pose.gaze.blink<.01);
    if(n===149)assert.deepEqual(stroke,base);
  }
});

test('a held palm yields to the grip and the other hand can still touch the face',()=>{
  const actors=Array.from({length:5},run);
  const palm=front('rightHand','palm'),other=front('leftHand','palm');
  for(let n=0;n<26;n++){
    const frame={...standingFrame(n*.016),state:'hold',grip:{part:'rightHand',target:[-.3,1,0]}};
    const face=cheek(1,'right');
    const [base,held,free,single,both]=[[],[palm],[other],[face],[palm,face]]
      .map((list,i)=>actors[i](tick(n,list,{frame})));
    assert.deepEqual(held,base);
    assert.deepEqual(both,single);
    assert.deepEqual(both.pose.rightHand,base.pose.rightHand);
    assert.deepEqual(free.fingers,base.fingers);
    if(n===20)assert.ok(free.pose.gaze.x>.1&&both.pose.roll>.1);
  }
});

test('a direct facial or torso contact stops when support takes over or focus is lost',()=>{
  for(const stop of [{events:[{type:'suspend'}]},{action:'reset'},{frame:{...standingFrame(.32),state:'brace'}}]){
    const actor=run();
    const list=[cheek(-1),front('chest','chest',{hand:'right'})];
    for(let n=0;n<20;n++)actor(tick(n,list));
    assert.deepEqual(actor(tick(20,list,stop)),run()(tick(20,[],stop)));
  }
});

test('face gestures respect the remaining head range while tracking and recover at XR frame rates',()=>{
  for(const hz of [20,72,90,120]){
    const actor=run(),control=run();
    const contacts=[front('head','chin',{depth:.035}),cheek(1,'right')];
    let previous;
    for(let n=0;n<=2*hz;n++){
      const t=n/hz,frame=standingFrame(t);
      const outside=t>=.5&&t<.75;
      const remaining=Math.max(0,Math.min(1,(1.38-t)/.38));
      frame.pose.headYaw=.7*Math.sin(4*t);
      frame.pose.headPitch=outside ? -.63 : -.49*remaining;
      frame.pose.roll=outside ? .41 : .322*remaining;
      frame.pose.gaze.x=.98*remaining;
      frame.pose.gaze.y=-.24*remaining;
      const over={frame,dt:1/hz,now:t*1000};
      const a=actor(tick(n,t<1?contacts:[],over)),b=control(tick(n,[],over));
      assert.equal(a.pose.headYaw,b.pose.headYaw);
      assert.ok(a.pose.headPitch>=Math.min(b.pose.headPitch,-.51));
      assert.ok(a.pose.roll<=Math.max(b.pose.roll,.35));
      const residual=[a.pose.headPitch-b.pose.headPitch,a.pose.roll-b.pose.roll,
        a.pose.gaze.x-b.pose.gaze.x,a.pose.gaze.y-b.pose.gaze.y];
      if(t>=1)for(const [i,value] of residual.entries()){
        assert.ok(Math.abs(value)<=Math.abs(previous[i])+1e-12);
      }
      previous=residual;
      if(t===2)assert.deepEqual(a.pose,b.pose);
    }
  }
});
