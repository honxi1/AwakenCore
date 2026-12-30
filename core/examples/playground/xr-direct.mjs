// SPDX-License-Identifier: AGPL-3.0-only
import * as T from 'three';

// Some headset browsers identify themselves as desktop browsers. The home
// page and timed preview must choose the same XR path regardless of UA.
export function xrProfile(search,hasXR){
  const params=new URLSearchParams(search),mode=params.get('xr');
  const trial=mode==='try',legacy=mode==='legacy';
  const direct=hasXR&&mode!=='standard'&&!legacy;
  // Keep the original timed-test URL available as a low-load baseline.
  const smooth=direct&&mode!=='compat'&&(trial?params.get('aa')==='1':params.get('aa')!=='0');
  return {direct,trial,smooth,compatibility:legacy||direct};
}

// Select the compact, XR-compatible canvas before any model textures are
// uploaded. Keep ordinary desktop AA when a PC has WebXR but no headset.
export async function compactCanvas(profile,xr,userAgent){
  if(!profile.compatibility)return false;
  if(!profile.direct||profile.trial||/pico|vrbrowser|quest|android|wolvic|\bvr\b/i.test(userAgent))return true;
  let timer;
  try{
    // A slow headset service must not hold up normal mouse interaction.
    return await Promise.race([xr.isSessionSupported('immersive-vr'),
      new Promise(resolve=>{timer=setTimeout(()=>resolve(false),600);})]);
  }catch{return false;}
  finally{clearTimeout(timer);}
}

// MToon draws outlines as tiny, expanded back faces. On a headset the
// original 0.75 mm width can project to less than half a pixel. Give those
// existing lines a small, bounded floor, shared between eyes. Do not add
// outlines to hair or change the original width when seen up close.
function avatarEdges(subject,multisampled){
  const materials=new Set(),outlines=[],masked=[];
  subject.group.traverse(node=>{
    if(node.isMesh)for(const m of [node.material].flat())if(m?.isMToonMaterial)materials.add(m);
  });
  for(const m of materials){
    if(m.isOutline&&m.outlineWidthMode==='worldCoordinates'&&m.outlineWidthFactor>0){
      outlines.push([m,m.outlineWidthFactor]);
    }
    // Smooth texture cutouts (hair and fabric) only on actual multisample
    // targets. A single-sample surface cannot use coverage for transparency.
    if(multisampled&&m.alphaTest>0&&m.map&&!m.transparent&&!m.alphaToCoverage){
      masked.push(m);m.alphaToCoverage=true;m.needsUpdate=true;
    }
  }
  const center=new T.Vector3(),inverse=new T.Matrix4();
  return {
    update(rig,views,ports){
      if(!outlines.length)return;
      const chest=subject.point('chest');
      if(!chest)return;
      center.fromArray(chest).applyMatrix4(inverse.copy(rig.matrixWorld).invert());
      let units=0;
      for(let i=0;i<views.length;i++){
        const m=views[i].transform.matrix;
        const depth=(m[12]-center.x)*m[8]+(m[13]-center.y)*m[9]+(m[14]-center.z)*m[10];
        const pixels=ports[i].height*Math.abs(views[i].projectionMatrix[5]);
        if(pixels>0)units=Math.max(units,2*depth/pixels);
      }
      const minimum=units*(multisampled ? .85 : 1.1);
      for(const [m,width] of outlines){
        m.outlineWidthFactor=T.MathUtils.clamp(minimum,width,width*2.4);
        m.uniformsNeedUpdate=true;
      }
    },
    restore(){
      for(const [m,width] of outlines){m.outlineWidthFactor=width;m.uniformsNeedUpdate=true;}
      for(const m of masked){m.alphaToCoverage=false;m.needsUpdate=true;}
    }
  };
}

// When the XR runtime only offers one sample, soften high contrast edges
// using the four neighbouring pixels. The copy stays on the GPU. Keep each
// view separate so the outer edge of one eye never samples the other eye.
function edgeFilter(renderer,ports){
  const width=Math.min(...ports.map(p=>p.width)),height=Math.min(...ports.map(p=>p.height));
  const texture=new T.FramebufferTexture(width,height),origin=new T.Vector2();
  const material=new T.ShaderMaterial({
    depthTest:false,depthWrite:false,toneMapped:false,
    uniforms:{source:{value:texture},stepUV:{value:new T.Vector2(1/width,1/height)}},
    vertexShader:`varying vec2 at;
      void main(){ at=uv; gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader:`varying vec2 at;
      uniform sampler2D source;
      uniform vec2 stepUV;
      float luma(vec3 c){return dot(c,vec3(.21,.72,.07));}
      void main(){
        vec3 c=texture2D(source,at).rgb;
        vec3 l=texture2D(source,at-stepUV*vec2(1.,0.)).rgb;
        vec3 r=texture2D(source,at+stepUV*vec2(1.,0.)).rgb;
        vec3 b=texture2D(source,at-stepUV*vec2(0.,1.)).rgb;
        vec3 t=texture2D(source,at+stepUV*vec2(0.,1.)).rgb;
        float hi=max(luma(c),max(max(luma(l),luma(r)),max(luma(b),luma(t))));
        float lo=min(luma(c),min(min(luma(l),luma(r)),min(luma(b),luma(t))));
        float edge=.55*smoothstep(.075,.22,hi-lo);
        gl_FragColor=vec4(mix(c,.25*(l+r+b+t),edge),1.);
      }`
  });
  const plane=new T.Mesh(new T.PlaneGeometry(2,2),material),camera=new T.Camera();
  plane.frustumCulled=false;
  const gl=renderer.getContext();
  return {
    apply(p,scale){
      if(p.width<width||p.height<height)return;
      // A failed WebGL copy need not throw. Check each eye before drawing:
      // otherwise the texture can still contain the previous eye or frame.
      renderer.copyFramebufferToTexture(texture,origin.set(p.x,p.y));
      const code=gl.getError();
      if(code!==gl.NO_ERROR)return code;
      renderer.setViewport(p.x/scale,p.y/scale,width/scale,height/scale);
      renderer.render(plane,camera);
      return gl.NO_ERROR;
    },
    dispose(){plane.geometry.dispose();material.dispose();texture.dispose();}
  };
}

// Use the headset's own frame callback and opaque framebuffer. Three draws
// two ordinary cameras here, without its XR manager or a canvas-sized mirror.
export function directDisplay(renderer,session,rig,{smooth=false,subject}={}){
  const gl=renderer.getContext();
  const createLayer=antialias=>new XRWebGLLayer(session,gl,{
    alpha:false,antialias,depth:true,stencil:false,ignoreDepthValues:true
  });
  let layer;
  try{layer=createLayer(smooth);}
  catch(e){
    if(!smooth||gl.isContextLost?.())throw e;
    layer=createLayer(false);
  }
  session.updateRenderState({baseLayer:layer,depthNear:.035,depthFar:48});
  const size=layer.framebufferWidth+'×'+layer.framebufferHeight;
  const previous={autoClear:renderer.autoClear,color:renderer.getClearColor(new T.Color()),
    alpha:renderer.getClearAlpha(),viewport:renderer.getViewport(new T.Vector4()),
    scissor:renderer.getScissor(new T.Vector4()),test:renderer.getScissorTest()};
  const cameras=[],matrix=new T.Matrix4(),pixel=new Uint8Array(4);
  let first,views,painted=0,sceneFrames=0,card='未测',scene='未测',error='';
  let stopped=false,edges,filter,sampling='',multisampled=false;
  renderer.setRenderTarget(null);
  renderer.autoClear=false;
  renderer.setScissorTest(false);

  function fail(reason){
    error=reason;
    throw new Error(reason);
  }
  function checkError(code){
    if(code===gl.NO_ERROR)return;
    error='GL 0x'+code.toString(16);
    if([gl.INVALID_FRAMEBUFFER_OPERATION,gl.OUT_OF_MEMORY,gl.CONTEXT_LOST_WEBGL].includes(code))fail(error);
  }
  // Read only a sample of our own sky inside the active XR frame. Some
  // runtimes cannot read an opaque surface. That must never stop rendering.
  function sample(ports,intro){
    let lit=0;
    for(const p of ports){
      try{
        pixel.fill(0);
        const y=intro?p.height>>1:Math.floor(p.height*.82);
        gl.readPixels(p.x+(p.width>>1),p.y+y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        if(gl.getError()!==gl.NO_ERROR)return '不可读';
        if(intro?pixel[0]>195&&pixel[1]>95&&pixel[2]<145:pixel[0]+pixel[1]+pixel[2]>24)lit++;
      }catch{return '不可读';}
    }
    return lit+'/'+ports.length;
  }
  function draw(world){
    const intro=!world,probe=intro?painted===0:sceneFrames===0||sceneFrames===15;
    const fb=layer.framebuffer;
    if(!fb)fail('无头显缓冲区');
    const ports=Array.from(views,v=>layer.getViewport(v));
    if(ports.some(p=>!p||!(p.width>0&&p.height>0)))fail('无有效眼区');
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    try{
      if(probe&&gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)fail('头显缓冲区未就绪');
      if(!painted){
        const samples=gl.SAMPLES!==undefined?gl.getParameter(gl.SAMPLES):0;
        multisampled=samples>1;
        sampling=multisampled?'MSAA ×'+samples:layer.antialias?'设备抗锯齿':'单采样';
        if(smooth&&subject)edges=avatarEdges(subject,multisampled);
        if(smooth&&!multisampled&&!layer.antialias&&renderer.copyFramebufferToTexture){
          filter=edgeFilter(renderer,ports);sampling='边缘平滑';
        }
      }
      // Clear once for the entire pair. A scene background or autoClear on
      // the second render would erase the first eye.
      gl.disable(gl.SCISSOR_TEST);
      gl.colorMask(true,true,true,true);
      gl.depthMask(true);
      if(intro)gl.clearColor(.08,.52,.51,1);
      else gl.clearColor(.937,.965,.929,1);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      if(intro){
        gl.enable(gl.SCISSOR_TEST);
        gl.clearColor(1,.64,.31,1);
        for(const p of ports){
          gl.scissor(p.x,p.y+Math.floor(p.height*.475),p.width,Math.max(1,Math.floor(p.height*.05)));
          gl.clear(gl.COLOR_BUFFER_BIT);
        }
        gl.disable(gl.SCISSOR_TEST);
      }else{
        rig.updateMatrixWorld(true);
        edges?.update(rig,views,ports);
        const scale=renderer.getPixelRatio();
        for(let i=0;i<ports.length;i++){
          const v=views[i],p=ports[i];
          const eye=cameras[i]??=new T.PerspectiveCamera(70,1,.035,48);
          eye.matrixAutoUpdate=false;
          eye.matrix.multiplyMatrices(rig.matrixWorld,matrix.fromArray(v.transform.matrix));
          eye.matrixWorldNeedsUpdate=true;
          eye.projectionMatrix.fromArray(v.projectionMatrix);
          eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
          // Three scales logical viewports by the desktop pixel ratio.
          renderer.setViewport(p.x/scale,p.y/scale,p.width/scale,p.height/scale);
          renderer.render(world,eye);
          if(filter){
            let code;
            try{code=filter.apply(p,scale);}catch{/* Some XR surfaces are write-only. */}
            if(code!==gl.NO_ERROR){
              filter.dispose();filter=null;sampling='单采样';
              if(code!==undefined)checkError(code);
            }
          }
        }
      }
      if(probe){
        if(gl.getParameter(gl.FRAMEBUFFER_BINDING)!==fb)fail('头显缓冲区被切换');
        checkError(gl.getError());
        // WebGL 2 cannot read an unresolved multisample framebuffer.
        if(!multisampled){
          if(intro)card=sample(ports,true);
          else scene=sample(ports,false);
        }
      }
      gl.flush();
      painted++;
      if(!intro)sceneFrames++;
    }finally{
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    }
  }
  return {
    start(animate){
      const loop=(now,frame)=>{
        if(stopped||frame.session!==session)return;
        session.requestAnimationFrame(loop);
        try{animate(now,frame);}finally{views=null;}
      };
      session.requestAnimationFrame(loop);
    },
    prepare(now,viewer){
      views=viewer.views;
      first??=now;
      // A short, stationary colour cue separates compositor startup from
      // model rendering. Never solve or dispatch gestures during the cue.
      if(now-first<650){draw(null);return false;}
      return true;
    },
    renderEyes(world){draw(world);},
    report(){
      const points=multisampled?[]:['色带 '+card,'场景亮点 '+scene];
      return [size,sampling,...points,error].filter(Boolean).join(' · ');
    },
    dispose(){
      stopped=true;
      edges?.restore();edges=null;
      filter?.dispose();filter=null;
      // The session has already ended. Its queued frames are invalidated.
      renderer.resetState();
      renderer.setRenderTarget(null);
      renderer.autoClear=previous.autoClear;
      renderer.setClearColor(previous.color,previous.alpha);
      renderer.setViewport(previous.viewport);
      renderer.setScissor(previous.scissor);
      renderer.setScissorTest(previous.test);
    }
  };
}
