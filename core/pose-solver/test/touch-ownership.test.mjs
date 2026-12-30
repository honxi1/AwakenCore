import test from 'node:test';
import assert from 'node:assert/strict';
import {standingFrame} from '../../examples/performance/frame.mjs';
import {boundedEvents,createInteractionSession} from '../src/interaction/public.mjs';

function session(){
  const commands=[];
  const body={...standingFrame(),queue:(...c)=>commands.push(c)};
  const view={scale:500,bearing:0,right:[1,0,0],up:[0,1,0],
    project:key=>key==='head'?[0,0]:null};
  const ui=createInteractionSession(body,view);
  let now=0;
  function send(type,x=0,zone='cheek'){
    view.pick=()=>zone?{part:'head',zone,side:Math.sign(x)||1}:null;
    ui.handle({type,x:x*500,y:0,now:now+=.1});
  }
  function draw(){
    body.time+=1/60;
    ui.tick(now=body.time*1000);
    return ui.present({frame:standingFrame(body.time)},{commands:commands.splice(0),dt:1/60});
  }
  return {send,draw};
}

test('a new accepted press supersedes an unpresented cheek pull but a miss does not',()=>{
  for(const zone of ['hair',null]){
    const {send,draw}=session();
    send('down',.05);
    send('move',.095);
    send('up',.095);
    send('down',zone?0:2,zone);
    const {details,acted}=draw();
    if(zone){
      assert.equal(details.interaction.press.zone,zone);
      assert.equal(acted.portrait.fx,null);
      assert.equal(details.events.length,4);
    }else assert.equal(acted.portrait.fx.phase,'flinch');
  }
});

test('the latest cheek owns the peak when two pulls share a dense input batch',()=>{
  const {send,draw}=session();
  send('down',-.05);
  send('move',-.135);
  send('up',-.05);
  send('down',.05);
  send('move',.095);
  for(let n=0;n<140;n++)send('move',.05);
  send('up',.05);
  const {details,acted}=draw();
  assert.equal(acted.portrait.fx.phase,'flinch');
  assert.equal(acted.portrait.fx.side,1);
  assert.equal(details.contact.events.length,128);
  assert.equal(details.contact.events.at(-1).type,'up');
});

test('a duplicate down cannot interrupt the captured cheek, but a cancellation can',()=>{
  const {send,draw}=session();
  send('down',.05);
  send('move',.095);
  assert.equal(draw().acted.portrait.fx.phase,'pull');
  send('down',0,'hair');
  const {details,acted}=draw();
  assert.equal(details.interaction.press.zone,'cheek');
  assert.equal(acted.portrait.fx.phase,'pull');
  send('cancel');
  assert.equal(draw().acted.portrait.fx,null);
});

test('a full event queue retains the latest cancel and suspend in time order',()=>{
  const batch=['cancel','suspend','suspend','cancel',...Array(140).fill('leave')]
    .map((type,now)=>({type,now}));
  const kept=boundedEvents(batch);
  assert.deepEqual(kept,[batch[2],batch[3],...batch.slice(-126)]);
  assert.equal(batch.length,144);
});

test('trailing leave events cannot hide focus loss while a cheek arm is raised',()=>{
  for(const loss of ['cancel','suspend']){
    const {send,draw}=session();
    send('down',.05);
    send('move',.095);
    send('up',.095);
    for(let n=0;n<30;n++)draw();
    assert.ok(draw().arm.reach>.2);
    send(loss);
    for(let n=0;n<128;n++)send('leave');
    const {details,arm,acted}=draw();
    assert.equal(details.events.length,128);
    assert.equal(details.events[0].type,loss);
    assert.equal(arm,null);
    assert.equal(acted.portrait.fx,null);
    if(loss==='suspend')assert.equal(acted.cue,'curtain');
  }
});
