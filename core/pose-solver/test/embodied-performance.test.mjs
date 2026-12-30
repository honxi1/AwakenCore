// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '@awaken-core/pose-solver/scene';
import {createEmbodiedPerformance} from '@awaken-core/pose-solver/interaction';
import {initial,supportInputs,rates,conditions} from '../../examples/research/support-cases.mjs';

const text='这里风景还挺好的嘛。';
const intent={target:'partner',goal:'closer',expression:'composed'};
function setup(options){
  const solve=createScene(),init=solve(initial),role=createEmbodiedPerformance(init,options);
  const tick=(dt=1/60,host={},commands=[])=>{
    const q={v:1,op:'step',dt,commands};
    return role.step(q,solve(q),host);
  };
  return {solve,init,role,tick};
}

test('reading or editing a feedback copy during support never steps or releases the scene',()=>{
  const a=setup(),b=setup(),host={partner:[0,1.73,1]};
  let readings=0,applied=0,received=false,last;
  for(const {input,phase,t} of supportInputs(a.init.frame.pose,{condition:'withdraw',duration:1.7})){
    if(phase==='hold'&&t>=.25&&!received){
      for(const {role} of [a,b]){
        const ticket=role.begin();
        assert.ok(role.accept(ticket,{text,intent}));
        assert.ok(role.playback(ticket,{count:4}));
      }
      received=true;
    }
    const step=({role,solve})=>{
      const q=role.prepare(structuredClone(input),host),reply=solve(q);
      return {q,reply,out:role.step(q,reply,host)};
    };
    const x=step(a),y=step(b);
    assert.deepEqual(x,y);
    if(x.out.control?.applied)applied++;
    if(!received)continue;
    for(let i=0;i<4;i++){
      const display=a.role.feedback();
      assert.deepEqual(display,x.out.feedback);
      display.now.count=90;
      display.attempt.result='unavailable';
      display.speech.spoken='forged';
      if(display.event)display.event.kind='invented';
      readings++;
    }
    last=a.role.feedback();
    assert.deepEqual(last,y.out.feedback);
  }
  assert.ok(readings>500&&applied>8&&last.event.recovered);
  assert.equal(last.speech.spoken,'这里风景');
});

test('read-only time counts toward the waiting window before the first voluntary movement',()=>{
  for(const hz of rates)for(const delay of [.25,1]){
    const {solve,init,role}=setup(),host={partner:[0,1.7,1.25]};
    let ticket,issued,requested=0,applied=0;
    for(const {input,phase,t} of supportInputs(init.frame.pose,{hz,duration:1.45})){
      if(!ticket&&phase==='hold'&&t>=.25){
        ticket=role.begin();
        assert.ok(role.accept(ticket,{text,intent}));
        assert.ok(role.playback(ticket,{count:[...text].length,done:true}));
        issued=0;
      }
      const q=ticket&&issued>=delay?role.prepare(input,host):input;
      const r=solve(q);
      const beat=role.step(q,r,host);
      if(ticket)issued+=input.dt;
      if(q.balanceTarget)requested++;
      if(beat.control?.applied)applied++;
    }
    assert.equal(requested>0,delay<.72);
    assert.equal(applied>0,delay<.72);
    assert.equal(role.feedback().speech.status,'completed');
    if(delay>.72)assert.equal(role.feedback().attempt.result,'unavailable');
  }
});

test('suspending the controller cannot bank progress or restart a stale weight shift',()=>{
  for(const hz of rates)for(const pause of [.045,.45]){
    const {solve,init,role}=setup(),host={partner:[0,1.7,1.25]};
    let ticket,start=0,before=0,after=0;
    for(const {input,phase,t} of supportInputs(init.frame.pose,{hz,duration:1.9})){
      if(!ticket&&phase==='hold'&&t>=.25){
        ticket=role.begin();
        assert.ok(role.accept(ticket,{text,intent}));
      }
      const paused=ticket&&start>=.21&&start<.21+pause;
      const q=paused?input:role.prepare(input,host);
      const r=role.step(q,solve(q),host);
      if(paused)assert.equal(r.control,null);
      if(r.control?.applied){
        if(start<.21)before++;
        else after++;
      }
      if(ticket)start+=input.dt;
    }
    assert.ok(before>0);
    assert.equal(after>0,pause<.32,hz+' Hz paused for '+pause+' s');
  }
});

test('an accepted sentence is pending until the output device acknowledges a prefix',()=>{
  const {role}=setup(),t=role.begin();
  assert.ok(role.accept(t,{text:'看🌿风景'}));
  assert.deepEqual(role.feedback().speech,{status:'waiting',spoken:'',remaining:'看🌿风景'});
  assert.equal(role.accept(t,{text}),false);
  assert.ok(role.playback(t,{count:2}));
  const heard={status:'speaking',spoken:'看🌿',remaining:'风景'};
  assert.deepEqual(role.feedback().speech,heard);
  for(const msg of [{count:2},{count:-1},{count:1},{count:1.5},{count:3,done:true},
    {count:4,done:true,interrupted:true},{count:5},{started:true},{},null]){
    assert.equal(role.playback(t,msg),false);
    assert.deepEqual(role.feedback().speech,heard);
  }
  assert.ok(role.playback(t,{count:2,interrupted:true}));
  assert.equal(role.playback(t,{count:4,done:true}),false);
  assert.deepEqual(role.feedback().speech,{...heard,status:'interrupted'});
});

test('no alignment means no claim about any specific word',()=>{
  const {role,tick}=setup(),t=role.begin();
  assert.ok(role.accept(t,{text}));
  assert.ok(role.playback(t,{started:true}));
  for(let i=0;i<120;i++)tick();
  assert.deepEqual(role.feedback().speech,{status:'speaking',spoken:'',remaining:'',known:false});
  assert.ok(role.playback(t,{interrupted:true}));
  assert.deepEqual(role.feedback().speech,{status:'interrupted',spoken:'',remaining:'',known:false});
});

test('losing the remaining palm updates the same incident and retires a stale answer',()=>{
  for(const hz of rates)for(const variant of ['remain','tracked','unknown','interrupted','torso']){
    const {role,init,solve}=setup();
    let ticket,ended=false;
    const options={segment:variant==='torso'?'hips':'UpperArm'};
    for(const {input,tracking} of supportInputs(init.frame.pose,{hz,condition:'withdraw',options})){
      const removed=!!ticket&&variant!=='remain';
      if(removed){
        delete input.surfaces.right;
        delete input.palms.right;
        if(variant==='unknown')delete tracking.right;
        if(variant==='interrupted')tracking.right=false;
      }
      const r=role.step(input,solve(input),{tracking});
      if(ticket){
        assert.equal(r.edge,null);
        assert.equal(r.feedback.event.pending,true);
        assert.equal(r.feedback.now.count,removed?0:1);
        assert.equal(r.feedback.event.affected,variant==='torso'?null:removed?'both':'left');
        assert.equal(r.feedback.event.source,['unknown','interrupted'].includes(variant)?variant:'tracked');
        assert.equal(role.accept(ticket,{text,intent}),!removed,variant+' '+hz+' Hz');
        ended=true;
        break;
      }
      if(r.edge==='disturbed'){
        assert.equal(r.feedback.now.count,1);
        ticket=role.begin();
      }
    }
    assert.ok(ended);
    role.close();
  }
});

test('late, re-used, cross-actor and unfocused tickets cannot start or extend speech',()=>{
  const a=setup(),b=setup(),first=a.role.begin(),other=b.role.begin();
  assert.equal(a.role.accept(other,{text}),false);
  assert.ok(b.role.accept(other,{text}));
  const ticket=a.role.begin();
  assert.equal(a.role.accept(first,{text}),false);
  for(let i=0;i<52;i++)a.tick(.1);
  assert.equal(a.role.accept(ticket,{text}),false);
  const next=a.role.begin();
  assert.equal(a.role.cancel(first),false);
  assert.ok(a.role.cancel(next));
  assert.equal(a.role.accept(next,{text}),false);
  assert.ok(b.role.playback(other,{count:4}));
  assert.equal(b.tick(.016,{focused:false}).stop,other);
  assert.equal(b.role.begin(),null);
  assert.equal(b.role.playback(other,{count:10,done:true}),false);
  assert.equal(b.role.feedback().speech.spoken,'这里风景');
  b.tick();
  const resumed=b.role.begin();
  b.tick(.016,{},[['suspend']]);
  assert.equal(b.role.accept(resumed,{text}),false);
  b.role.close();
  assert.equal(b.role.begin(),null);
  assert.equal(b.role.feedback(),null);
  assert.equal(b.role.accept(other,{text}),false);
});

test('a trusted local vocabulary can only map bounded wishes, never a bone, force or target',()=>{
  const {role}=setup({resolveIntent:a=>a.goal==='near'?{goal:'closer',target:'self',force:500}:null});
  const t=role.begin();
  for(const raw of [{...intent,force:1},{...intent,target:'head'},{...intent,goal:'a'.repeat(129)},
    {...intent,goal:'bad\ntext'},{...intent,goal:'\ud800'},[]]){
    assert.equal(role.accept(t,{text,intent:raw}),false);
  }
  assert.equal(role.accept(t,{text,intent,action:'wave'}),false);
  assert.ok(role.accept(t,{text:'',intent:{target:'partner',goal:'near'}}));
  assert.deepEqual(role.feedback().attempt,{...intent,result:'waiting'});
  assert.equal(role.feedback().speech,null);
  const saved=role.feedback();
  saved.attempt.goal='stay';
  assert.equal(role.feedback().attempt.goal,'closer');
  assert.ok(role.accept(role.begin(),{text,intent:{target:'partner',goal:'带来一把椅子'}}));
  assert.deepEqual(role.feedback().attempt,{...intent,goal:'other',result:'unavailable'});
  assert.ok(!JSON.stringify(role.feedback()).includes('椅子'));
});

test('only a confirmed disturbance requests a stop, followed by one acknowledgement and one recovery',()=>{
  for(const hz of rates)for(const condition of [...conditions,'lost','gap']){
    const {solve,init,role}=setup();
    const fallen=condition==='lost'||condition==='withdraw';
    let t,edges=[],stops=0,late;
    for(const {input,tracking,phase} of supportInputs(init.frame.pose,{hz,condition,returnAt:condition==='gap'?2.5/hz:Infinity})){
      if(!t&&phase==='test'){
        t=role.begin();assert.ok(role.accept(t,{text,intent}));
        assert.ok(role.playback(t,{count:3}));
      }
      const a=role.step(input,solve(input),{tracking});
      if(a.edge)edges.push(a.edge);
      if(a.stop){
        stops++;
        assert.equal(a.stop,t);
        assert.equal(a.feedback.speech.status,'speaking');
        assert.equal(a.feedback.speech.spoken,'这里风');
        assert.equal(role.playback(t,{count:8}),false);
        assert.ok(role.playback(t,{count:4,interrupted:true}));
        late=role.begin();
        role.cancel(late);
      }
    }
    assert.equal(stops,+fallen);
    if(fallen){
      assert.deepEqual(edges,['disturbed','recovered']);
      assert.equal(role.feedback().attempt.result,'interrupted');
      assert.equal(role.feedback().event.source,condition==='lost'?'interrupted':'tracked');
      assert.deepEqual(role.feedback().speech,{status:'interrupted',spoken:'这里风景',remaining:'还挺好的嘛。',
        stopContext:{kind:'disturbed',affected:'left',source:condition==='lost'?'interrupted':'tracked',sameEvent:true}});
    }else{
      assert.ok(role.playback(t,{count:[...text].length,done:true}));
      assert.equal(role.feedback().speech.spoken,text);
      assert.equal(role.feedback().speech.remaining,'');
    }
  }
});

test('a change of support invalidates an outstanding reply without blocking the solve',()=>{
  const {solve,init,role}=setup();
  let t,hit=0;
  for(const {input,phase} of supportInputs(init.frame.pose,{condition:'withdraw'})){
    if(!t&&phase==='test')t=role.begin();
    const reply=solve(input);
    const {edge}=role.step(input,reply);
    if(edge==='disturbed'){
      hit++;
      assert.equal(role.accept(t,{intent,text}),false);
      assert.throws(()=>role.step(input,reply));
    }
  }
  assert.equal(hit,1);
  assert.equal(role.feedback().speech,null);
});

test('losing focus during a delayed stop acknowledgement does not stop the same ticket twice',()=>{
  const {solve,init,role}=setup();
  let ticket,requested=false,suspended=false;
  for(const {input,phase} of supportInputs(init.frame.pose,{condition:'withdraw'})){
    if(!ticket&&phase==='test'){
      ticket=role.begin();
      assert.ok(role.accept(ticket,{text}));
      assert.ok(role.playback(ticket,{count:3}));
    }
    const a=role.step(input,solve(input),{focused:!requested});
    if(requested){
      assert.equal(a.stop,null);
      assert.equal(role.playback(ticket,{count:7,interrupted:true}),false);
      assert.equal(a.feedback.speech.spoken,'这里风');
      suspended=true;break;
    }
    if(a.edge==='disturbed'){
      assert.equal(a.stop,ticket);requested=true;
    }
  }
  assert.ok(suspended);
  const b=setup(),queued=b.role.begin();
  assert.ok(b.role.accept(queued,{text}));
  assert.equal(b.tick(.016,{focused:false}).stop,queued);
  assert.equal(b.tick(.016,{focused:false}).stop,null);
  assert.equal(b.role.feedback().speech.status,'cancelled');
});

test('an undelivered reply expires on a support episode change or recovery, never on a stable hold',()=>{
  for(const condition of ['hold','land','withdraw','lower']){
    const {solve,init,role}=setup();
    let ticket;
    for(const {input,phase} of supportInputs(init.frame.pose,{condition})){
      if(condition!=='withdraw'&&!ticket&&phase==='test')ticket=role.begin();
      const a=role.step(input,solve(input));
      if(a.edge==='disturbed')ticket=role.begin();
    }
    assert.ok(ticket);
    assert.equal(role.accept(ticket,{text,intent}),condition==='hold',condition);
    assert.ok(role.accept(role.begin(),{text,intent}));
  }
});

test('anchor identity changes invalidate pending replies even on a zero-time packet',()=>{
  for(const dt of [0,1/72])for(const swap of [true,false]){
    const {role,tick,init}=setup(),p=init.frame.pose;
    tick(0,{},[['pin','leftShoulder',p.leftShoulder]]);
    assert.ok(role.feedback().now.pins);
    const turn=role.begin(),target=swap?'rightShoulder':'leftShoulder';
    tick(dt,{},[['unpin','leftShoulder'],['pin',target,p[target]]]);
    assert.ok(role.feedback().now.pins);
    assert.equal(role.accept(turn,{text}),!swap);
  }
});

test('a copied stale result cannot masquerade as a fresh 120 Hz tick',()=>{
  const {role,solve}=setup();
  const q={op:'step',v:1,dt:1/120,commands:[]};
  const r=solve(q);
  role.step(q,r);
  assert.throws(()=>role.step(q,structuredClone(r)),/clock/i);
  role.step(q,solve(q));
  for(const dt of [0,.001,.0001,1/240,1/240,.1,0]){
    const step={...q,dt};
    role.step(step,solve(step));
  }
});

test('link a delayed stop receipt to the incident that requested it, even on the same side',()=>{
  for(const side of ['left','right']){
    const {role,solve,init}=setup();
    let frame=init,ticket,stops=0;
    for(const pass of [1,2]){
      for(const {input,phase,tracking} of supportInputs(frame.frame.pose,{
        condition:'withdraw',side:pass===1?'left':side,duration:1.2})){
        if(!ticket&&phase==='hold'){
          ticket=role.begin();
          assert.ok(role.accept(ticket,{text}));
          assert.ok(role.playback(ticket,{started:true}));
        }
        frame=solve(input);
        const beat=role.step(input,frame,{tracking});
        assert.equal(beat.feedback.speech?.stopContext,undefined);
        if(beat.stop){
          assert.equal(beat.stop,ticket);
          assert.equal(pass,1);
          stops++;
        }
      }
      if(pass===1)for(let i=0;i<122;i++){
        const input={v:1,op:'step',dt:1/72};
        frame=solve(input);role.step(input,frame);
      }
    }
    assert.equal(stops,1);
    assert.ok(!role.playback({}, {interrupted:true}));
    assert.ok(!role.playback(ticket,{interrupted:true,count:-1}));
    assert.equal(role.feedback().speech.stopContext,undefined);
    assert.ok(role.playback(ticket,{interrupted:true}));
    const context={kind:'disturbed',affected:'left',source:'tracked',sameEvent:false};
    const f=role.feedback();
    assert.equal(f.event.affected,side);
    assert.deepEqual(f.speech,{status:'interrupted',known:false,spoken:'',remaining:'',stopContext:context});
    f.speech.stopContext.affected='forged';
    const next=role.begin();
    assert.deepEqual(role.feedback().speech.stopContext,context);
    assert.ok(role.accept(next,{text}));
    assert.equal(role.feedback().speech.stopContext,undefined);
    assert.equal(role.playback(ticket,{interrupted:true}),false);
  }
});

test('a stop request alone never attributes playback to a disturbance',()=>{
  for(const finish of ['cancel','done','waiting','blur']){
    const {role,solve,init,tick}=setup();
    let ticket,seen=false;
    for(const {input,tracking,phase} of supportInputs(init.frame.pose,{condition:'withdraw'})){
      if(!ticket&&phase==='hold'){
        ticket=role.begin();
        assert.ok(role.accept(ticket,{text}));
        if(finish!=='waiting')assert.ok(role.playback(ticket,{count:2}));
      }
      const beat=role.step(input,solve(input),{tracking});
      if(beat.stop){
        seen=true;
        assert.equal(beat.stop,ticket);
        if(finish==='done')assert.ok(role.playback(ticket,{done:true,count:[...text].length}));
        if(finish==='cancel')assert.ok(role.cancel(ticket));
        if(finish==='blur')tick(.012,{focused:false});
        assert.ok(!role.playback(ticket,{interrupted:true}));
        break;
      }
    }
    assert.ok(seen);
    assert.equal(role.feedback().speech.stopContext,undefined);
  }
});
