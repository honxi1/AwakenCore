// SPDX-License-Identifier: AGPL-3.0-only
import * as T from 'three';
import {demoTransition} from './transition.mjs';
import {loadAvatar} from './avatar.mjs';
import {compactCanvas,xrProfile} from './xr-direct.mjs';
import {createPicker,createPresentation,faceAxes} from './engine/three-adapter/index.mjs';

export async function createStage(canvas){
  const profile=xrProfile(location.search,!!navigator.xr);
  const compact=await compactCanvas(profile,navigator.xr,navigator.userAgent);
  const options={antialias:!compact,alpha:true};
  // Create the context for the immersive GPU before uploading the VRM when
  // possible. makeXRCompatible() can otherwise invalidate an existing context.
  const context=compact?canvas.getContext('webgl2',{...options,xrCompatible:true}):null;
  const renderer=new T.WebGLRenderer({canvas,...options,context});
  const world=new T.Scene(),camera=new T.PerspectiveCamera(32,1,.045,70);
  const sun=new T.DirectionalLight(0xfff6e6,2.04),rim=new T.DirectionalLight(0xecfaff,1.9);
  sun.position.set(-3.2,5.6,3.1);
  rim.position.set(2.6,2,-3.8);
  world.add(new T.HemisphereLight(0xfffaf4,0xe2d6cf,1.4),sun,rim);
  const avatar=await loadAvatar();
  const layer=await createPresentation(avatar);
  const transition=demoTransition(avatar);
  world.add(avatar.group);

  const grid=new T.GridHelper(40,80,0x6a9587,0x6a9587);
  Object.assign(grid.material,{opacity:.18,transparent:true,depthWrite:false});
  world.fog=new T.Fog(0xf6f7ed,5,10);
  world.add(grid);
  const brush=document.createElement('canvas');
  brush.width=brush.height=128;
  const ctx=brush.getContext('2d'),grad=ctx.createRadialGradient(64,64,0,64,64,64);
  grad.addColorStop(0,'rgba(39,67,51,.55)');
  grad.addColorStop(.45,'rgba(48,69,52,.24)');
  grad.addColorStop(1,'rgba(67,79,53,0)');
  ctx.fillStyle=grad;
  ctx.fillRect(0,0,128,128);
  const texture=new T.CanvasTexture(brush);
  function shadow(width,length){
    const mesh=new T.Mesh(new T.PlaneGeometry(width,length),
      new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,fog:false}));
    mesh.rotation.x=-Math.PI/2;
    world.add(mesh);
    return ([x,,z],fade)=>{mesh.position.set(x,.006,z);mesh.material.opacity=fade;};
  }
  const base=shadow(1.74,1.15),feet=[shadow(.37,.5),shadow(.37,.5)];
  const center=new T.Vector3(),goal=new T.Vector3();
  let width,height,span,zoom,yaw,pitch;
  function resize(){
    if(document.body.dataset.immersive||renderer.xr.enabled||renderer.xr.isPresenting)return;
    width=canvas.clientWidth;height=canvas.clientHeight;
    const top=width<=830?112:65,bottom=Math.min(155,height*.2);
    span=Math.max(2.15*height/Math.max(height-top-bottom,height*.54),1.42*height/width);
    camera.setViewOffset(width,height,0,(bottom-top)/2,width,height);
    renderer.setPixelRatio(Math.min(1.75,devicePixelRatio));
    renderer.setSize(width,height,false);
  }
  resize();
  window.addEventListener('resize',resize);
  function orbit(){
    const distance=zoom*span/(2*Math.tan(camera.fov*Math.PI/360));
    camera.position.setFromSphericalCoords(distance,Math.PI/2-pitch,yaw).add(center);
    camera.lookAt(center);
    camera.updateMatrixWorld();
  }
  function projectPoint(p){
    const v=new T.Vector3().fromArray(p).project(camera);
    return [(1+v.x)*width/2,(1-v.y)*height/2];
  }
  const axis=n=>camera.matrixWorld.elements.slice(n,n+3);
  const pick=createPicker(avatar,camera,part=>view.project(part));
  const view={
    get right(){return axis(0);},get up(){return axis(4);},get bearing(){return yaw;},
    get scale(){
      const h=this.point('hips'),[u,v]=projectPoint(h),up=this.up;
      const [x,y]=projectPoint(h.map((a,i)=>a+up[i]));
      return Math.max(1,Math.hypot(x-u,y-v));
    },
    get walkRoom(){
      const [x]=this.project('hips');
      return [x,width-x].map(d=>Math.max(0,d/this.scale-.22));
    },
    get pendingHand(){return layer.continuity.pendingHand;},
    handoff:part=>layer.continuity.handoff(part),
    point:part=>avatar.point(part),faceAxes:()=>faceAxes(avatar),
    project(part){return projectPoint(this.point(part));},projectPoint,
    eyeCenter(){
      const a=avatar.point('leftEye'),b=avatar.point('rightEye');
      return a&&b&&projectPoint(a.map((v,i)=>(v+b[i])/2));
    },
    pick(cursor,press){
      if(!document.getElementById('markers').hidden){
        for(const part of ['leftHand','rightHand']){
          const [x,y]=this.project(part);
          if(Math.hypot(cursor.x-x,cursor.y-y)<19)return {part,zone:'palm'};
        }
      }
      return pick(cursor,{x:0,y:0,width,height,scale:this.scale},performance.now(),press);
    }
  };
  let previous;
  return {
    renderer,world,resize,view,rig:avatar.rig,subject:avatar,...profile,
    get zoom(){return zoom;},
    get forward(){return axis(8);},
    rotate(dx,dy){yaw-=dx*.008;pitch=T.MathUtils.clamp(pitch+dy*.006,-.06,1.15);},
    scale(factor){zoom=T.MathUtils.clamp(factor,.46,1.75);},
    observer(){orbit();return {observer:camera.position.toArray(),view:[yaw,pitch,Math.log(zoom)]};},
    reset(pose,blend=false){
      transition.restore();
      transition.start(blend);
      layer.clear();previous=null;
      if(!blend){zoom=1;yaw=0;pitch=.105;center.y=.94;}
      center.x=center.z=0;
      orbit();avatar.update(pose,0);
    },
    draw(sample,dt,dragging,headset,wristOffsets,fitHands){
      transition.restore();
      layer.restore(previous);
      previous=sample;
      const pose=sample.acted.pose;
      avatar.update(pose,sample.sample.frame.time,wristOffsets);
      layer.apply(sample);
      // Resolve against the final displayed bones, once before either eye.
      if(headset)fitHands?.();
      if(!headset)transition.draw(dt);
      const [x,y,z]=pose.hips;
      if(!headset&&!dragging){
        const focus=.95-.32*Math.max(0,.91-y)+.57*Math.max(0,y-1);
        const close=T.MathUtils.smoothstep(1-zoom,.08,.56);
        const head=avatar.point('head');
        goal.set(x,focus,z).lerp(new T.Vector3(head[0],head[1]-.12,head[2]),close);
        center.lerp(goal,1-Math.exp(-dt*5));
      }
      if(!headset)orbit();
      grid.position.set(Math.round(x/2)*2,0,Math.round(z/2)*2);
      base(pose.hips,T.MathUtils.clamp(1.05-Math.max(0,y-.25)*.76,0,.78));
      for(const [i,side] of ['left','right'].entries()){
        const foot=pose[side+'Ankle'];
        feet[i](foot,Math.exp(-14*Math.max(0,foot[1]-.08)));
      }
      if(headset?.renderEyes)headset.renderEyes(world);
      else renderer.render(world,headset??camera);
    }
  };
}
