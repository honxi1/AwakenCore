// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createScene} from '@awaken-core/pose-solver/scene';
import {createEmbodiedPerformance} from '@awaken-core/pose-solver/interaction';
import {createRecorder,createTransitionStream,replay} from '@awaken-core/pose-solver/research';
import {initial,supportInputs,rates} from '../../examples/research/support-cases.mjs';
const intent={goal:'closer',target:'partner',expression:'composed'};
const partner=[0,1.73,1];

test('a slope is a bounded step input and cannot advance a clock on validation failure',()=>{
  const step={v:1,op:'step',dt:1/60,commands:[['grab','leftHand']]};
  const solve=createScene(),ref=createScene();
  assert.equal(solve({...initial,balanceTarget:[0,0]}).error,'invalid_request');
  solve(initial);ref(initial);
  for(const balanceTarget of [[],null,{},[.04,.04],[0,.051],[,.01],[0,0,.01],['0',0],[0,Infinity],[0,NaN]]){
    assert.equal(solve({...step,balanceTarget}).error,'invalid_request');
  }
  assert.deepEqual(solve({...step,balanceTarget:[.03,.04]}),ref(step));
});

function* trial({segment='UpperArm',hz=72,condition='hold',style='composed',tune,goal='closer',
    target=partner,active=true,alter,duration=2.5,observeOnly=false,lowerSeconds}={}){
  const solve=createScene(),init=solve(initial);
  const actor=createEmbodiedPerformance(init,{tune});
  let ticket;
  for(const step of supportInputs(init.frame.pose,{hz,condition,duration,options:{segment},alter,lowerSeconds,
      returnAt:condition==='gap'?2.5/hz:Infinity})){
    const {phase,t,input,tracking}=step;
    if(phase==='hold'&&t>=.25&&!ticket&&active){
      ticket=actor.begin();
      assert.ok(actor.accept(ticket,{intent:{...intent,expression:style,goal},text:'准备好了。'}));
      assert.ok(actor.playback(ticket,{count:1}));
    }
    const host={partner:target,tracking};
    const request=observeOnly?input:actor.prepare(input,host);
    const reply=solve(request);
    assert.equal(reply.error,undefined);
    const reaction=actor.step(request,reply,host);
    if(reaction.stop)assert.ok(actor.playback(ticket,{count:2,interrupted:true}));
    assert.ok(!Object.hasOwn(input,'balanceTarget'));
    yield {request,reply,reaction,actor,step,ticket};
  }
}

test('request, measured response and completion stay separate in the recording and stream',()=>{
  const opts={scenario:'balance',engine:'v1',init:initial,seed:42};
  const rec=createRecorder(opts),direct=createScene();
  const stream=createTransitionStream({...opts,episode:'single',initial:direct(initial)});
  const ref=[];
  let active=0,exposed=0,last;
  for(const {request,reply,reaction} of trial({segment:'hips',duration:1.3})){
    rec.step(request);
    ref.push(JSON.parse(JSON.stringify(direct({...request,capture:true}))));
    const row=stream.step(request,reply);
    if(request.balanceTarget){
      active++;
      assert.deepEqual(row.input.balanceTarget,request.balanceTarget);
      if(row.after.palmSupport.balance){
        exposed++;
        assert.deepEqual(row.after.palmSupport.balance,reply.frame.support.balance);
      }
    }
    last=reaction;
  }
  assert.ok(active>30&&exposed>30);
  assert.equal(last.feedback.attempt.result,'reached');
  const take=rec.snapshot();
  assert.equal(replay(take,{reference:ref}).ok,true);
  for(const t of take.ticks)delete t.input.balanceTarget;
  assert.equal(replay(take,{reference:ref}).ok,false);
});

test('the same small request can be feasible, only partially realized or unavailable',()=>{
  for(const goal of ['closer','space']){
    const a=[...trial({goal})],b=[...trial({goal,segment:'hips'})];
    assert.equal(a.at(-1).reaction.feedback.attempt.result,'progress');
    assert.equal(b.at(-1).reaction.feedback.attempt.result,'reached');
    for(const sequence of [a,b]){
      const move=sequence.find(f=>f.request.balanceTarget);
      assert.equal(Math.sign(move.request.balanceTarget[1]),goal==='closer'?1:-1);
      assert.ok(sequence.every(x=>x.reply.frame.support?.balance===undefined||x.request.balanceTarget));
      assert.ok(!sequence.at(-1).request.balanceTarget);
    }
  }
  for(const target of [null,[0,1,.1],[0,1,-1],[0,1,40],[Infinity,2,3]]){
    const a=[...trial({target,duration:.25})];
    assert.ok(a.every(x=>x.request.balanceTarget===undefined));
    assert.equal(a.at(-1).reaction.feedback.attempt.result,'unavailable');
  }
});

test('a later turn, cancellation or new disturbance cannot rewrite a completed partial approach',()=>{
  for(const after of ['begin','cancel','withdraw','suspend']){
    const alter=(q,{phase,t})=>{
      if(phase!=='test'||t<1.6)return;
      if(after==='withdraw'){
        delete q.palms.left;
        delete q.surfaces.left;
      }
      if(after==='suspend'&&t<1.62)q.commands.push(['suspend']);
    };
    let finished=false,changed=false,distressed=false;
    for(const {actor,ticket,step,reaction} of trial({alter,duration:2.65})){
      if(reaction.control?.reason==='elapsed'){
        finished=true;
        assert.equal(reaction.feedback.attempt.result,'progress');
        assert.ok(actor.playback(ticket,{count:5,done:true}));
      }
      if(step.phase!=='test'||step.t<1.6)continue;
      assert.ok(finished);
      if(!changed&&after==='begin')assert.ok(actor.begin());
      if(!changed&&after==='cancel')assert.ok(actor.cancel(ticket));
      if(reaction.edge==='disturbed')distressed=true;
      changed=true;
      const state=actor.feedback();
      assert.equal(state.attempt.result,'progress',after);
      assert.equal(state.speech.status,'completed');
      assert.ok(!reaction.control?.applied);
    }
    assert.ok(changed);
    if(after==='withdraw')assert.ok(distressed);
  }
  const early=[...trial({condition:'withdraw',duration:1.6})];
  assert.equal(early.at(-1).reaction.feedback.attempt.result,'interrupted');
});

test('across rates a low foot support stays on the passive path through short tracking gaps',()=>{
  for(const hz of rates){
    const a=trial({hz,segment:'Foot',condition:'gap'});
    const plain=trial({hz,segment:'Foot',condition:'gap',active:false});
    for(const {request,reply,reaction} of a){
      assert.equal(request.balanceTarget,undefined);
      const other=plain.next().value;
      assert.deepEqual(reply,other.reply);
      assert.notEqual(reaction.edge,'disturbed');
    }
  }
});

test('landing releases the pressure moment before the last airborne substep reaches the floor',()=>{
  for(const hz of rates){
    let applied=0,landed=0;
    for(const {reaction,reply,step} of trial({hz,segment:'chest',condition:'lower',lowerSeconds:.82,duration:1})){
      if(reaction.control?.applied)applied++;
      if(step.phase!=='test'||!reaction.feedback.now.nearFloor)continue;
      landed++;
      assert.equal(reply.frame.support?.balance,undefined,'landed at '+hz+' Hz and '+step.t);
      assert.ok(!reaction.control?.applied);
    }
    assert.ok(applied>20&&landed>10);
  }
});

test('a grip or pin always owns the physical sample, even under a marginal tuning proposal',()=>{
  for(const action of ['grab','pin']){
    const constrained=action==='grab'?['grab','rightHand']:['pin','rightHand',[.3,1.3,.12]];
    const alter=(q,{phase,t})=>{
      if(phase==='test'&&t<.02)q.commands.push(constrained);
      if(phase==='test'&&t>.23&&t<.249)q.commands.push([action==='grab'?'release':'unpinAll',...(action==='grab'?[false]:[])]);
    };
    const tune=()=>({amount:900,attack:-42,hold:99,release:1});
    const a=[...trial({alter,tune,duration:.45})];
    assert.ok(a.some(x=>x.request.balanceTarget));
    for(const {step,request,reply} of a){
      if(request.balanceTarget)assert.ok(Math.hypot(...request.balanceTarget)<=.0461);
      if(step.phase==='test'){
        assert.equal(request.balanceTarget,undefined);
        assert.equal(reply.frame.support?.balance,undefined);
      }
    }
  }
});

test('a style can ease a free arm after recovery without altering the solve, grip or camera',()=>{
  const options={condition:'withdraw',duration:2};
  const a=trial(options),b=trial({...options,style:'open'});
  let difference=0,protectedJoin=0,past=false,shift=0,down=0;
  const dist=(a,b)=>Math.hypot(...a.map((v,j)=>v-b[j]));
  for(const x of a){
    const y=b.next().value;
    assert.deepEqual(x.reply,y.reply);
    assert.deepEqual(x.request,y.request);
    const {reaction:r,reply}=x,pose=reply.frame.pose;
    const acted={pose,weights:{},status:{}};
    const copy=structuredClone(acted);
    const shown=x.actor.present(acted);
    assert.deepEqual(acted,copy);
    assert.equal(shown.pose.headYaw,pose.headYaw);
    assert.equal(shown.pose.headPitch,pose.headPitch);
    for(const k of ['hips','head','leftShoulder','rightHand','rightElbow'])
      assert.deepEqual(shown.pose[k],pose[k]);
    if(!past){
      assert.deepEqual(shown.pose.leftHand,pose.leftHand);
      assert.deepEqual(shown.pose.leftElbow,pose.leftElbow);
    }
    if(r.feedback.event?.pending)down=Math.max(down,r.face.gazeY);
    const second=y.actor.present(acted);
    shift=Math.max(shift,dist(second.pose.leftHand,shown.pose.leftHand));
    for(const p of [shown.pose,second.pose]){
      assert.ok(Math.abs(dist(p.leftElbow,p.leftHand)-dist(pose.leftElbow,pose.leftHand))<1e-9);
      assert.ok(Math.abs(dist(p.leftShoulder,p.leftElbow)-dist(pose.leftShoulder,pose.leftElbow))<1e-9);
    }
    if(r.edge==='disturbed'){
      protectedJoin++;
      assert.ok(y.reaction.stop&&r.stop);
    }
    if(r.edge==='recovered')past=true;
    if(past)difference=Math.max(difference,y.reaction.face.brow-r.face.brow);
  }
  assert.equal(protectedJoin,1);
  assert.ok(difference>.1);
  assert.ok(down>.15);
  assert.ok(shift>.015&&shift<.06);
});
