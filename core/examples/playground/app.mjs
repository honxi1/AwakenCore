// SPDX-License-Identifier: AGPL-3.0-only
import {setupXR} from './xr.mjs';
import {createStage} from './stage.mjs';
import {createScene} from './engine/scene/index.mjs';
import {createInteractionSession} from './engine/interaction/public.mjs';

const $=id=>document.getElementById(id);
const canvas=$('stage'),modes=[...document.querySelectorAll('[data-mode]')];
const gaits=[...document.querySelectorAll('#gaits button')];
const hints={free:'拉住手腕带她走 · 拖动空白处环绕观察',walk:'慢慢牵着她走，试试看不同步态',
  pull:'突然加速，观察她怎样补步',turn:'留意转身时脚步和肩膀的变化',fall:'再点一次，切换前扑、后摔与侧摔',
  guide:'留意她回头和伸手的动作'};
const states={idle:'自然站立',landing:'落地中',rise:'正在起身',settle:'调整脚步',locked:'已锁定',
  suspended:'提起中',stumble:'失去平衡',brace:'撑地中',lying:'躺地休息',wave:'挥手',nod:'点头',offer:'伸手邀请'};
for(const [id,dialog] of [['help',$('guide')],['info',$('about')]]){
  $(id).onclick=()=>dialog.showModal();
  dialog.querySelector('button').onclick=()=>dialog.close();
  dialog.onclick=e=>{if(e.target===dialog)dialog.close();};
}

function failure(error){
  console.error(error);
  const loader=$('loading'),retry=document.createElement('button');
  retry.textContent='重新载入';
  retry.onclick=()=>location.reload();
  loader.classList.add('failed');
  loader.replaceChildren('无法载入场景。请检查网络和浏览器的 WebGL 2 支持。',retry);
  loader.hidden=false;
  document.body.dataset.ready='error';
}

async function start(){
  const stage=await createStage(canvas),commands=[],pointers=new Map();
  let waveUntil=0,xr,scene,body,solve,session,mode='free',gait='A',fallIndex=0,drag,pinch;
  function queue(...cmd){
    // Preserve grab and release edges even with high-rate pointer hardware.
    const previous=commands.at(-1),op=cmd[0];
    if((op==='notice'||op==='move')&&previous?.[0]===op)commands.pop();
    if(commands.length>=128){
      commands.splice(0,commands.length,['release',false]);
      return;
    }
    commands.push(cmd);
  }
  const send=(type,x=0,y=0,shiftKey=false)=>session.handle({type,x,y,now:performance.now(),shiftKey});
  function select(name){
    mode=name;
    for(const b of modes)b.setAttribute('aria-pressed',b.dataset.mode===mode);
    $('hint').textContent=hints[mode];
  }
  function release(){
    pointers.clear();drag=pinch=null;
    send('cancel');queue('release',false);queue('unpinAll');select('free');
  }
  function reset(blend=false){
    waveUntil=0;
    pointers.clear();drag=pinch=null;commands.length=0;
    solve=createScene();
    scene=solve({v:1,op:'init',trial:true,hoverReach:false,idleSeed:42,rig:stage.rig});
    if(scene.error)throw Error(scene.error);
    body={...scene.frame,queue};
    stage.reset(body.pose,blend);
    session=createInteractionSession(body,xr?.active?xr.view:stage.view,{proactive:false});
    select('free');
  }
  for(const b of modes)b.onclick=()=>{
    const key=b.dataset.mode;
    if(key==='free'){release();return;}
    reset(true);select(key);
    queue('demo',key,key==='fall'?fallIndex++:0);
  };
  for(const b of gaits)b.onclick=()=>{
    gait=b.textContent;
    for(const other of gaits)other.setAttribute('aria-pressed',b===other);
  };
  $('reset').onclick=()=>reset();
  function action(key){
    if(key==='wave'){waveUntil=scene.clock+2.4;return;}
    stage.shoes.toggle(key);
    const off=['left','right'].filter(s=>stage.shoes.off(s));
    $('shoes').textContent=off.length?'穿鞋':'脱鞋';
    $('shoes').title=off.length===1?(off[0]==='left'?'穿回左鞋':'穿回右鞋'):'切换双脚鞋子';
  }
  $('shoes').hidden=!stage.shoes.available;
  $('shoes').onclick=()=>action('shoes');
  for(const id of ['help','info'])$(id).addEventListener('click',suspend);

  const gap=()=>{const [a,b]=pointers.values();return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y));};
  canvas.onpointerdown=e=>{
    if(xr?.active||e.button!==0||pointers.size>=2)return;
    const {pointerId:id,clientX:x,clientY:y}=e;
    canvas.setPointerCapture(id);
    pointers.set(id,{x,y});
    if(pointers.size===2){
      send('cancel');drag=null;pinch={distance:gap(),zoom:stage.zoom};return;
    }
    if(mode==='free')send('down',x,y,e.shiftKey);
    drag={id,x,y,contact:!!session.interaction.press};
  };
  canvas.onpointermove=e=>{
    if(xr?.active)return;
    const {pointerId:id,clientX:x,clientY:y}=e;
    if(pointers.has(id))pointers.set(id,{x,y});
    if(pinch){
      if(pointers.size===2)stage.scale(pinch.zoom*pinch.distance/gap());
      return;
    }
    if(!drag){if(mode==='free'&&!e.buttons)send('move',x,y);return;}
    if(id!==drag.id)return;
    if(drag.contact)send('move',x,y,e.shiftKey);
    else{
      stage.rotate(x-drag.x,y-drag.y);
      drag.x=x;drag.y=y;
    }
  };
  function end(e){
    if(!pointers.delete(e.pointerId))return;
    if(!pointers.size)pinch=null;
    if(drag?.id!==e.pointerId)return;
    if(drag.contact)send(e.type==='pointerup'?'up':'cancel',e.clientX,e.clientY,e.shiftKey);
    drag=null;
  }
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=end;
  canvas.onpointerleave=()=>{if(!xr?.active&&!drag)send('leave');};
  canvas.onwheel=e=>{
    if(xr?.active)return;
    e.preventDefault();
    const dy=Math.max(-300,Math.min(300,e.deltaY*(e.deltaMode?16:1)));
    if(drag?.contact)session.depth(dy*.0015,stage.forward);
    else stage.scale(stage.zoom*Math.exp(dy*.001));
  };
  function suspend(){
    if(xr?.active){xr.cancel();return;}
    send('suspend');pointers.clear();drag=pinch=null;
    if(mode!=='free')release();
  }
  window.addEventListener('blur',suspend);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)suspend();});
  window.addEventListener('keydown',e=>{
    if(xr?.active||e.repeat||e.ctrlKey||e.metaKey||e.altKey||document.querySelector('dialog[open]'))return;
    if(e.key==='Escape')release();
    if(e.code==='KeyR')reset();
  });
  const hold=$('hold'),holdText=hold.querySelector('span'),pins=$('pins');
  function showHold(now,press){
    const mouse=!xr.active&&mode==='free';
    const mark=mouse&&press&&session.interaction.indicator(now,body);
    hold.hidden=!(mark&&(mark.locked||mark.progress>0));
    if(!hold.hidden){
      const state=mark.pinned?'pinned':mark.locked?'locked':'waiting';
      const text=mark.pinned?'已固定 · 双击解开':mark.locked?
        (mark.stage===2?'已锁定 · 停住固定':'已锁定 · 上移提起'):'按住锁定';
      if(hold.dataset.state!==state)hold.dataset.state=state;
      if(holdText.textContent!==text)holdText.textContent=text;
      const progress=mark.stage===2?mark.stage2Progress:mark.progress;
      hold.style.setProperty('--progress',Math.round(progress*360)+'deg');
      const x=Math.max(8,Math.min(press.x+18,innerWidth-182));
      const y=press.y>69?press.y-58:press.y+24;
      hold.style.transform='translate3d('+x+'px,'+y+'px,0)';
    }
    const anchors=body.anchors??[];
    pins.hidden=!mouse||!anchors.length;
    if(!pins.hidden){
      while(pins.childElementCount>anchors.length)pins.lastChild.remove();
      for(const [i,a] of anchors.entries()){
        const point=pins.children[i]??pins.appendChild(document.createElement('span'));
        const [x,y]=stage.view.projectPoint(session.interaction.anchorDisplayPos(a,body));
        point.style.transform='translate3d('+x+'px,'+y+'px,0)';
      }
    }
    const hint=mouse&&anchors.length?'双击固定点解开 · 按 Esc 全部松开':
      mark?.locked?'上移提起 · 继续停留可固定':hints[mode];
    if($('hint').textContent!==hint)$('hint').textContent=hint;
  }
  function hud(now){
    const press=session.interaction.press;
    showHold(now,press);
    // The scene keeps lift active during landing, even after the hand is free.
    const state=states[body.state];
    const label=xr.active&&body.anchors?.length?(body.anchors.length===2?'双手牵引':'牵引中'):
      press?.pinned?'已固定':press?.locked?(body.state==='suspended'?'提起中':'已锁定'):
      body.anchors?.length?'已固定':body.recovery||scene.lift?state??'调整姿势':
      mode!=='free'?modes.find(b=>b.dataset.mode===mode).textContent:
      body.grip?'牵引中':press?'接触中':state??'互动中';
    if($('state').textContent!==label)$('state').textContent=label;
    const steps=body.steps+' 步';
    if($('steps').textContent!==steps)$('steps').textContent=steps;
    $('markers').hidden=xr.active||mode!=='free'||!!drag||!!body.grip||scene.lift||!!body.recovery||!!body.anchors?.length||stage.zoom<.73;
    if(!$('markers').hidden)for(const part of ['leftHand','rightHand']){
      const [x,y]=stage.view.project(part);
      $(part).style.transform='translate3d('+x+'px,'+y+'px,0)';
    }
  }
  function tick(now,dt,observer){
    // The solver ignores a wave while still reacting to a released hand.
    if(session.interaction.press||scene.clock>waveUntil)waveUntil=0;
    if(waveUntil&&body.state==='idle'&&!scene.attention.event){
      queue('gesture','wave');waveUntil=0;
    }
    session.tick(now);
    const input={v:1,op:'step',dt,gait,commands:commands.splice(0),...observer};
    session.prepare(input,scene);
    scene=solve(input);
    if(scene.error)throw Error(scene.error);
    const layer=session.present(scene,input);
    Object.assign(body,scene.frame,{anchors:scene.frame.anchors??[]});
    stage.draw(layer,dt,drag?.contact,xr.active?xr.camera:null,xr.wristOffsets);
    if(!scene.demo&&mode!=='free'&&!body.recovery&&!['landing','rise'].includes(body.state))select('free');
    hud(now);
  }
  let before=performance.now();
  function restart(){
    if(session)send('suspend');
    reset();before=performance.now();
  }
  xr=setupXR(stage,{session:()=>session,frame:()=>body,restart,action,animate});
  restart();
  function animate(now,frame){
    try{
      if(xr.starting||!!frame!==xr.active)return;
      const dt=Math.max(0,Math.min(.1,(now-before)*.001));
      before=now;
      const observer=xr.active?xr.frame(now,frame):stage.observer();
      if(observer){
        tick(now,dt,observer);
        if(xr.active)xr.drawn();
      }
    }catch(e){
      if(xr.active){console.error(e);xr.failed(e);return;}
      stage.renderer.setAnimationLoop(null);failure(e);
    }
  }
  tick(before,0,stage.observer());
  $('loading').hidden=true;document.body.dataset.ready='yes';
  for(const b of [...modes,...gaits,$('reset'),$('shoes'),$('xr')])b.disabled=false;
  stage.renderer.setAnimationLoop(animate);
}
for(const b of [...modes,...gaits,$('reset'),$('shoes'),$('xr')])b.disabled=true;
start().catch(failure);
