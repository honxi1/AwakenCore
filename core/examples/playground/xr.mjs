// SPDX-License-Identifier: AGPL-3.0-only
import * as T from 'three';
import {HandGesture,SpatialInput,spatialView,arm,squeezing,triggerDown,gripDown} from './spatial.mjs';
import {directDisplay} from './xr-direct.mjs';
import {readInput,handVisual,isController} from './xr-hands.mjs';
import {trackingSpace} from './xr-move.mjs';
import {HandFeedback} from './xr-haptics.mjs';
import {bodyShells,scalp} from './hand-fit.mjs';
import {SurfaceStream} from './xr-surface.mjs';
import {bodyTargets,frontTargets,palmTarget} from './hand-contact.mjs';
import {HandInvitation} from './xr-join.mjs';

const sides=['left','right'];
const siteNames={waist:'腰侧',back:'背部',thigh:'大腿',shin:'小腿'};
const touchNames={cheek:'脸颊',forehead:'额头',chin:'下巴',collar:'锁骨',chest:'胸前',belly:'腹部',palm:'手掌'};
const joints={leftHand:'左腕',rightHand:'右腕',leftShoulder:'左肩',rightShoulder:'右肩',
  leftElbow:'左臂',rightElbow:'右臂',hips:'腰背',leftKnee:'左腿',rightKnee:'右腿'};
const mint=0x34dbc6,orange=0xff9760;
const solid=color=>new T.MeshBasicMaterial({color,toneMapped:false});
// A runtime may expose both a controller and a hand for one side. Use the
// same source for drawing and contact. Never switch an ongoing grab to a
// different coordinate origin just because another source became available.
function chooseHands(samples,input){
  const selected=[null,null];
  const rank=s=>s.ready?(input.owner?.key===s.key||input.pair?.contacts.has(s.key)||input.contacts.has(s.key)?4:s.skeleton?.wrist?3:2)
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

// DOM controls do not appear in a headset. Leave real, ray-selectable
// controls in the room rather than attaching a panel to the user's face.
function roomUI(root,handsOnly,avatar){
  let displayed;
  const ring=new T.TorusGeometry(.047,.004,6,30);
  const wrists=sides.map(()=>{const m=new T.Mesh(ring,solid(orange));root.add(m);return m;});
  function label(title,y,wide=false,background='#104c43'){
    const c=document.createElement('canvas');
    c.width=wide?640:320;c.height=112;
    const ctx=c.getContext('2d');
    const texture=new T.CanvasTexture(c);texture.colorSpace=T.SRGBColorSpace;
    const mesh=new T.Mesh(new T.PlaneGeometry(wide ? .54 : .27,.095),
      new T.MeshBasicMaterial({map:texture,transparent:true,toneMapped:false,side:T.DoubleSide}));
    let previous;
    mesh.userData.caption=text=>{
      if(text===previous)return;
      previous=text;
      ctx.fillStyle=background;ctx.beginPath();if(ctx.roundRect)ctx.roundRect(1,1,c.width-2,110,48);else ctx.rect(1,1,c.width-2,110);ctx.fill();
      ctx.fillStyle='white';ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.font='bold 45px sans-serif';ctx.fillText(text,c.width/2,57,c.width-28);
      texture.needsUpdate=true;
    };
    mesh.userData.caption(title);
    mesh.position.set(-.66,y,.12);mesh.rotation.y=.42;
    root.add(mesh);return mesh;
  }
  const hint=label(handsOnly?'开启手部追踪，举起双手':'请把双手举到视野内',.95,true);
  hint.name='xr-hand-hint';hint.visible=false;
  let missingSince,observer;
  const tools=[['reset','复位'],['wave','挥手'],['exit','退出 VR']].map(([action,title],i)=>{
    const mesh=label(title,1.57-.15*i);
    return {action,mesh,center:mesh.position.toArray(),radius:.073,
      normal:[Math.sin(.42),0,Math.cos(.42)],across:[Math.cos(.42),0,-Math.sin(.42)]};
  });
  const hands=sides.map(side=>handVisual(root,side));
  const pins=new Map();
  let pinTool;
  function drawPins(input,eye,hovered){
    const {fixed,hover}=input.pins,part=input.pinCandidate;
    for(const m of pins.values())m.visible=false;
    for(const joint of fixed){
      let m=pins.get(joint);
      if(!m){
        const mat=solid(0xb982ff);
        // A hip socket is inside the clothed body. Keep its small marker
        // visible from either side without turning the avatar transparent.
        mat.depthTest=mat.depthWrite=false;mat.transparent=true;
        m=new T.Mesh(ring,mat);m.name='xr-pin-'+joint;m.renderOrder=6;
        const dot=new T.Mesh(new T.SphereGeometry(.01,8,6),mat);
        dot.renderOrder=6;m.add(dot);
        pins.set(joint,m);root.add(m);
      }
      m.visible=true;m.position.fromArray(input.view.point(joint));m.lookAt(eye);
      m.material.color.setHex(hover===joint?0xf0deff:0xb982ff);
      m.scale.setScalar(hover===joint?1:.78);
    }
    if(!part&&!fixed.size){if(pinTool)pinTool.mesh.visible=false;return;}
    const key=part?'pin':hover?'unpin':null;
    const title=part?'X 固定'+joints[part]:hover?'Y 解开'+joints[hover]:'靠近紫环解开';
    if(!pinTool){
      const mesh=label(title,1.12,false,'#58378a');
      mesh.name='xr-pin-action';
      pinTool={mesh,center:mesh.position.toArray(),radius:.073,normal:tools[0].normal,across:tools[0].across};
    }
    pinTool.action=key;pinTool.mesh.visible=true;
    pinTool.mesh.userData.caption(title);
    pinTool.mesh.material.color.setHex(key&&hovered?0xffd584:0xffffff);
  }
  return {
    reset(){
      displayed=undefined;
      observer=null;missingSince=undefined;hint.visible=false;
      for(const hand of hands)hand.show(null);
      if(pinTool)pinTool.mesh.visible=false;
      for(const m of pins.values())m.visible=false;
    },
    prepare(){for(const hand of hands)hand.prepare();},
    pose(selected,now){for(const [i,hand] of hands.entries())hand.show(selected[i],now);},
    targets(view){
      const targets=[...tools];
      if(pinTool?.mesh.visible&&pinTool.action)targets.push(pinTool);
      for(const [i,side] of sides.entries()){
        const part=side+'Hand',center=view.point(part);
        wrists[i].position.fromArray(center);
        const shoulder=view.point(side+'Shoulder'),elbow=view.point(side+'Elbow');
        const wrist={part,center,radius:.105,zone:'palm',end:view.point(side+'MiddleDistal'),width:.052};
        targets.push(wrist);
        const palm=palmTarget(wrist);
        if(palm)targets.push(palm);
        targets.push({part:side+'Shoulder',center:shoulder,radius:.09,zone:'shoulder'});
        // Follow the posed arm, without adding distant targets in front of the wrist.
        if(elbow){
          targets.push({part:side+'Elbow',center:elbow,end:shoulder,radius:.057,zone:'upperArm',nearOnly:true});
          targets.push({part:side+'Elbow',center:elbow,end:center,radius:.049,zone:'forearm',nearOnly:true});
        }
      }
      const head=[...view.point('head')];head[1]+=.065;
      targets.push({part:'head',center:head,radius:.145,zone:'hair',touchSurface:scalp(view,avatar)});
      targets.push(...bodyTargets(view),...frontTargets(view));
      return targets;
    },
    shells(view){return displayed??bodyShells(view,avatar);},
    fit(view,input,support){
      if(!observer)return;
      if(input.invitation.pose)avatar.meetPalm(input.invitation.pose);
      const shells=displayed=bodyShells(view,avatar);
      const held=key=>input.pair?.contacts.get(key)?.part??
        (input.owner?.key===key&&!input.owner.touch?input.owner.hit.part:null);
      const touching=key=>input.contacts.has(key);
      // Resolve the same point *along* the displayed sleeve after pose
      // updates. Its motion only guides the virtual hand, never the solver.
      function anchor(key){
        const hit=input.pair?.contacts.get(key)?.hit??(input.owner?.key===key?input.owner.hit:null);
        if(!hit?.directGrip)return;
        let arm,axis;
        const {part,zone,along}=hit.patch??hit;
        if(hit.surfaceOnly){
          const site=bodyTargets(view).find(t=>t.part===part&&t.zone===zone&&
            (!hit.facing||new T.Vector3(...hit.facing).dot(new T.Vector3(...t.facing))>0));
          if(site){
            axis=new T.Vector3(...site.end).sub(new T.Vector3(...site.center));
            arm=new T.Vector3(...site.center).addScaledVector(axis,along);
          }
        }else if(zone==='shoulder')arm=new T.Vector3(...view.point(part));
        else{
          arm=new T.Vector3(...view.point(part));
          const end=part.slice(0,-5)+(zone==='upperArm'?'Shoulder':'Hand');
          axis=new T.Vector3(...view.point(end)).sub(arm);
          arm.addScaledVector(axis,along);
        }
        if(hit.patch&&arm&&axis?.lengthSq()>1e-6){
          const rotation=new T.Quaternion().setFromUnitVectors(new T.Vector3(...hit.patch.axis).normalize(),axis.normalize());
          const radial=new T.Vector3(...hit.patch.radial).applyQuaternion(rotation);
          const normal=new T.Vector3(...hit.patch.normal).applyQuaternion(rotation);
          if(radial.lengthSq()>.0001&&normal.dot(radial)>0)normal.lerp(radial.clone().normalize(),.5).normalize();
          return {center:arm,surface:arm.clone().add(radial),normal,radius:radial.length()};
        }
        return arm;
      }
      for(const hand of hands)hand.fit(shells,observer,held,touching,anchor,view,support);
      observer=null;
    },
    draw(selected,input,eye,now,blurred=false){
      const samples=selected.filter(Boolean);
      observer=!blurred&&samples.some(s=>s.ready)?eye:null;
      if(!observer)displayed=undefined;
      if(samples.length||blurred)missingSince=undefined;
      else missingSince??=now;
      hint.visible=missingSince!==undefined&&now-missingSince>=1500;
      for(const t of tools)t.mesh.material.color.setHex(samples.some(s=>s.hit?.action===t.action)?0xffd584:0xffffff);
      for(const [i,m] of wrists.entries()){
        const aimed=samples.some(s=>s.hit?.part===sides[i]+'Hand'||s.wristHover===sides[i]+'Hand');
        const part=sides[i]+'Hand';
        m.visible=!input.holds(part)&&!input.pins.fixed.has(part);
        const offered=input.invitation.current?.part===part&&input.invitation.current.reached;
        const ready=offered&&samples.some(s=>s.hit?.joined&&s.hit.part===part);
        m.lookAt(eye);m.material.color.setHex(offered&&!ready?0x69bdff:aimed?mint:orange);
      }
      if(!blurred)drawPins(input,eye,samples.some(s=>s.hit?.action&&s.hit.action===pinTool?.action));
    }
  };
}

export function setupXR(stage,host){
  const {world,renderer}=stage,manager=renderer.xr;
  const view=spatialView(stage.view),input=new SpatialInput(view);
  const stream=new SurfaceStream();
  input.continuous=true;
  input.invitation=new HandInvitation();
  const rig=new T.Group(),camera=new T.PerspectiveCamera(68,1,.035,48),root=new T.Group();
  rig.add(camera);world.add(rig,root);root.visible=false;
  const button=document.getElementById('xr'),states=new Map();
  const vibration=document.getElementById('xrHaptics');
  let feedback=new HandFeedback();
  let active=null,owner=null,ref,space,ui,blocked=false,starting=false,available=false,abort;
  let timer,lastDraw,draws=0,ending=false,views=0,estimates=0;
  const direct=stage.direct&&typeof XRWebGLLayer==='function';
  const source=new URLSearchParams(window.location?.search??'').get('input');
  const padOnly=source==='pad',handsOnly=source==='hands';
  let stats,lastEstimated,managerSetup;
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
    ending=true;button.disabled=true;
    feedback.clear();
    if(message)status(message+'（'+mode+'模式）。可在「操作说明」中切换渲染方式。');
    session.end().catch(()=>{
      if(owner!==session)return;
      ending=false;button.disabled=starting;
      status('请使用头显系统菜单退出 VR。');
    });
  }
  function watch(session){
    feedback=new HandFeedback();
    lastDraw=performance.now();draws=views=estimates=0;
    lastEstimated=undefined;
    stats={grips:0,rays:0,hands:0,visible:0,sources:0,pressed:false,ready:0,near:0,touch:0,grab:0,
      squeeze:false,arm:false,armGrip:false,armGap:Infinity,holdingPet:false,estimatedGrips:0,sites:new Set()};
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
  function disarm(){
    stream.clear();
    input.surfaces=undefined;
    for(const state of states.values()){
      state.pulse=state.select=state.squeeze=false;
      state.gesture=new HandGesture();
    }
    blocked=true;
  }
  const cancel=()=>{
    if(!active)return;
    feedback.clear();
    ui?.reset();
    if(input.invitation.current)input.invitation.end(performance.now(),host.frame());
    input.invitation.clear();
    input.cancel(host.session(),performance.now());
    disarm();
  };
  function restore(){
    clearInterval(timer);
    const report=document.getElementById('xrReport');
    if(report){
      const layer=direct?display?.report()??'未建立图层':manager.preferWebGLLayer?'基础图层':'自动图层';
      report.textContent='上次 VR · '+mode+'模式 · '+layer+' · '+views+' 眼 · 网页提交 '+draws+' 帧 · 估算定位 '+estimates+' 帧';
      report.textContent+=' · 虚拟手 '+stats.visible+' · 关节追踪 '+stats.hands+' · 握把 '+stats.grips+
        ' · 指向 '+stats.rays+' · 输入源 '+stats.sources+' · 按键'+(stats.pressed?'有':'无')+
        ' · 有效手 '+stats.ready+' · 近触 '+stats.near+' · 轻触 '+stats.touch+' · 抓腕 '+stats.grab;
      if(stats.invited)report.textContent+=' · 主动递手';
      if(stats.joined)report.textContent+=' · 已回握';
      if(stats.holdingPet)report.textContent+=' · 牵手摸头';
      if(stats.wave)report.textContent+=' · 已识别挥手';
      if(stats.sites.size)report.textContent+=' · 轻触过'+[...stats.sites].join('、');
      if(stats.pinch)report.textContent+=' · 裸手捏合已抓住'+stats.pinch;
      if(stats.grips)report.textContent+=' · 握键'+(stats.squeeze?'有':'无')+' · 肩臂'+
        (stats.armGrip?'已抓住':stats.arm?'已接触':'未接触');
      // A controller busy holding a joint doesn't sample new arm contacts.
      // Don't report the other hand's distance once either hand has hit.
      if(!stats.near&&!stats.grab&&!stats.touch&&!stats.armGrip&&Number.isFinite(stats.armGap))
        report.textContent+=' · 离肩臂最近约 '+Math.ceil(stats.armGap*100)+' cm';
      if(stats.grips||feedback.available)report.textContent+=' · 振动'+(vibration?.checked===false?'已关闭':
        !stats.ready?'未检测':!feedback.available?'无接口':feedback.requests&&feedback.failures===feedback.requests?'请求失败':
        '请求 '+feedback.requests+' 次');
      if(space&&draws)report.textContent+=' · '+space.report();
      if(stats.estimatedGrips)report.textContent+=' · 估算握把启用 '+stats.estimatedGrips;
      if(stats.bodyGrip)report.textContent+=' · 已抓住'+stats.bodyGrip;
      else if(stats.bodyTouch)report.textContent+=' · 已触碰'+stats.bodyTouch;
      if(stats.trigger)report.textContent+=' · 扳机'+(stats.triggerGrip?'已抓住'+stats.triggerGrip:'有');
      if(stats.pushed)report.textContent+=' · 已推动';
      if(stats.links)report.textContent+=' · 同帧接触段 '+stats.links;
      if(stats.bearing)report.textContent+=' · 承重 '+stats.bearing+' 手'+(stats.carried?' · 已托离地面':'');
      if(stats.slip)report.textContent+=' · 出现滑移';
      if(stats.impacts)report.textContent+=' · 拍触 '+stats.impacts+' 次';
      if(stats.dual)report.textContent+=' · 双手抓取';
      if(stats.fixed||stats.unfixed)report.textContent+=' · 固定 '+(stats.fixed||0)+' 次 · 解开 '+(stats.unfixed||0)+' 次';
      if(stats.grips&&!stats.ready)report.textContent+=' · '+(stats.disconnected?'手柄连接已断开':'握把定位不可用');
      if(draws&&!stats.visible)report.textContent+=!stats.sources?' · 浏览器没有传入双手数据':
        handsOnly?' · 未收到手指关节，请检查手部追踪是否开启':' · 未收到可用的手部位置';
      report.hidden=false;
      if(trialEnd)status(report.textContent+'。再次进入不限时。');
    }
    trialEnd=0;
    cancel();
    input.pins.clear();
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
    if(owner){stop();return;}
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
      let local;
      if(direct){
        local=floor??await session.requestReferenceSpace('local');
      }else{
        // Three shares a layer, reference space and animation loop. An older
        // setSession may still be awaiting the GPU or a space after end.
        if(managerSetup){
          await managerSetup.catch(()=>{});
          if(ended||ending)return;
        }
        manager.enabled=true;
        manager.preferWebGLLayer=!!stage.compatibility&&typeof XRWebGLLayer==='function';
        manager.setReferenceSpaceType(floor?'local-floor':'local');
        manager.setFramebufferScaleFactor(stage.compatibility ? .72 : .85);
        managerSetup=manager.setSession(session);
        try{await managerSetup;}finally{managerSetup=null;}
      }
      // Never publish a reference that resolved after this session ended.
      if(ended||ending)return;
      ref=direct?local:manager.getReferenceSpace();
      blocked=true;active=session;space=trackingSpace(rig,!!floor);
      ui??=roomUI(root,handsOnly,stage.subject);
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
          feedback.remove(key);
          input.remove(key,host.session(),performance.now());
          states.delete(key);
        }
      },options);
      session.addEventListener('visibilitychange',()=>{
        lastDraw=performance.now();
        space.pause();
        if(session.visibilityState!=='visible')cancel();
      },options);
      ref.addEventListener('reset',()=>{cancel();space.rebase();},options);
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
      if(!session||owner===session){starting=false;button.disabled=ending;}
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
    get camera(){return display??camera;},view,
    // Window blur may arrive without an XR visibilitychange. Re-arm each
    // stick at centre, while leaving estimated head tracking free to walk.
    cancel:()=>{space?.pause();cancel();},
    get wristOffsets(){return input.wristOffsets;},
    get fixed(){return active?input.pins.fixed.size:0;},
    fitHands(){if(active&&!blocked&&!ending)ui.fit(view,input,host.frame().support);},
    get touching(){return !!input.surfaces||input.contacts.size>0;},
    get pushing(){return !!input.push;},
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
      if(!viewer||!viewer.views.length){space.pause();if(!blocked)cancel();return null;}
      // Head and controller tracking can recover independently. Keep the
      // visuals, but never carry a grab across a change of reference origin.
      views=viewer.views.length;
      const estimated=!!viewer.emulatedPosition;
      if(display&&!display.prepare(now,viewer)){
        // Use the first physical position even during the startup colour cue.
        space.track(viewer.transform,estimated,now,null);
        return null;
      }
      if(estimated)estimates++;
      if(lastEstimated!==undefined&&estimated!==lastEstimated&&!blocked)cancel();
      lastEstimated=estimated;
      const blurred=visibility==='visible-blurred';
      const observer=space.track(viewer.transform,estimated,now,blurred||handsOnly?null:active.inputSources);
      view.bearing=observer.view[0];
      const visuals=[];
      let hands=0,grips=0,rays=0;
      for(const key of active.inputSources){
        const pad=isController(key);
        if(blurred||(pad?handsOnly:padOnly||!key.hand))continue;
        const buttons=state(key);
        // The viewer and the other hand can return before this source does.
        // A closed first sample is not a new press, even after a frame stall.
        const last=buttons.lastReady;
        const rearm=blocked||last===undefined||now<last||now-last>240;
        if(key.hand&&(rearm||input.blocked.has(key)||input.removed.has(key.handedness)))buttons.gesture.pinched=true;
        const sample=readInput(frame,ref,space,key,buttons);
        buttons.pulse=false;
        if(!sample?.tracked&&key.hand)buttons.gesture=new HandGesture();
        if(!sample)continue;
        if(rearm&&(sample.pressed||squeezing(sample)))input.blocked.add(key);
        visuals.push(sample);
        if(sample.ray)rays++;
        if(pad){
          if(sample.grip)grips++;
          if(sample.pressed||triggerDown(sample)||gripDown(sample))stats.pressed=true;
          if(triggerDown(sample))stats.trigger=true;
          if(gripDown(sample))stats.squeeze=true;
        }else if(sample.skeleton.wrist)hands++;
        // A runtime may flag the viewer AND both grips as emulated for
        // the entire session. Use the visible grip in the same reference
        // space for direct contact. Missing grips and hand joints stay out.
        if(pad&&sample.grip){
          if(key.gamepad?.connected===false)stats.disconnected=true;
          const changed=buttons.estimatedGrip!==undefined&&buttons.estimatedGrip!==sample.estimatedGrip;
          buttons.estimatedGrip=sample.estimatedGrip;
          // A change on just one side must break that hand's old anchor
          // and require release before grabbing with the new pose source.
          sample.ready=!changed&&key.gamepad?.connected!==false&&
            (sample.tracked||estimated&&sample.estimatedGrip);
        }else{
          sample.ready=sample.tracked&&(!estimated||!!sample.skeleton?.wrist&&!sample.skeleton.wrist.estimated);
        }
      }
      const selected=chooseHands(visuals,input);
      ui.pose(selected,now);
      const samples=visuals.filter(s=>s.ready&&selected.includes(s));
      for(const [key,buttons] of states){
        if(samples.some(s=>s.key===key))buttons.lastReady=now;
        else{buttons.lastReady=undefined;buttons.gesture.swing=null;}
      }
      stats.estimatedGrips=Math.max(stats.estimatedGrips,samples.filter(s=>s.estimatedGrip).length);
      for(const s of visuals)if((s.pressed||squeezing(s))&&!samples.includes(s))input.blocked.add(s.key);
      const counts={hands,grips,rays,visible:selected.filter(Boolean).length,sources:active.inputSources.length,ready:samples.length};
      for(const name of Object.keys(counts))stats[name]=Math.max(stats[name],counts[name]);
      const targets=ui.targets(view);
      const waiting=estimated&&!samples.length;
      if(blurred||(waiting&&blocked)){
        if(!blocked)cancel();
        ui.draw(selected,input,new T.Vector3(...observer.observer),now,blurred);
        return observer;
      }
      blocked=false;
      // Measure the raised fingers before the display fitter bends them.
      // Use the local grip for travel, excluding all virtual locomotion.
      for(const s of samples)if(s.controller){
        const open=!s.pressed&&!squeezing(s)&&s.trigger<.15&&s.squeeze<.15&&
          !input.owner&&!input.pair&&!input.contacts.size&&s.point[1]>observer.observer[1]-.36&&
          [0,1,3].every(i=>s.tips?.[i]?.[1]>s.point[1]+.06);
        s.wave=state(s.key).gesture.wave(open&&s.roomGrip,now,space.roomBearing);
      }
      const measured=samples.length?stream.sample(now,samples,ui.shells(view),input,true):undefined;
      if(!samples.length)stream.clear();
      input.step(now,samples,targets,host.session(),action=>{
        if(action==='wave'&&samples.some(s=>s.wave))stats.wave=true;
        if(action==='exit')this.end();
        else if(action==='reset'){cancel();input.pins.clear();space.reset();host.restart();}
        else host.action(action);
      },host.frame());
      stats.fixed=(stats.fixed??0)+input.pins.added;
      stats.unfixed=(stats.unfixed??0)+input.pins.released;
      input.pins.added=input.pins.released=0;
      // On the first empty frame let SpatialInput release lost hands
      // normally. A valid viewer without controllers is not a scene reset.
      // Keep requiring an open grip when the controllers return.
      if(waiting)disarm();
      if(!blocked&&!ending){
        input.surfaces=stream.commit(samples,input,measured);
        if(input.surfaces){
          observer.surfaces=input.surfaces;
          observer.palms=stream.palms(samples,input.surfaces);
          let count=0;
          for(const contacts of Object.values(input.surfaces)){
            count+=contacts.length;
            if(contacts.some(c=>c.impact))stats.impacts=(stats.impacts??0)+1;
          }
          stats.links=Math.max(stats.links??0,count);
        }
      }
      const frameState=host.frame();
      const loads=frameState.support?.hands;
      if(loads){
        const active=Object.values(loads).filter(p=>p.vertical>5);
        stats.bearing=Math.max(stats.bearing??0,active.length);
        if(active.length&&frameState.state==='suspended'&&
          Math.min(frameState.pose.leftAnkle[1],frameState.pose.rightAnkle[1])>.13)stats.carried=true;
        if(active.some(p=>p.slip>.045))stats.slip=true;
      }
      if(!blocked&&!ending&&vibration?.checked!==false)feedback.update(now,samples,input,loads);
      else feedback.clear();
      stats.near=Math.max(stats.near,samples.filter(s=>s.near||s.contacts).length);
      const grabs=input.pair?[...input.pair.contacts.values()].filter(c=>c.part.endsWith('Hand')).length:
        Number(input.owner?.hit.zone==='palm');
      if(input.pair?.contacts.size===2)stats.dual=true;
      if(input.push){observer.push=input.push;stats.pushed=true;}
      const hit=input.owner?.hit;
      if(input.invitation.current?.reached)stats.invited=true;
      if(hit?.joined&&host.frame().grip?.offered)stats.joined=true;
      if(hit?.directGrip){
        if(hit.pinch)stats.pinch=arm(hit)?'肩臂':siteNames[hit.zone];
        else{
          if(hit.indexTrigger)stats.triggerGrip=arm(hit)?'肩臂':siteNames[hit.zone];
          if(arm(hit))stats.armGrip=true;
          else stats.bodyGrip=siteNames[hit.zone];
        }
      }
      for(const t of view.touches){
        if(arm(t))stats.arm=true;
        else if(siteNames[t.zone])stats.bodyTouch=siteNames[t.zone];
        else if(touchNames[t.zone])stats.sites.add(touchNames[t.zone]);
      }
      for(const s of samples)if(s.armGap<stats.armGap)stats.armGap=s.armGap;
      stats.touch=Math.max(stats.touch,input.contacts.size,Number(!!input.owner?.touch));
      stats.grab=Math.max(stats.grab,grabs);
      if(grabs&&view.touches.some(t=>t.zone==='hair'))stats.holdingPet=true;
      ui.draw(selected,input,new T.Vector3(...observer.observer),now);
      return observer;
    }
  };
}
