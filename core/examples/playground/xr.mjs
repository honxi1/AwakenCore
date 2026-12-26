// SPDX-License-Identifier: AGPL-3.0-only
import * as T from 'three';
import {HandGesture,SpatialInput,spatialView} from './spatial.mjs';
import {directDisplay} from './xr-direct.mjs';
import {readInput,handVisual,isController} from './xr-hands.mjs';

const sides=['left','right'];
const v=p=>new T.Vector3(p.x,p.y,p.z);
const ink=0x10564c,mint=0x34dbc6,orange=0xff9760;
const solid=color=>new T.MeshBasicMaterial({color,toneMapped:false});
const ball=new T.SphereGeometry(.012,10,7);
// A runtime may expose both a controller and a hand for one side. Use the
// same source for drawing and contact. Never switch an ongoing grab to a
// different coordinate origin just because another source became available.
function chooseHands(samples,input){
  const selected=[null,null];
  const rank=s=>s.ready?(input.owner?.key===s.key||input.pair?.contacts.has(s.key)?4:s.skeleton?.wrist?3:2)
    :s.skeleton?.wrist?1:0;
  for(const s of samples){
    const i=sides.indexOf(s.key.handedness);
    if(i>=0&&(!selected[i]||rank(s)>rank(selected[i])))selected[i]=s;
  }
  for(const s of samples){
    if(sides.includes(s.key.handedness))continue;
    const i=selected.indexOf(null);
    if(i>=0)selected[i]=s;
  }
  return selected;
}

function pointer(parent,side){
  const hand=handVisual(parent,side);
  const tip=new T.Mesh(ball,solid(mint));
  // A one-pixel GL line can disappear on the lens warp. Use a narrow beam
  // with physical width, keeping the original ray and hit test unchanged.
  const line=new T.Mesh(new T.CylinderGeometry(.0016,.0016,1,7),solid(ink));
  const axis=new T.Vector3(0,1,0),delta=new T.Vector3();
  line.name='xr-ray-'+side;tip.name='xr-tip-'+side;
  const origin=new T.Vector3();
  parent.add(tip,line);
  function draw(s,now){
    const finger=hand.show(s,now);
    tip.visible=!!s?.ray;
    line.visible=!!s?.ray;
    if(!s?.ray)return;
    const color=s.pressed?orange:s.hit?mint:ink;
    const end=s.hit?.center??s.ray?.origin.map((n,i)=>n+s.ray.direction[i]*.72)??s.point;
    tip.position.fromArray(end);tip.material.color.setHex(color);
    if(line.visible){
      line.position.copy(finger??origin.fromArray(s.ray.origin));
      delta.subVectors(tip.position,line.position);
      line.position.addScaledVector(delta,.5);
      line.scale.y=delta.length();
      line.visible=line.scale.y>.001;
      if(line.visible)line.quaternion.setFromUnitVectors(axis,delta.normalize());
      line.material.color.setHex(color);
    }
  }
  return {draw,prepare:hand.prepare};
}

// DOM controls do not appear in a headset. Leave real, ray-selectable
// controls in the room rather than attaching a panel to the user's face.
function roomUI(root,handsOnly){
  const ring=new T.TorusGeometry(.047,.004,6,30);
  const wrists=sides.map(()=>{const m=new T.Mesh(ring,solid(orange));root.add(m);return m;});
  function label(title,y,wide=false){
    const c=document.createElement('canvas');
    c.width=wide?640:320;c.height=112;
    const ctx=c.getContext('2d');
    ctx.fillStyle='#104c43';ctx.beginPath();if(ctx.roundRect)ctx.roundRect(1,1,c.width-2,110,48);else ctx.rect(1,1,c.width-2,110);ctx.fill();
    ctx.fillStyle='white';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.font='bold 45px sans-serif';ctx.fillText(title,c.width/2,57);
    const texture=new T.CanvasTexture(c);texture.colorSpace=T.SRGBColorSpace;
    const mesh=new T.Mesh(new T.PlaneGeometry(wide ? .54 : .27,.095),
      new T.MeshBasicMaterial({map:texture,transparent:true,toneMapped:false,side:T.DoubleSide}));
    mesh.position.set(-.66,y,.12);mesh.rotation.y=.42;
    root.add(mesh);return mesh;
  }
  const hint=label(handsOnly?'开启手部追踪，举起双手':'请把双手举到视野内',.95,true);
  hint.name='xr-hand-hint';hint.visible=false;
  let missingSince;
  const tools=[['reset','复位'],['shoes','穿 / 脱鞋'],['wave','挥手'],['exit','退出 VR']].map(([action,title],i)=>{
    const mesh=label(title,1.57-.15*i);
    return {action,mesh,center:mesh.position.toArray(),radius:.073,
      normal:[Math.sin(.42),0,Math.cos(.42)],across:[Math.cos(.42),0,-Math.sin(.42)]};
  });
  const rays=sides.map(side=>pointer(root,side));
  return {
    reset(){missingSince=undefined;hint.visible=false;for(const ray of rays)ray.draw(null);},
    prepare(){for(const ray of rays)ray.prepare();},
    targets(view,shoes){
      const targets=tools.filter(t=>t.action!=='shoes'||shoes);
      for(const [i,side] of sides.entries()){
        const part=side+'Hand',center=view.point(part);
        wrists[i].position.fromArray(center);
        targets.push({part,center,radius:.105,zone:'palm'});
        targets.push({part:side+'Shoulder',center:view.point(side+'Shoulder'),radius:.09,zone:'shoulder'});
        if(shoes){
          const boot=view.point(side+'Ankle');boot[1]-=.055;boot[2]+=.035;
          const park=shoes.parked(side);
          if(park){park[1]+=.075;targets.push({action:side,center:park,radius:.097});}
          targets.push({action:side,center:boot,radius:.083});
        }
      }
      const head=view.point('head');head[1]+=.065;
      targets.push({part:'head',center:head,radius:.145,zone:'hair'});
      return targets;
    },
    draw(selected,input,eye,now,blurred=false){
      const samples=selected.filter(Boolean);
      if(samples.length||blurred)missingSince=undefined;
      else missingSince??=now;
      hint.visible=missingSince!==undefined&&now-missingSince>=1500;
      for(const [i,ray] of rays.entries())ray.draw(selected[i],now);
      for(const t of tools)t.mesh.material.color.setHex(samples.some(s=>s.hit?.action===t.action)?0xffd584:0xffffff);
      for(const [i,m] of wrists.entries()){
        const aimed=samples.some(s=>s.hit?.part===sides[i]+'Hand');
        m.visible=!input.holds(sides[i]+'Hand');m.lookAt(eye);m.material.color.setHex(aimed?mint:orange);
      }
    }
  };
}

// Only one rigid transform for both eyes, both input sources and the observer.
// Establish the origin once. Walking and head turns must never rebase a grip.
function trackingSpace(rig,floor){
  let located=false,provisional=false;
  const rotation=new T.Quaternion(),offset=new T.Vector3();
  return {
    reset(){located=false;},
    track(transform,estimated){
      const head=v(transform.position);
      const back=new T.Vector3(0,0,1).applyQuaternion(new T.Quaternion().copy(transform.orientation));
      if(!located||(provisional&&!estimated)){
        const yaw=Math.hypot(back.x,back.z)>.02?Math.atan2(back.x,back.z):0;
        rig.rotation.y=-yaw;
        rotation.copy(rig.quaternion);
        const p=head.clone().applyQuaternion(rotation);
        provisional=estimated;
        offset.set(-p.x,floor&&p.y>.25&&!estimated?0:1.58-p.y,1.22-p.z);
        rig.position.copy(offset);rig.updateMatrixWorld(true);located=true;
      }
      back.applyQuaternion(rotation);
      head.applyQuaternion(rotation).add(offset);
      return {observer:head.toArray(),view:[Math.atan2(back.x,back.z),Math.asin(T.MathUtils.clamp(back.y,-1,1)),0]};
    },
    point(p){return v(p).applyQuaternion(rotation).add(offset).toArray();},
    orientation(q){return new T.Quaternion().copy(q).premultiply(rotation);},
    ray(t){
      if(!t)return null;
      const d=new T.Vector3(0,0,-1).applyQuaternion(new T.Quaternion().copy(t.orientation));
      return {origin:this.point(t.position),direction:d.applyQuaternion(rotation).normalize().toArray()};
    }
  };
}

export function setupXR(stage,host){
  const {world,renderer}=stage,manager=renderer.xr;
  const view=spatialView(stage.view),input=new SpatialInput(view);
  const rig=new T.Group(),camera=new T.PerspectiveCamera(68,1,.035,48),root=new T.Group();
  rig.add(camera);world.add(rig,root);root.visible=false;
  const button=document.getElementById('xr'),states=new Map();
  let active=null,owner=null,ref,space,ui,blocked=false,starting=false,available=false,abort;
  let timer,lastDraw,draws=0,ending=false,views=0,estimates=0;
  const direct=stage.direct&&typeof XRWebGLLayer==='function';
  const source=new URLSearchParams(window.location?.search??'').get('input');
  const padOnly=source==='pad',handsOnly=source==='hands';
  let stats,lastEstimated;
  let display=null,trialPending=stage.trial,trialEnd=0;
  const mode=direct?(stage.smooth?'直连平滑':'直连轻量'):stage.compatibility?'兼容':'标准';
  button.title='进入 VR · '+mode+'模式';
  const modeHint=document.getElementById('xrMode');
  if(modeHint)modeHint.textContent='当前为'+mode+'模式，'+(handsOnly?'仅使用裸手追踪':padOnly?'用握把驱动双手':'自动识别双手')+'。';
  function status(message){
    const note=document.getElementById('xrNote');
    note.textContent=message;note.hidden=!message;
  }
  function stop(message){
    const session=owner;
    if(!session||ending)return;
    ending=true;
    if(message)status(message+'（'+mode+'模式）。可在「操作说明」中切换渲染方式。');
    session.end().catch(()=>{
      if(owner!==session)return;
      ending=false;
      status('请使用头显系统菜单退出 VR。');
    });
  }
  function watch(session){
    lastDraw=performance.now();draws=views=estimates=0;
    lastEstimated=undefined;
    stats={grips:0,rays:0,hands:0,visible:0,sources:0,pressed:false};
    if(trialPending){
      trialPending=false;trialEnd=lastDraw+8000;
    }
    timer=setInterval(()=>{
      if(owner!==session||ending)return;
      const now=performance.now();
      if(trialEnd&&now>=trialEnd){stop();return;}
      if(draws&&(session.visibilityState==='hidden'||session.visibilityState==='visible-blurred')){
        lastDraw=now;
      }else if(now-lastDraw>8000){
        stop(draws?'VR 画面中断，已返回网页':'VR 没有收到首帧，已返回网页');
      }
    },1000);
  }
  const cancel=()=>{
    if(!active)return;
    input.cancel(host.session(),performance.now());
    for(const state of states.values()){
      state.pulse=state.select=state.squeeze=false;
      state.gesture=new HandGesture();
    }
    blocked=true;
  };
  function restore(){
    clearInterval(timer);
    const report=document.getElementById('xrReport');
    if(report){
      const layer=direct?display?.report()??'未建立图层':manager.preferWebGLLayer?'基础图层':'自动图层';
      report.textContent='上次 VR · '+mode+'模式 · '+layer+' · '+views+' 眼 · 网页提交 '+draws+' 帧 · 估算定位 '+estimates+' 帧';
      report.textContent+=' · 虚拟手 '+stats.visible+' · 关节追踪 '+stats.hands+' · 握把 '+stats.grips+
        ' · 射线 '+stats.rays+' · 输入源 '+stats.sources+' · 按键'+(stats.pressed?'有':'无');
      if(draws&&!stats.visible)report.textContent+=!stats.sources?' · 浏览器没有传入双手数据':
        handsOnly?' · 未收到手指关节，请检查手部追踪是否开启':' · 未收到可用的手部位置';
      report.hidden=false;
      if(trialEnd)status(report.textContent+'。再次进入不限时。');
    }
    trialEnd=0;
    cancel();
    display?.dispose();display=null;
    abort?.abort();states.clear();input.blocked.clear();input.removed.clear();
    owner=active=ref=space=null;blocked=ending=starting=false;
    root.visible=false;world.background=null;
    manager.enabled=false;
    document.body.removeAttribute('data-immersive');
    button.textContent='进入 VR';button.disabled=false;
    stage.resize();host.restart();
    if(direct)renderer.setAnimationLoop(host.animate);
  }
  function state(key){
    if(!states.has(key))states.set(key,{gesture:new HandGesture()});
    return states.get(key);
  }
  async function enter(){
    if(starting)return;
    if(active){stop();return;}
    if(!window.isSecureContext){status('VR 需要在头显打开 HTTPS 页面，或用 USB 转发到头显本机。');return;}
    starting=true;button.disabled=true;status('');
    let session;
    try{
      if(!available&&!await navigator.xr?.isSessionSupported('immersive-vr')){
        status('此浏览器未检测到沉浸式 VR。请在 PICO 浏览器中打开，或继续用鼠标和触屏。');
        return;
      }
      const optionalFeatures=padOnly||handsOnly?['local-floor']:['local-floor','hand-tracking'];
      const features=handsOnly?{optionalFeatures,requiredFeatures:['hand-tracking']}:{optionalFeatures};
      session=await navigator.xr.requestSession('immersive-vr',features);
      owner=session;
      watch(session);
      abort=new AbortController();
      const options={signal:abort.signal};
      let ended=false;
      session.addEventListener('end',()=>{ended=true;queueMicrotask(()=>{if(owner===session)restore();});},options);
      renderer.domElement?.addEventListener('webglcontextlost',()=>{
        if(owner===session)stop('图形设备连接中断');
      },options);
      if(direct){
        renderer.setAnimationLoop(null);
        const gl=renderer.getContext();
        if(!gl.getContextAttributes()?.xrCompatible&&gl.makeXRCompatible)await gl.makeXRCompatible();
        if(ended||ending)return;
        display=directDisplay(renderer,session,rig,stage);
      }
      const floor=await session.requestReferenceSpace('local-floor').catch(()=>null);
      if(ended||ending)return;
      if(direct){
        ref=floor??await session.requestReferenceSpace('local');
      }else{
        manager.enabled=true;
        manager.preferWebGLLayer=!!stage.compatibility&&typeof XRWebGLLayer==='function';
        manager.setReferenceSpaceType(floor?'local-floor':'local');
        manager.setFramebufferScaleFactor(stage.compatibility ? .72 : .85);
        await manager.setSession(session);
        ref=manager.getReferenceSpace();
      }
      if(ended||ending)return;
      blocked=true;active=session;space=trackingSpace(rig,!!floor);
      ui??=roomUI(root,handsOnly);
      ui.reset();
      if(renderer.domElement)ui.prepare();
      root.visible=true;world.background=direct?null:new T.Color(0xeff6ed);
      for(const kind of ['select','squeeze'])for(const edge of ['start','end']){
        session.addEventListener(kind+edge,e=>{
          if(edge==='start'&&isController(e.inputSource))stats.pressed=true;
          if(e.inputSource.hand||blocked||session.visibilityState==='hidden'||session.visibilityState==='visible-blurred')return;
          const buttons=state(e.inputSource);
          buttons[kind]=edge==='start';
          if(buttons[kind])buttons.pulse=true;
        },options);
      }
      session.addEventListener('inputsourceschange',e=>{
        for(const key of e.removed){
          input.remove(key,host.session(),performance.now());
          states.delete(key);
        }
      },options);
      session.addEventListener('visibilitychange',()=>{
        lastDraw=performance.now();
        if(session.visibilityState!=='visible')cancel();
      },options);
      ref.addEventListener('reset',()=>{cancel();space.reset();},options);
      document.body.dataset.immersive='yes';button.textContent='退出 VR';
      host.restart();
      display?.start(host.animate);
    }catch(error){
      if(session&&owner!==session)return;
      console.error('VR session',error);
      if(session)stop('无法启动 VR 显示 · '+error.name);
      else if(handsOnly&&error.name==='NotSupportedError')status('当前浏览器未提供裸手追踪。请开启手部追踪，或在操作说明中切回自动模式。');
      else status(error.name==='NotAllowedError'?'未获准进入 VR，可检查头显浏览器权限后重试。':'无法打开 VR，请确认头显已连接且浏览器支持 WebXR。');
    }finally{
      if(!owner||owner===session){starting=false;button.disabled=false;}
    }
  }
  button.onclick=()=>enter();
  document.getElementById('xrNote').onclick=()=>status('');
  if(trialPending)status('首次进入 VR 将在约 8 秒后自动返回。正常时会先看到青绿底橙色横条，再看到角色。');
  navigator.xr?.isSessionSupported('immersive-vr').then(ok=>{
    available=ok;button.dataset.supported=String(ok);
  }).catch(()=>{});
  return {
    get active(){return !!active;},get starting(){return starting;},
    get camera(){return display??camera;},view,cancel,
    get wristOffsets(){return input.pair?.offsets;},
    end(){stop();},
    failed(error){stop('VR 绘制失败 · '+error.name);},
    drawn(){lastDraw=performance.now();draws++;},
    frame(now,frame){
      if(!active||ending||!frame||frame.session!==active)return null;
      // Some headsets throttle page timers while immersive. Check the same
      // deadline in the headset's frame callback as well.
      if(trialEnd&&performance.now()>=trialEnd){stop();return null;}
      const visibility=active.visibilityState;
      const viewer=visibility!=='hidden'&&frame.getViewerPose(ref);
      if(!viewer||!viewer.views.length){if(!blocked)cancel();return null;}
      // Head and controller tracking can recover independently. Keep the
      // visuals, but never carry a grab across a change of reference origin.
      views=viewer.views.length;
      if(display&&!display.prepare(now,viewer))return null;
      const estimated=!!viewer.emulatedPosition;
      if(estimated)estimates++;
      if(lastEstimated!==undefined&&estimated!==lastEstimated&&!blocked)cancel();
      lastEstimated=estimated;
      const observer=space.track(viewer.transform,estimated);
      view.bearing=observer.view[0];
      const blurred=visibility==='visible-blurred';
      const visuals=[];
      let hands=0,grips=0,rays=0;
      for(const key of active.inputSources){
        const pad=isController(key);
        if(blurred||(pad?handsOnly:padOnly||!key.hand))continue;
        const buttons=state(key);
        const sample=readInput(frame,ref,space,key,buttons);
        buttons.pulse=false;
        if(!sample?.tracked&&key.hand)buttons.gesture=new HandGesture();
        if(!sample)continue;
        visuals.push(sample);
        if(sample.ray)rays++;
        if(pad){
          if(sample.grip)grips++;
          if(sample.pressed)stats.pressed=true;
        }else if(sample.skeleton.wrist)hands++;
        // On a provisional head origin only accept independent 6DoF poses.
        sample.ready=sample.tracked&&(!estimated||sample.grip||!!sample.skeleton?.wrist&&!sample.skeleton.wrist.estimated);
      }
      const selected=chooseHands(visuals,input);
      const samples=visuals.filter(s=>s.ready&&selected.includes(s));
      for(const s of visuals)if(s.pressed&&!samples.includes(s))input.blocked.add(s.key);
      const counts={hands,grips,rays,visible:selected.filter(Boolean).length,sources:active.inputSources.length};
      for(const name of Object.keys(counts))stats[name]=Math.max(stats[name],counts[name]);
      const targets=ui.targets(view,stage.shoes.available?stage.shoes:null);
      if(blurred||(estimated&&!samples.length)){
        if(!blocked)cancel();
        ui.draw(selected,input,new T.Vector3(...observer.observer),now,blurred);
        return observer;
      }
      if(blocked){
        for(const s of samples)if(s.pressed)input.blocked.add(s.key);
        blocked=false;
      }
      input.step(now,samples,targets,host.session(),action=>{
        if(action==='exit')this.end();
        else if(action==='reset'){cancel();space.reset();host.restart();}
        else host.action(action);
      },host.frame());
      ui.draw(selected,input,new T.Vector3(...observer.observer),now);
      return observer;
    }
  };
}
