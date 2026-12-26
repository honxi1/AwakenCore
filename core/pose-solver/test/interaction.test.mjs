import test from 'node:test';
import assert from 'node:assert/strict';
import {Interaction, parts, strokeProfiles, presentationInput, boundedEvents} from '../src/interaction/index.mjs';
import {standingFrame} from '../../examples/performance/frame.mjs';
import {createPerformance} from '../src/performance/index.mjs';
import {validRequest} from '../src/scene/request.mjs';
import {createScene} from '../src/scene/index.mjs';

function fixture() {
  const frame = {pose: {head: [0, 1.62, 0], hips: [0, .92, 0], chest: [0, 1.34, 0]}};
  for (const [side, sign] of [['left', 1], ['right', -1]]) {
    for (const [key, x, y] of [['Hand', .29, .92], ['Shoulder', .19, 1.35],
      ['Elbow', .26, 1.13], ['Knee', .11, .53], ['Ankle', .12, .08]]) {
      frame.pose[side + key] = [sign * x, y, 0];
    }
  }
  const view = {
    right: [1, 0, 0], up: [0, 1, 0], scale: 160,
    point: part => frame.pose[part],
    project(part) {
      const [x, y] = this.point(part);
      return [x * this.scale, -y * this.scale];
    }
  };
  const input = new Interaction();
  const event = (type, now, [x, y] = []) => input.handle({type, now, x, y}, frame, view);
  const tick = now => input.update(now, frame, view);
  return {input, frame, view, event, tick};
}

test('a touch-only sweep filters a passing elbow and never drives the prior site through a gap',()=>{
  const {input,frame,view}=fixture();
  view.scale=500;
  let hit={part:'chest',zone:'chest'};
  view.pick=()=>hit;
  const move=(now,x,type='move')=>input.handle({type,x,y:-670,now,touchOnly:true},frame,view);
  move(0,-35,'down');
  move(20,-30);
  assert.equal(input.press.caressTime,20);
  hit={part:'leftElbow',zone:'elbow'};
  move(40,-30);move(120,-30);
  assert.equal(input.press.zone,'chest');
  move(140,-24);
  assert.equal(input.press.x,-30);
  hit={part:'chest',zone:'chest'};
  move(160,-20);
  move(180,60);
  assert.equal(input.press.caressTime,180);
  hit=null;
  move(200,95);move(260,120);
  assert.ok(input.press.outside && input.press.caressTime==null);
  hit={part:'leftHand',zone:'palm'};
  move(280,150);move(335,156);
  assert.equal(input.press.zone,'palm');
  assert.equal(input.press.x0,156);
  move(365,160,'up');
  assert.deepEqual(input.drain(),[['touch','chest']]);
  assert.equal(input.tap,null);
});

test('a sweep can brush the cheek without acquiring a skin patch or restarting the head stroke',()=>{
  const {input,frame,view}=fixture();
  let zone='hair';
  view.pick=()=>({part:'head',zone});
  const [x,y]=view.project('head');
  const sample=(now,u,v,type='move')=>input.handle({type,x:x+u,y:y+v,now,touchOnly:true},frame,view);
  sample(0,-14,-12,'down');sample(30,-5,-12);
  const start=input.press.stroke;
  zone='forehead';sample(60,6,-4);
  assert.ok(input.press.stroke.side>start.side && input.press.stroke.depth>start.depth);
  assert.equal(input.press.since,0);
  zone='cheek';sample(80,8,5);sample(140,10,8);
  assert.equal(input.press.zone,'cheek');
  assert.equal(input.press.caressTime,140);
  sample(160,9,8,'up');
  assert.deepEqual(input.drainContacts(),[]);
  assert.equal(input.tap,null);
});

test('a sweep uses the picked cheek side even when its projection crosses the head centre',()=>{
  for(const side of [1,-1]){
    const {input,frame,view}=fixture();
    view.scale=500;
    const [x,y]=view.project('head');
    let hit={part:'head',zone:'hair'};
    view.pick=()=>hit;
    const move=(now,dx,type='move')=>input.handle({type,x:x+dx*side,y,now,touchOnly:true},frame,view);
    move(0,0,'down');
    hit={part:'head',zone:'cheek',side};
    move(30,-15);move(90,-20);
    assert.equal(input.press.side,side);
    hit.side=-side;
    move(110,15);
    assert.equal(input.press.side,side);
    move(165,20);
    assert.equal(input.press.side,-side);
    move(200,25,'up');
    assert.deepEqual(input.drainContacts(),[]);
    assert.deepEqual(input.drain(),[['touch','head']]);
  }
});

test('13 contacts with exactly 11 independent lift points', () => {
  const {input, frame, view, event, tick} = fixture();
  assert.equal(parts.length, 13);
  assert.deepEqual(new Set(parts), new Set(Object.keys(frame.pose)));
  for (const part of Object.keys(frame.pose)) {
    event('down', 0, view.project(part));
    assert.equal(input.indicator(300).part, part);
    tick(599);
    if (part === 'head' || part === 'chest') {
      tick(700);
      assert.equal(input.indicator(700).progress, 0);
      event('up', 740);
      assert.deepEqual(input.drain(), [['touch', part]]);
    } else {
      assert.equal(input.indicator(300).progress, .5);
      const hand=part.endsWith('Hand');
      assert.deepEqual(input.drain(), [[hand?'grab':'touch',part]]);
      tick(600);
      tick(940);
      assert.equal(input.indicator(940).locked, true);
      assert.deepEqual(input.drain(), [...(hand?[]:[['grab',part]]),['lift', part, [0, 0, 0]]]);
      event('up', 950);
      assert.deepEqual(input.drain(), [['release', false]]);
    }
    assert.equal(input.active, false);
    assert.equal(input.indicator(952), null);
  }
});

test('a quick click reports its own contact and sends a single tap per press', () => {
  const {input, view, event} = fixture();
  for (const part of parts) {
    const p = view.project(part);
    event('down', 10, p);
    event('up', 90, p);
    assert.deepEqual(input.tap, {part, since: 90});
    assert.deepEqual(input.drain(), part.endsWith('Hand') ?
      [['grab', part], ['release', true]] : [['touch',part]]);
  }
});

test('the visible limb wins over a closer torso joint, and cannot change mid-drag', () => {
  for (const scale of [80, 280, 640]) {
    const {input, view, event} = fixture();
    view.scale = scale;
    const p = view.project('chest');
    let picked = 'rightElbow';
    view.pick = () => picked;
    event('move', 0, p);
    assert.equal(input.hover, 'rightElbow');
    picked = 'leftHand';
    event('down', 10, p);
    picked = 'hips';
    event('move', 40, [p[0] + .5 * scale, p[1]]);
    assert.equal(input.indicator(50).part, 'leftHand');
    event('up', 60);
    assert.equal(input.tap, null);
    assert.deepEqual(input.drain(), [['notice', 'rightElbow'], ['grab', 'leftHand'],
      ['move', [.79, .92, 0]], ['release', false]]);
  }
});

test('clicking the middle of a shin works outside the old circles, blank space stays inert', () => {
  const {input, view, event} = fixture();
  view.scale = 640;
  const p = [.115 * view.scale, -.305 * view.scale];
  event('down', 0, p);
  assert.equal(input.active, false);
  view.pick = () => 'leftAnkle';
  event('down', 25, p);
  event('cancel', 45);
  assert.deepEqual(input.drain(), [['touch','leftAnkle']]);
  assert.equal(input.tap, null);
});

test('hover stays on a wrist through small oscillations, clears on leave', () => {
  const {input, view, event, tick} = fixture();
  const [x, y] = view.project('leftHand');
  event('move', 0, [x, y]);
  assert.deepEqual(input.drain(), [['notice', 'leftHand']]);
  for (let i = 0; i < 6; i++) {
    event('move', 15 * i, [x, y - 17 + (i % 2)]);
    tick(15 * i);
  }
  assert.deepEqual(input.drain(), []);
  event('move', 150, view.project('leftElbow'));
  assert.deepEqual(input.drain(), [['notice', 'leftElbow']]);
  event('leave', 160);
  tick(170);
  assert.deepEqual(input.drain(), [['notice', null]]);
  assert.equal(input.indicator(180), null);
});

test('a stationary visitor can lose and regain attention without a second invite from idle sway', () => {
  const {input,view,event,tick} = fixture();
  const [x,y]=view.project('leftHand');
  event('move',0,[x,y]);
  event('move',2000,[x+1,y]);
  tick(2700);
  assert.equal(input.hover,null);
  event('leave',3500);
  event('move',17000,[x,y]);
  assert.equal(input.hover,null);
  event('move',18000,[x+7,y]);
  assert.equal(input.hover,'leftHand');
});

test('immediate drag never becomes rigid, even after a long pause', () => {
  const {input, view, event, tick} = fixture();
  const [x, y] = view.project('leftHand');
  event('down', 0, [x, y]);
  for (let i = 1; i <= 200; i++) event('move', i, [x + i * .4, y - i * .2]);
  tick(1200);
  assert.deepEqual(input.drain(), [['grab', 'leftHand'], ['move', [.79, 1.17, 0]]]);
  assert.equal(input.indicator(1200).locked, false);
  event('leave', 1300);
  assert.equal(input.active, true);
  event('cancel', 1310);
  event('up', 1311);
  assert.deepEqual(input.drain(), [['release', false]]);
});

test('lock calibrates visible joint once, mouse projects in stable desktop coordinates', () => {
  const {input, frame, view, event} = fixture();
  const p = frame.pose.leftHand;
  view.right = [0, 0, -1];
  const [x, y] = view.project('leftHand').map(Math.round);
  event('down', 0, [x, y]);
  frame.grip = {part: 'leftHand'};
  event('move', 350, [x + 2, y]);
  view.point = () => [p[0], p[1], .05];
  event('move', 625, [x + 42, y - 160]);
  assert.deepEqual(input.drain(), [['grab', 'leftHand'], ['lift', 'leftHand', [0, 0, .05]],
    ['move', [.29, .92 + 1, -.25]]]);
  frame.pose.leftHand = [1, .15, .12];
  view.point = () => [2, 1, 1];
  event('move', 710, [x + 82, y - 320]);
  assert.deepEqual(input.drain(), [['move', [.29, .92 + 2, -.5]]]);
});

test('time between down and up preserves a single tap or a directed head drag', () => {
  const {input, view, event, tick} = fixture();
  const wrist = view.project('rightHand');
  event('down', 0, wrist);
  event('up', 120, wrist);
  assert.deepEqual(input.drain(), [['grab', 'rightHand'], ['release', true]]);
  const [x, y] = view.project('head');
  event('down', 200, [x, y]);
  event('move', 250, [x + 16, y]);
  tick(1200);
  event('up', 1210);
  assert.deepEqual(input.drain(), [['touch', 'head'], ['grab', 'head'],
    ['move', [.1, 1.62, 0]], ['release', false]]);
});

test('gentle strokes remember contact without pinning or tapping, at every zoom', () => {
  for (const scale of [80,280,640]) {
    const {input,view,event,tick} = fixture();
    view.scale = scale;
    const [x,y] = view.project('head');
    event('down',0,[x-.075*scale,y]);
    for(let i=1;i<=24;i++){
      event('move',i*40,[x+(.0125*Math.min(i,24-i)-.075)*scale,y]);
    }
    tick(1000);
    assert.equal(input.press.grabbed,false);
    assert.ok(input.press.stroke.side<0);
    event('up',1010);
    assert.deepEqual(input.drain(),[['touch','head']]);
    assert.equal(input.tap,null);
    assert.equal(input.active,false);
  }
});

test('slow strokes on visible hair above the head ellipse stay strokes until leaving the mesh',()=>{
  const {input,view,event}=fixture();
  view.scale=621;
  view.pick=({x})=>x<30?{part:'head',zone:'hair'}:null;
  const [,y]=view.project('head');
  event('down',0,[-44,y-106]);
  event('move',20,[-37,y-106]);
  event('move',998,[-29,y-106]);
  assert.ok(input.press.stroke && !input.press.grabbed);
  event('move',1030,[35,y-106]);
  assert.ok(input.press.grabbed && !input.press.stroke);
});

test('a long horizontal tug leaves the crown even if the picker still reports hair',()=>{
  const {input,view,event}=fixture();
  view.pick=()=>({part:'head',zone:'hair'});
  const [x,y]=view.project('head');
  event('down',0,[x,y]);
  event('move',180,[x+.08*view.scale,y]);
  assert.ok(input.press.stroke);
  event('move',260,[x+.25*view.scale,y]);
  assert.ok(input.press.grabbed && !input.press.stroke);
});

test('native stroke grace absorbs a delayed first sample without disabling a deliberate pull',()=>{
  for(const [grace,dx,grab] of [[0,20,true],[80,20,false],[80,65,true]]){
    const {input,view,event}=fixture();
    view.scale=500;
    view.strokeGraceMs=grace;
    const [x,y]=view.project('head');
    event('down',0,[x,y]);
    event('move',10,[x+dx,y]);
    assert.equal(input.press.grabbed,grab);
    assert.equal(!!input.press.stroke,!grab);
  }
});

test('native shoulder strokes tolerate a late sample but still pull beyond the edge',()=>{
  const {input,view,event}=fixture();
  view.scale=500;
  view.strokeGraceMs=80;
  view.pick=()=>({part:'leftShoulder',zone:'shoulder'});
  const [x,y]=view.project('leftShoulder');
  event('down',0,[x,y]);
  event('move',10,[x+20,y]);
  assert.equal(input.press.caressTime,10);
  assert.ok(!input.press.grabbed);
  event('move',40,[x+60,y]);
  assert.ok(input.press.grabbed && input.press.pulling);
});

test('a missing head projection is held for 80 ms, then yields to a pull',()=>{
  const {input,view,event}=fixture();
  view.scale=500;
  view.strokeGraceMs=80;
  const [x,y]=view.project('head');
  event('down',0,[x,y]);
  event('move',40,[x+20,y]);
  view.project=()=>null;
  event('move',50,[x+22,y]);
  event('move',130,[x+24,y]);
  assert.ok(input.press.stroke && !input.press.grabbed);
  event('move',131,[x+26,y]);
  assert.ok(input.press.grabbed && !input.press.stroke);
  assert.deepEqual(input.drain(),[['touch','head'],['grab','head'],['move',[2/500,1.62,0]]]);
});

test('small hairline overshoot stays a stroke until a fast outward tug',()=>{
  const {input,view,event}=fixture();
  view.scale=500;
  view.strokeGraceMs=80;
  const [x,y]=view.project('head');
  event('down',0,[x,y]);
  event('move',160,[x+78,y]);
  event('move',180,[x+84,y]);
  assert.ok(input.press.stroke && !input.press.grabbed);
  event('move',190,[x+96,y]);
  assert.ok(input.press.grabbed && !input.press.stroke);
});

test('leaving the hair starts a pull from the last stroke sample, without snapping', () => {
  const {input,view,event} = fixture();
  const [x,y] = view.project('head');
  event('down',0,[x-12,y]);
  event('move',160,[x+10,y]);
  event('move',260,[x+24,y]);
  assert.ok(input.press.stroke);
  event('move',285,[x+30,y]);
  assert.equal(input.press.stroke,null);
  assert.deepEqual(input.drain(),[['touch','head'],['grab','head'],['move',[6/160,1.62,0]]]);
  event('cancel',291);
  assert.deepEqual(input.drain(),[['release',false]]);
});

for(const op of ['unpin','unpinAll'])test(op+' keeps a simultaneous pull releasable after the last pin',()=>{
  const scene=createScene(), {input,view}=fixture();
  let frame=scene({v:1,op:'init',trial:true}).frame;
  view.pick=()=>({part:'rightHand',zone:'palm'});
  const step=(...commands)=>{
    frame=scene({v:1,op:'step',dt:1/60,commands:[...input.drain(),...commands]}).frame;
    input.update(frame.time*1000,frame,view);
  };
  const send=(type,x)=>input.handle({type,x,y:0,now:frame.time*1000},frame,view);
  step(['pin','leftHand',[.24,1.98,.05]]);
  for(let i=0;i<60;i++)step();
  send('down',0);step();
  send('move',16);step();
  assert.equal(frame.grip.part,'rightHand');
  step(op==='unpin'?['unpin','leftHand']:['unpinAll']);
  assert.ok(!frame.anchors?.length && input.active && frame.grip?.rigid);
  assert.ok(['locked','suspended'].includes(frame.state));
  send('up',16);step();
  assert.ok(!input.active && !frame.grip);
  for(let i=0;i<600 && frame.state!=='idle';i++)step();
  assert.equal(frame.state,'idle');
});

test('a solver-initiated fall clears capture and never re-grips on movement', () => {
  const {input, frame, view, event, tick} = fixture();
  const p = view.project('hips');
  event('down', 0, p);
  input.drain();
  frame.grip = {part: 'hips'};
  tick(100);
  frame.grip = null;
  tick(200);
  assert.equal(input.active, false);
  frame.recovery = {back: true};
  event('move', 210, p);
  event('down', 220, p);
  event('up', 240);
  assert.deepEqual(input.drain(), []);
});

test('an anchored rise retains the pin until the real mouse-up',()=>{
  const {input,frame,view,event,tick}=fixture();
  const p=view.project('rightAnkle');
  event('down',0,p);
  frame.grip={part:'rightAnkle'};
  tick(610);
  input.drain();
  frame.state='rise';
  frame.grip.rigid=true;
  tick(720);
  assert.ok(input.active);
  event('up',790,p);
  assert.deepEqual(input.drain(),[['release',false]]);
});

test('forearm contact follows the original triangle and never impersonates a palm tap',()=>{
  const {input,view,event}=fixture();
  const p=view.project('rightHand');
  const anchor=()=>[.1,.2,.3];
  view.pick=()=>({part:'rightHand',zone:'forearm',anchor});
  event('down',0,p);
  assert.equal(input.indicator(50).anchor,anchor);
  event('up',110,p);
  assert.equal(input.tap.zone,'forearm');
  assert.equal(input.tapAnchor,anchor);
  assert.deepEqual(input.drain(),[['touch','rightHand']]);
});

test('a surface tap never becomes a nod, wave, or physical grab, but a drag still pulls the right joint',()=>{
  for(const [part,zone] of [['chest','chest'],['hips','hipBack'],['hips','waist'],['leftHand','fingers'],['leftHand','forearm'],['head','chin']]){
    const {input,view,event}=fixture();
    view.pick=()=>({part,zone});
    const p=view.project(part);
    event('down',0,p);
    event('up',100,p);
    assert.deepEqual(input.drain(),[['touch',part]]);
    event('down',300,p);
    event('move',570,[p[0]+32,p[1]]);
    event('up',580);
    const commands=input.drain();
    assert.deepEqual(commands.map(c=>c[0]),['touch','grab','move','release']);
    assert.equal(commands[1][1],part);
    assert.equal(commands[3][1],false);
  }
});

test('an offered hand is accepted immediately when the user catches the fingertips',()=>{
  const {input,view,frame,event}=fixture();
  frame.state='offer';
  view.pick=()=>({part:'leftHand',zone:'fingers'});
  event('down',0,view.project('leftHand'));
  event('up',135);
  assert.deepEqual(input.drain(),[['grab','leftHand'],['release',false]]);
});

const surfaceJoints={
  lips:'head',chin:'head',neck:'chest',collar:'chest',chest:'chest',belly:'hips',
  waist:'hips',back:'chest',hipBack:'hips',shoulder:'leftShoulder',upperArm:'rightShoulder',
  elbow:'rightElbow',forearm:'leftElbow',palm:'rightHand',fingers:'leftHand',
  thigh:'leftKnee',knee:'rightKnee',shin:'leftAnkle',boot:'rightAnkle'
};

function atSurface(zone,scale){
  const f=fixture(),part=surfaceJoints[zone];
  f.view.scale=scale;
  f.view.pick=()=>({part,zone});
  const [x,y]=f.view.project(part);
  f.event('down',0,[x,y]);
  const move=(time,u,v=0)=>f.event('move',time,[x+scale*u,y+scale*v]);
  return {...f,part,move};
}

for(const scale of [80,280,640]){
  test('all 19 surfaces at '+scale+' px/m distinguish speed and both axes, preserving the first joint',()=>{
    assert.deepEqual(Object.keys(strokeProfiles).sort(),Object.keys(surfaceJoints).sort());
    for(const [zone,[rx,ry,speed]] of Object.entries(strokeProfiles)){
      for(const vertical of [false,true]){
        const {input,part,move,tick,event,view,frame}=atSurface(zone,scale);
        const axis=vertical?1:0,limit=vertical?ry:rx;
        const stroke=(t,x)=>vertical?move(t,0,x):move(t,x);
        const expected=zone==='palm'?'grab':'touch';
        assert.deepEqual(input.drain(),[[expected,part]],zone);
        stroke(190,limit*.84);
        assert.equal(input.press.caressTime,190,zone);
        view.scale=scale*2;
        view.pick=()=>({part:'head',zone:'hair'});
        stroke(360,-limit*.85);
        stroke(500,limit*.95);
        tick(800);
        assert.equal(input.press.caressTime,500,zone);
        assert.deepEqual(input.drain(),[],zone);
        stroke(835,limit*1.05);
        assert.equal(input.press.caressTime,null,zone);
        const commands=input.drain();
        assert.deepEqual(commands.map(c=>c[0]),zone==='palm'?['move']:['grab','move'],zone);
        if(zone!=='palm')assert.equal(commands[0][1],part);
        const delta=commands.at(-1)[1][axis]-frame.pose[part][axis];
        assert.ok(Math.abs(delta-limit*.10*(vertical?-1:1))<1e-8,zone);
        stroke(921,limit*.2);
        assert.equal(input.drain()[0][0],'move',zone);
        event('up',950);
        assert.equal(input.tap,null);
        assert.deepEqual(input.drain(),[['release',false]],zone);
      }
      const fast=atSurface(zone,scale);
      const d=rx*.82;
      fast.move(d/speed*900,d);
      assert.equal(fast.input.drain().at(-1)[0],'move',zone);
      const slow=atSurface(zone,scale);
      slow.move(d/speed*1100,d);
      assert.ok(slow.input.press.caressTime>0,zone);
      slow.event('up',240);
      assert.equal(slow.input.tap,null,zone);
      assert.ok(!slow.input.drain().some(([op])=>op==='move'||op==='lift'),zone);
    }
  });
}

test('the same slow motion brushes a shoulder but pulls a fingertip',()=>{
  for(const zone of ['shoulder','fingers']){
    const f=atSurface(zone,280);
    f.move(210,.07);
    assert.equal(f.input.press.caressTime!=null,zone==='shoulder');
    f.event('cancel',230);
    assert.equal(f.input.press,null);
    assert.equal(f.input.tap,null);
  }
});

test('a stationary lift cannot become a caress when the pointer moves later',()=>{
  const {tick,move,input}=atSurface('knee',280);
  tick(610);
  move(740,.04);
  assert.ok(input.press.locked);
  assert.deepEqual(input.drain().map(c=>c[0]),['touch','grab','lift','move']);
});

test('short repeated strokes inside the hold radius cancel a lift but hand jitter does not',()=>{
  for(const hz of [30,60,120])for(const amplitude of [2,4,6]){
    const {input,move,tick}=atSurface('shoulder',500);
    for(let i=1;i<=1.6*hz;i++){
      const now=1000*i/hz;
      move(now,amplitude*Math.sin(i*4*Math.PI/hz)/500);
      tick(now);
    }
    const ops=input.drain().map(c=>c[0]);
    if(amplitude===2){
      assert.deepEqual(ops,['touch','grab','lift','pin']);
      assert.equal(input.press.caressTime,undefined);
    }else{
      assert.deepEqual(ops,['touch'],hz+' Hz, '+amplitude+' px');
      assert.ok(input.press.caressTime>1500);
      assert.equal(input.indicator(1600).progress,0);
    }
  }
});

test('a confirmed reversal on the hold deadline wins over the lock timer',()=>{
  const {input,move}=atSurface('shoulder',500);
  move(420,.008);
  move(600,-.008);
  assert.deepEqual(input.drain(),[['touch','leftShoulder']]);
  assert.equal(input.press.caressTime,600);
});

test('a new movement sample on the pin deadline restarts stillness before pinning',()=>{
  for(const type of ['move','up']){
    const {input,frame,view,event,tick}=fixture();
    const [x,y]=view.project('leftHand');
    event('down',0,[x,y]);
    frame.grip={part:'leftHand',target:frame.pose.leftHand};
    tick(600);tick(1333);
    event(type,1350,[x+12,y]);
    const ops=input.drain().map(c=>c[0]);
    assert.deepEqual(ops,type==='up'?['grab','lift','move','release']:['grab','lift','move']);
    if(type==='move'){
      tick(2099);assert.equal(input.pinReady,false);
      tick(2100);assert.equal(input.pinReady,true);
    }
  }
});

test('touch-only stillness never advertises a physical lock',()=>{
  const {input,frame,view,tick}=fixture();
  const [x,y]=view.project('leftShoulder');
  input.handle({type:'down',now:0,x,y,touchOnly:true},frame,view);
  tick(1500);
  assert.equal(input.indicator(1500).progress,0);
  assert.deepEqual(input.drain(),[['touch','leftShoulder']]);
});

test('shift release uses the final move, even between two rendered frames',()=>{
  const {input,frame,view,event}=fixture();
  const [x,y]=view.project('leftHand');
  event('down',0,[x,y]);
  event('move',70,[x+16,y]);
  input.handle({type:'up',now:100,x:x+32,y,shiftKey:true},frame,view);
  assert.deepEqual(input.drain(),[
    ['grab','leftHand'],['move',[.49,.92,0]],['pin','leftHand',[.49,.92,0]]]);
  assert.equal(input.active,false);
  assert.equal(input.tap,null);
});

test('Shift-pin captures a rendered wrist offset before the drag',()=>{
  const {input,frame,view,event}=fixture();
  const part='leftHand',offset=[-.08,.096,.011];
  view.point=k=>frame.pose[k].map((x,i)=>x+(k===part?offset[i]:0));
  const [x,y]=view.project(part);
  event('down',0,[x,y]);
  // The last rendered pose is allowed to lag the pointer.
  view.point=k=>frame.pose[k];
  input.handle({type:'up',now:100,x:x+32,y,shiftKey:true},frame,view);
  const commands=input.drain();
  assert.deepEqual(commands.map(c=>c[0]),['grab','move','lift','pin']);
  assert.ok(commands[2][2].every((v,i)=>Math.abs(v-offset[i])<1e-9));
  assert.deepEqual(commands.at(-1),['pin',part,[.49,.92,0]]);
});

test('the second wrist starts at the rendered hand in the calibrated frame',()=>{
  const {input,frame,view,event}=fixture();
  frame.anchors=[{part:'leftHand',target:frame.pose.leftHand}];
  const offset=[-.08,.096,.011],visible=[-.19,1.025,.12];
  frame.pose.rigid={part:'leftHand',offset};
  view.point=k=>k==='rightHand'?visible:frame.pose[k];
  const [x,y]=view.project('rightHand');
  event('down',0,[x,y]);
  const origin=visible.map((v,i)=>v-offset[i]);
  assert.deepEqual(input.drain(),[['grab','rightHand'],['lift','rightHand',offset],['move',origin]]);
  frame.grip={part:'rightHand',target:origin,rigid:true};
  event('move',100,[x-32,y]);
  assert.deepEqual(input.drain(),[['move',[origin[0]-.2,origin[1],origin[2]]]]);
});

test('a surface marker stays in world space while the rig changes sockets',()=>{
  const {input,frame,view,event,tick}=fixture();
  const part='leftHand',joint=frame.pose[part],surface=[.24,1.03,.07];
  view.pick=()=>({part,anchor:()=>surface});
  view.point=k=>k===part?[.21,1.01,.01]:frame.pose[k];
  const cursor=view.project(part);
  event('down',0,cursor);
  frame.grip={part,target:joint};
  tick(600);
  frame.pose.rigid={part,offset:[-.08,.09,.01]};
  event('up',1350,cursor);
  assert.equal(input.drain().at(-1)[0],'pin');
  // The host can run a UI tick before consuming that pin command.
  tick(1351);
  const anchor={part,target:[...joint]};
  frame.grip=null;
  frame.anchors=[anchor];
  tick(1360);
  assert.deepEqual(input.anchorDisplayPos(anchor,frame),surface);
  frame.anchors.push({part:'rightKnee',target:frame.pose.rightKnee});
  frame.pose.rigid={part};
  tick(1370);
  assert.deepEqual(input.anchorDisplayPos(anchor,frame),surface);
  anchor.target[0]+=.12;
  assert.equal(input.anchorDisplayPos(anchor,frame)[0],surface[0]+.12);
  frame.anchors=[];
  tick(1400);
  assert.deepEqual(input.anchorDisplayPos(anchor,frame),anchor.target);
});

test('a paused lift fixes the last target and a second pin can be moved and removed independently',()=>{
  const {input,frame,view,event,tick}=fixture();
  const left='leftHand',right='rightHand';
  const [x,y]=view.project(left);
  event('down',0,[x,y]);
  frame.grip={part:left,target:frame.pose[left]};
  tick(600);
  event('move',720,[x,y-80]);
  event('up',1470,[x,y-80]);
  const commands=input.drain();
  assert.deepEqual(commands.map(c=>c[0]),['grab','lift','move','pin']);
  assert.deepEqual(commands.at(-1),['pin',left,[.29,.92+.5,0]]);
  frame.anchors=[{part:left,target:commands.at(-1)[2]}];
  frame.grip=null;
  const wrist=view.project(right);
  event('down',1500,wrist);tick(2100);tick(2850);event('up',2860,wrist);
  assert.deepEqual(input.drain(),[['grab',right],['pin',right,frame.pose[right]]]);
  frame.anchors.push({part:right,target:frame.pose[right]});
  event('down',2900,wrist);
  assert.ok(input.depth(.2,[0,0,1],frame,view));
  const moved=[wrist[0],wrist[1]-16];
  event('move',3000,moved);
  event('up',3010,moved);
  assert.deepEqual(input.drain(),[['pin',right,[-.29,.92+.1,-.2]]]);
  for(const t of [3110,3380]) {
    event('down',t,wrist);
    event('up',t+20,wrist);
  }
  assert.deepEqual(input.drain(),[['unpin',right]]);
});

test('only consecutive clicks on the same live pin can remove it',()=>{
  for(const mode of ['double','head','blank','stroke','cleared','clock']){
    const {frame,view,event,input,tick}=fixture();
    const part='leftHand',p=view.project(part);
    const anchors=[{part,target:frame.pose[part]}];
    frame.anchors=anchors;
    const click=(at,t)=>{event('down',t,at);event('up',t+10,at);};
    click(p,100);
    if(mode==='head')click(view.project('head'),150);
    if(mode==='blank')click([999,999],150);
    if(mode==='stroke'){
      input.handle({type:'down',touchOnly:true,x:p[0],y:p[1],now:150},frame,view);
      event('up',170,p);
    }
    if(mode==='cleared'){frame.anchors=[];tick(180);frame.anchors=anchors;tick(210);}
    click(p,mode==='clock'?30:240);
    const removed=input.drain().filter(c=>c[0]==='unpin');
    assert.deepEqual(removed,mode==='double'?[['unpin',part]]:[],mode);
  }
});

test('a wheel initiating a fingertip pull uses the newly adopted wrist as its origin',()=>{
  for(const paired of [false,true]){
    const {input,frame,view,event}=fixture();
    const part='rightHand',offset=[-.08,.096,.011],visible=[-.19,1.025,.12];
    view.pick=()=>({part,zone:'fingers'});
    if(paired){
      frame.anchors=[{part:'leftHand',target:frame.pose.leftHand}];
      frame.pose.rigid={part:'leftHand',offset};
      view.point=k=>k===part?visible:frame.pose[k];
    }else{
      frame.state='idle';
      view.handoff=()=>({shoulder:[-.17,1.33,0],elbow:[-.19,1.22,.22],hand:[-.25,1.34,.45]});
    }
    const [x,y]=view.project(part);
    event('down',0,[x,y]);event('move',110,[x+5,y]);
    assert.equal(input.depth(1e5,[0,0,1],frame,view),false);
    assert.equal(input.press.grabbed,false);
    assert.deepEqual(input.drain(),[['touch',part]]);
    assert.equal(input.depth(.1,[0,0,1],frame,view),true);
    const wheel=input.drain().at(-1);
    assert.equal(wheel[0],'move');
    if(paired)assert.deepEqual(wheel[1],visible.map((v,i)=>v-offset[i]-(i===2?.1:0)));
    event('move',145,[x+6,y]);
    const after=input.drain().at(-1);
    assert.deepEqual(after,['move',wheel[1].map((v,i)=>v+(i===0?1/view.scale:0))]);
  }
});

test('depth after a caress consumes no prior finger travel and blur releases once',()=>{
  const {input,frame,view,move,event}=atSurface('shoulder',280);
  move(120,.04);
  assert.equal(input.depth(NaN,[0,0,1],frame,view),false);
  assert.ok(input.depth(.3,[0,0,1],frame,view));
  move(140,.09);
  const commands=input.drain();
  assert.deepEqual(commands.map(c=>c[0]),['touch','grab','move']);
  const [x,,z]=commands[2][1];
  assert.ok(Math.abs(x-.24)<1e-8);
  assert.equal(z,-.3);
  event('suspend',160);event('cancel',165);event('up',175);
  assert.deepEqual(input.drain(),[['release',false]]);
});

test('bad handoff and missed projection cannot turn a wrist press into an invalid scene packet',()=>{
  const {input,frame,view,event}=fixture();
  frame.state='idle';
  view.handoff=()=>({shoulder:[0,0,0],elbow:[0,0,0],hand:[1,1,1]});
  view.pick=()=>({part:'leftHand',zone:'palm'});
  view.project=()=>null;
  event('down',0,[0,0]);
  event('move',12,[124,23]);
  const commands=input.drain();
  assert.deepEqual(commands[0],['grab','leftHand']);
  assert.ok(validRequest({v:1,op:'step',dt:.02,commands},true));
});

test('touch-only preview and press reach the cheek underneath a projected pin',()=>{
  for(const touchOnly of [false,true]){
    const {input,frame,view,tick}=fixture();
    const target=[.03,1.62,-.3];
    frame.anchors=[{part:'leftHand',target}];
    frame.pose.rigid={target};
    view.projectPoint=([x,y])=>[x*view.scale,-y*view.scale];
    view.pick=()=>({part:'head',zone:'cheek',side:1});
    const [x,y]=view.projectPoint(target);
    const send=(type,now)=>input.handle({type,now,x,y,touchOnly},frame,view);
    send('move',0);
    tick(180);
    const hover=input.hover;
    input.drain();
    send('down',200);
    const expected=touchOnly?'head':'leftHand';
    assert.equal(input.press.part,expected);
    assert.equal(hover,expected);
    assert.equal(input.press.pinned,!touchOnly);
    if(touchOnly)assert.equal(input.press.previewed,true);
    tick(1100);
    send('up',1200);
    assert.deepEqual(input.drainContacts().map(c=>c.type),touchOnly?['down','up']:[]);
    assert.deepEqual(input.drain(),touchOnly?[['touch','head']]:[]);
  }
});

test('a cheek on a pinned head has no skin site to release or cancel',()=>{
  const {input,frame,view,event}=fixture();
  frame.anchors=[{part:'head',target:frame.pose.head}];
  frame.pose.rigid={target:frame.pose.head};
  view.pick=()=>({part:'head',zone:'cheek'});
  event('down',0,[10,0]);
  event('move',40,[32,0]);
  event('cancel',60);
  assert.deepEqual(input.drainContacts(),[]);
  assert.equal(input.drain()[0][0],'pin');
});

test('a cheek pull preserves peak and release across 128+ moves, without mesh data crossing the API',()=>{
  const {input,view,event}=fixture(),patch={};
  patch.mesh=patch;
  view.pick=()=>({part:'head',zone:'cheek',side:-1,patch,anchor:()=>[-.05,1.61,0]});
  event('down',0,[0,0]);
  event('move',1,[16,0]);
  for(let n=2;n<200;n++)event('move',n,[0,0]);
  event('up',210,[0,0]);
  assert.equal(input.tap,null);
  const contact={events:input.drainContacts()};
  assert.equal(contact.events[0].patch,patch);
  const request=presentationInput({dt:.05,now:210,interaction:input,scene:{},frame:standingFrame(),
    commands:input.drain(),view},contact);
  const {events}=request.contact;
  assert.equal(events.length,128);
  assert.equal(events[0].type,'down');
  assert.equal(events[1].delta[0],.1);
  assert.equal(events.at(-1).type,'up');
  assert.equal(Object.hasOwn(request.interaction,'touchStyle'),false);
  assert.doesNotMatch(JSON.stringify(request),/anchor|patch|mesh/);
  assert.equal(createPerformance()(request).error,undefined);
  const same={type:'move',x:0,y:0};
  assert.equal(boundedEvents(new Array(250).fill(same)).length,128);
});

test('hover on a constrained head forwards a pair of coordinates, never the eye callback',()=>{
  const {input,view,event}=fixture();
  const frame=standingFrame();
  frame.grip={part:'leftHand',target:frame.pose.leftHand};
  event('move',0,view.project('head'));
  for(const eyes of [[14,23],()=>[14,23],()=>null]) {
    view.eyeCenter=eyes;
    const request=presentationInput({dt:.05,now:10,scene:{},interaction:input,view,frame});
    if(request.view.eyeCenter)assert.deepEqual(request.view.eyeCenter,[14,23]);
    const result=createPerformance()(JSON.parse(JSON.stringify(request)));
    assert.equal(result.error,undefined);
    assert.ok(Number.isFinite(result.pose.gaze.x));
  }
});

test('short taps end at 320 ms even if no frame tick occurred during a hold',()=>{
  for(const [part,zone] of [['chest','chest'],['head','lips'],['head','chin']]){
    for(const ms of [80,319,320,321,1000]){
      const {input,view,event}=fixture();
      const point=view.project(part);
      view.pick=()=>({part,zone});
      event('down',0,point);
      event('up',ms,point);
      assert.equal(input.tap?.zone,ms<320?zone:undefined,zone+' '+ms);
      assert.deepEqual(input.drain(),[['touch',part]]);
      assert.equal(input.press,null);
    }
  }
});

test('host input preserves the slow guard window on waist and rear only',()=>{
  for(const [zone,part,cue] of [['waist','hips','touch-waist'],['hipBack','hips','touch-rear'],
      ['chest','chest','touch-cover'],['lips','head',null]]){
    const {view}=fixture(),play=createPerformance(),cues=[];
    const press={part,zone,since:0};
    for(const now of [0,100,119,120,200,300,319,320,400,480]){
      const request=presentationInput({dt:1/30,now,frame:standingFrame(now/1000),scene:{},view,interaction:{press}});
      if(zone==='chest'||zone==='lips')assert.equal(request.interaction.touchStyle,undefined);
      const out=play(JSON.parse(JSON.stringify(request)));
      assert.equal(out.error,undefined);
      if(out.cue)cues.push([now,out.cue]);
    }
    assert.deepEqual(cues,cue?[[zone==='chest'?120:320,cue]]:[]);
  }
});
