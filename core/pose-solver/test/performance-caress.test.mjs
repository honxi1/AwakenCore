import test from 'node:test';
import assert from 'node:assert/strict';
import {createPerformance} from '@awaken-core/pose-solver/performance';
import {standingFrame} from '../../examples/performance/frame.mjs';
import {hoverHead,legacyStroke,stroke,zones} from './performance-inputs.mjs';

const length=(a,b)=>Math.hypot(...a.map((x,j)=>x-b[j]));
function sample(zone,part=zones[zone],dy=0){
  const play=createPerformance(),result=[];
  for(let n=0;n<=60;n++){
    const request=stroke(n,zone,part,dy),{frame}=request;
    const r=play(request);
    assert.equal(r.error,undefined,zone);
    assert.deepEqual(r.pose.leftAnkle,frame.pose.leftAnkle);
    assert.deepEqual(r.pose.rightAnkle,frame.pose.rightAnkle);
    if(zone==='palm')assert.deepEqual(r.pose[part],frame.pose[part]);
    for(const [a,b] of [['leftShoulder','leftElbow'],['leftElbow','leftHand']]){
      assert.ok(Math.abs(length(r.pose[a],r.pose[b])-length(frame.pose[a],frame.pose[b]))<1e-6);
    }
    result.push(r);
  }
  return result;
}

function noLocalEffect(result,cue=null) {
  assert.equal(result.error,undefined);
  assert.equal(Object.hasOwn(result.status,'chestOffset'),false);
  assert.equal(result.status.blush,0);
  assert.equal(result.status.mood.relax,0);
  assert.equal(result.status.mood.shy,0);
  assert.equal(result.cue,cue);
}

test('moving, pausing, switching sides and cancelling do not build a secondary motion',()=>{
  for(const zone of ['chest','lips'])for(const style of [undefined,'warm','cover']){
    const play=createPerformance(), baseline=createPerformance();
    for(let n=0;n<=70;n++){
      const req=style?legacyStroke(n,zone,style):stroke(n,zone);
      const p=req.interaction.press;
      p.side=n<40?-.72:.72;
      p.x=n<10?n:9;
      p.y=n<10?-n:-9;
      if(n>9 && n<40)p.caressTime=300;
      if(n>=40){p.x=9+Math.min(n-40,13)*1.55;p.y=n-49;}
      if(n===56)p.grabbed=true;
      if(n===57)p.locked=true;
      if(n===58)req.events=[{type:'suspend'}];
      if(n===60)req.events=[{type:'cancel'}];
      if(n>60)req.interaction={};
      const r=play(req);
      // Keep engagement identical. An entirely idle actor moves the arms independently.
      const neutral=baseline({...req,interaction:req.interaction.press?
        {press:{...p,caressTime:undefined}}:{}});
      noLocalEffect(r,neutral.cue);
      assert.ok(r.cue===null || r.cue==='curtain');
      for(const k of ['leftAnkle','rightAnkle','leftElbow','rightElbow','leftHand','rightHand',
          'leftShoulder','rightShoulder','headYaw','headPitch','roll']){
        assert.deepEqual(r.pose[k],neutral.pose[k],k);
      }
      assert.deepEqual(r.weights,neutral.weights);
    }
  }
});

test('projected contact axes remain valid geometry without driving a local offset',()=>{
  const play=createPerformance();
  for(const surface of [[1,0,2],[0,0,1],[NaN,0,-1],[0,1]]){
    const r=stroke(0,'chest');
    r.interaction.press.surface=surface;
    assert.equal(play(r).error,'invalid_request');
  }
  for(let n=0;n<50;n++){
    const r=legacyStroke(n,'chest','warm'),p=r.interaction.press;
    p.x=0;p.y=-Math.min(n,12);
    p.surface=n<15?[0,1,-1]:[1,0,1];
    noLocalEffect(play(r));
  }
});

test('all 19 hit zones preserve contacts and planted feet, with independent ordinary motions',()=>{
  const signatures=new Set();
  const ordinary=['chin','neck','collar','belly','waist','back','hipBack','shoulder','upperArm',
    'elbow','forearm','palm','fingers','thigh','knee','shin','boot'];
  assert.deepEqual(Object.keys(zones).sort(),[...ordinary,'lips','chest'].sort());
  for(const zone of Object.keys(zones)){
    const frames=sample(zone);
    if(!ordinary.includes(zone)){
      for(const r of frames)noLocalEffect(r);
      continue;
    }
    const signature=JSON.stringify([4,12,27].map(n=>{
      const {pose:p,weights:w}=frames[n];
      return [p.headPitch,p.headYaw,p.roll,p.gaze.y,p.gaze.blink,w.BRW_Surprised??0,w.MTH_Up??0]
        .map(x=>x.toFixed(2));
    }));
    assert.ok(!signatures.has(signature),zone);
    signatures.add(signature);
    assert.ok(frames[17].status.mood.relax>0,zone);
  }
  assert.equal(signatures.size,ordinary.length);
  const knee=sample('knee'),belly=sample('belly');
  assert.ok(knee[12].pose.gaze.y>.7 && knee[35].pose.gaze.y<.15);
  assert.ok(knee.every(r=>(r.weights.MTH_Up??0)<=.18*r.status.mood.relax && !r.weights.EYE_Joy));
  assert.ok(belly[6].weights.MTH_Joy>.45 && belly[14].weights.MTH_Joy>.32);
  assert.ok(belly.slice(30).every(r=>!r.weights.MTH_Joy));
  assert.ok(sample('cheek','head')[12].status.blush>.15);
});

test('hands respond on one side, shoulders turn toward contact and lower legs follow the stroke',()=>{
  const palm=sample('palm'),tips=sample('fingers','rightHand');
  assert.ok(palm[12].fingers.leftMiddle>1.25 && !palm[12].fingers.rightMiddle);
  assert.ok(tips[8].fingers.rightMiddle<.6);
  assert.ok(sample('shoulder')[12].pose.headYaw>.36);
  assert.ok(sample('shoulder','rightShoulder')[12].pose.headYaw<-.36);
  assert.ok(sample('shin','leftAnkle',15)[15].pose.gaze.y>sample('shin','leftAnkle',-15)[15].pose.gaze.y+.25);
});

test('head hover uses eye pixels before the head marker on idle, pinned and suspended frames',()=>{
  for(const state of ['idle','locked','suspended']){
    const measured=createPerformance(),fallback=createPerformance();
    let gaze,legacy;
    for(let n=0;n<16;n++){
      const request=hoverHead(n,state);
      const r=measured(JSON.parse(JSON.stringify(request)));
      if(state!=='idle')assert.deepEqual(r.pose.leftHand,request.frame.pose.leftHand);
      gaze=r.pose.gaze;
      delete request.view.eyeCenter;
      legacy=fallback(request).pose.gaze;
    }
    assert.ok(gaze.x>0 && gaze.y>0,state);
    assert.ok(legacy.x<0 && legacy.y<0,state);
  }
});

test('a fast head pass blends into and out of the constrained gaze and can repeat',()=>{
  for(const state of ['locked','suspended']){
    const play=createPerformance(),base=[.56,.42];
    let n=0,previous=base;
    function step(x){
      const request=hoverHead(n++,state);
      // Hold alertness constant so the second pass has the same baseline.
      request.frame.exertion={fatigue:0,groundReach:0};
      const {gaze}=request.frame.pose;
      [gaze.x,gaze.y]=base;
      if(x==null){
        // Once the pointer leaves, the host has no eye or head projection.
        request.interaction={};
        request.view={scale:200,points:{}};
      }else request.interaction.cursor={x,y:90};
      const result=play(request).pose.gaze;
      const next=[result.x,result.y];
      assert.ok(length(previous,next)<.24,`${state} frame ${n} jumped from ${previous} to ${next}`);
      previous=next;
      return next;
    }
    step();
    const sweep=[86,102,118,134].map(step);
    const end=sweep.at(-1);
    assert.ok(end[0]<base[0]-.08 && end[1]<base[1]-.08,state);
    const release=Array.from({length:45},()=>length(step(),base));
    assert.ok(release[0]>0 && release[0]<length(end,base),state);
    assert.ok(release[4]>0 && release[4]<release[0],state);
    assert.ok(release.at(-1)<.001,state);
    // A new approach must not pick up the last target of the previous pass.
    assert.ok(length(step(86),sweep[0])<.002,state);
  }
});

test('old v1 styles give the same single protective action or neutral face as plain input',()=>{
  for(const zone of ['chest','lips'])for(const fear of [true,false])for(const hold of [true,false]){
    const plain=createPerformance(),cover=createPerformance(),warm=createPerformance(),idle=createPerformance(),cues=[];
    let smile=0;
    for(let n=0;n<100;n++){
      const frame=standingFrame(n/30),hit={part:zones[zone],zone,since:0};
      const touch=hold && n<40?{press:hit}:{tap:{...hit,since:hold?40000/30:0}};
      const req={v:1,op:'step',dt:1/30,frame,interaction:{...touch,fear}};
      const r=plain(req);
      assert.equal(r.error,undefined);
      for(const [run,touchStyle] of [[cover,'cover'],[warm,'warm']]){
        const result=run({...req,interaction:{...req.interaction,touchStyle}});
        assert.deepEqual(result,r);
      }
      if(r.cue)cues.push([n,r.cue]);
      assert.equal(r.status.blush,0);
      assert.ok(!Object.hasOwn(r.status,'chestOffset'));
      smile=Math.max(smile,r.weights.MTH_Up??0);
      const neutral=idle({...req,interaction:touch.press?{press:{...hit,zone:'belly'},fear}:{fear}});
      if(zone==='lips')for(const k of ['leftHand','rightHand','leftElbow','rightElbow'])
        assert.deepEqual(r.pose[k],neutral.pose[k]);
      if(n===99)assert.ok(Math.abs(r.pose.headYaw-r.pose.yaw)<.001);
    }
    assert.deepEqual(cues,zone==='chest'?[[hold?4:0,'touch-cover']]:[]);
    assert.ok(smile<.5);
  }
});

test('a pinned hand cannot enable a lip reaction via the constrained face layer',()=>{
  const run=createPerformance();
  for(let n=0;n<28;n++){
    const req=hoverHead(n,'locked');
    req.interaction={tap:{part:'head',zone:'lips',since:0},touchStyle:'warm'};
    const r=run(req);
    noLocalEffect(r);
    assert.equal(r.weights.MTH_Up??0,0);
    assert.equal(r.weights.EYE_Squint??0,0);
    assert.deepEqual(r.pose.leftHand,req.frame.pose.leftHand);
  }
});

test('waist and rear keep their 120 and 320 ms decision windows through v1 replay',()=>{
  for(const zone of ['hipBack','waist'])for(const style of [undefined,'cover','warm']){
    const play=createPerformance(),cues=[];
    for(const now of [0,100,119,120,180,260,319,320,400,480]){
      const interaction={press:{part:'hips',zone,since:0},...(style?{touchStyle:style}:{})};
      const r=play({v:1,op:'step',now,dt:.03,frame:standingFrame(now/1000),interaction});
      if(r.cue)cues.push([now,r.cue]);
    }
    assert.deepEqual(cues,[[style==='warm'?320:120,zone==='hipBack'?'touch-rear':'touch-waist']]);
  }
});

test('strokes fade at rest and release immediately on drag, cancel, fear or recovery',()=>{
  for(const end of ['pause','release','drag','cancel','fear','recovery']){
    const play=createPerformance();
    for(let n=0;n<=65;n++){
      const request=stroke(n,'knee');
      if(n>=15){
        const {interaction:i}=request;
        if(end==='pause')i.press.caressTime=14000/30;
        if(end==='release')i.press=null;
        if(end==='cancel')request.events=[{type:'cancel'}];
        if(end==='fear')i.fear=true;
        if(end==='drag'){i.press.caressTime=null;i.press.grabbed=true;}
        if(end==='recovery')request.frame.recovery={};
      }
      const r=play(request);
      const brow=r.weights.BRW_Surprised??0;
      if(n===14)assert.ok(brow>.4 && r.pose.gaze.y>.62);
      if(n===15)assert.equal(brow>0,['pause','release'].includes(end));
      if(n===65)assert.ok(brow<.01);
    }
  }
});

test('invalid stroke metadata never advances the player',()=>{
  const play=createPerformance();
  for(const bad of [{fear:1},{touchStyle:'other'},{press:{part:'chest',since:0,caressTime:NaN}}]){
    const r=play({...stroke(20,'chest'),interaction:bad});
    assert.equal(r.error,'invalid_request');
  }
  assert.deepEqual(play(stroke(0,'chest')),createPerformance()(stroke(0,'chest')));
});

test('cancellation and focus loss discard stale holds but a new press can guard again',()=>{
  for(const type of ['cancel','suspend'])for(const touchStyle of [undefined,'warm','cover']){
    const play=createPerformance(),protectedAt=[];
    for(let n=0;n<68;n++){
      const press={part:'chest',zone:'chest',since:n<39?0:1300};
      const interaction={press,...(touchStyle?{touchStyle}:{})};
      const events=n===10?[{type}]:[];
      const r=play({v:1,op:'step',dt:1/30,frame:standingFrame(n/30),interaction,events});
      assert.equal(r.error,undefined);
      if(r.cue==='touch-cover')protectedAt.push(n);
      assert.ok(!Object.hasOwn(r.status,'chestOffset'));
      assert.equal(r.status.blush,0);
    }
    assert.deepEqual(protectedAt,[4,43]);
    assert.deepEqual(play({v:1,op:'reset'}),{v:1,ok:true});
    noLocalEffect(play(stroke(0,'chest')));
  }
});
