// SPDX-License-Identifier: AGPL-3.0-only
// Intentionally independent of the app, Three, the VRM, and WebGL 2.
const run=document.getElementById('run'),result=document.getElementById('result');
const gl=document.querySelector('canvas').getContext('webgl',{
  xrCompatible:true,alpha:false,depth:false,antialias:false
});

function makeCard(){
  const program=gl.createProgram();
  function shader(type,source){
    const s=gl.createShader(type);
    gl.shaderSource(s,source);gl.compileShader(s);
    gl.attachShader(program,s);gl.deleteShader(s);
  }
  shader(gl.VERTEX_SHADER,'attribute vec2 p; varying mediump float y; void main(){y=p.y;gl_Position=vec4(p,0.,1.);}');
  shader(gl.FRAGMENT_SHADER,`precision mediump float; varying mediump float y;
    void main(){gl_FragColor=abs(y)<.05?vec4(1.,.64,.31,1.):vec4(.08,.52,.51,1.);}`);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('无法绘制色带');
  gl.useProgram(program);
  const buffer=gl.createBuffer(),loc=gl.getAttribLocation(program,'p');
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
  return ()=>{gl.useProgram(null);gl.deleteBuffer(buffer);gl.deleteProgram(program);};
}

async function test(){
  run.disabled=true;
  result.textContent='正在连接头显…';
  let session,layer,dispose,timeout,first,frames=0,eyes=0,sample='未测',reason='',ended=false,ending=false;
  const finish=()=>{
    if(ended)return;
    ended=true;clearTimeout(timeout);dispose?.();
    const size=layer?layer.framebufferWidth+'×'+layer.framebufferHeight:'';
    result.textContent=[reason||'测试结束',size,eyes+' 眼',frames+' 帧','橙色采样 '+sample].filter(Boolean).join(' · ');
    run.disabled=false;run.textContent='再测一次';
  };
  const stop=message=>{
    if(ending||ended)return;
    ending=true;reason=message;
    if(!session){finish();return;}
    session.end().catch(()=>{if(!ended)result.textContent='请用头显系统菜单退出测试。';});
  };
  try{
    session=await navigator.xr.requestSession('immersive-vr');
    session.addEventListener('end',finish,{once:true});
    timeout=setTimeout(()=>stop(frames?'测试结束':'未收到可绘制的画面'),8000);
    if(!gl.getContextAttributes()?.xrCompatible&&gl.makeXRCompatible)await gl.makeXRCompatible();
    if(ending||ended)return;
    layer=new XRWebGLLayer(session,gl,{alpha:false,antialias:false,depth:false,stencil:false});
    session.updateRenderState({baseLayer:layer});
    const ref=await session.requestReferenceSpace('local');
    if(ending||ended)return;
    dispose=makeCard();
    function draw(now,frame){
      if(ended||ending)return;
      try{
        const pose=frame.getViewerPose(ref);
        if(pose?.views.length){
          first??=now;
          if(now-first>=5000){stop('测试结束');return;}
          eyes=pose.views.length;
          const fb=layer.framebuffer;
          if(!fb)throw Error('无显示缓冲区');
          gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
          if(!frames&&gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('显示缓冲区未就绪');
          gl.clearColor(.08,.52,.51,1);gl.clear(gl.COLOR_BUFFER_BIT);
          let orange=0,readable=true;
          for(const view of pose.views){
            const p=layer.getViewport(view);
            if(!p?.width||!p.height)throw Error('无有效眼区');
            gl.viewport(p.x,p.y,p.width,p.height);
            gl.drawArrays(gl.TRIANGLES,0,3);
            if(!frames){
              const code=gl.getError();
              if(code!==gl.NO_ERROR)throw Error('GL 0x'+code.toString(16));
              const b=new Uint8Array(4);
              try{
                gl.readPixels(p.x+(p.width>>1),p.y+(p.height>>1),1,1,gl.RGBA,gl.UNSIGNED_BYTE,b);
                if(gl.getError()!==gl.NO_ERROR)readable=false;
                if(b[0]>195&&b[1]>95&&b[1]<215&&b[2]<145)orange++;
              }catch{readable=false;}
            }
          }
          if(!frames)sample=readable?orange+'/'+eyes:'不可读';
          gl.flush();
          frames++;
        }
        session.requestAnimationFrame(draw);
      }catch(e){stop(e.message||e.name);}
    }
    session.requestAnimationFrame(draw);
  }catch(e){stop(e.name==='NotAllowedError'?'未获准进入 VR':e.message||e.name);}
}

run.onclick=test;
if(!gl||!navigator.xr||typeof XRWebGLLayer!=='function'){
  result.textContent='此浏览器未提供 VR 显示功能。请用头显浏览器打开本页。';
}else{
  navigator.xr.isSessionSupported('immersive-vr').then(ok=>{
    run.disabled=!ok;
    result.textContent=ok?'可以开始测试。':'未检测到可用的 VR 头显。';
  }).catch(()=>{result.textContent='无法检测头显，请检查浏览器的 VR 权限。';});
}
