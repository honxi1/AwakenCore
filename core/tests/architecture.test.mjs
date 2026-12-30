import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readdirSync,readFileSync} from 'node:fs';

const base=new URL('../pose-solver/',import.meta.url);
const src=new URL('src/',base).href;
const read=path=>readFileSync(new URL(path,base),'utf8');

test('the engine imports only its own layers and three, with no reverse dependencies',async()=>{
  const layers={
    model:[],
    behavior:['model'],
    motion:['model','behavior','three'],
    actor:['behavior','model','motion'],
    input:['model','three'],
    output:['three'],
    performance:[],
    interaction:['model','scene','performance'],
    'three-adapter':['interaction','performance','three'],
    scene:['actor','behavior','model','performance'],
    research:['scene','performance','interaction','model'],
    'index.mjs':['actor','output','model','input','scene'],
    'protocol.mjs':['index.mjs','input'],
  };
  const edges=new Map();
  const hook=registerHooks({
    resolve(specifier,context,next){
      const result=next(specifier,context);
      if(!context.parentURL?.startsWith(src))return result;
      const from=context.parentURL.slice(src.length);
      const to=result.url.startsWith(src)?result.url.slice(src.length):specifier;
      const layer=from.split('/')[0], other=to.split('/')[0];
      assert.ok(result.url.startsWith(src)||specifier==='three',from+' imports '+specifier);
      assert.ok(layer===other||layers[layer]?.includes(other),from+' -> '+to);
      if(!edges.has(from))edges.set(from,new Set());
      if(other!=='three')edges.get(from).add(to);
      return result;
    }
  });
  try{
    await import('../pose-solver/src/protocol.mjs');
    await import('../pose-solver/src/index.mjs');
    await import('../pose-solver/src/scene/index.mjs');
    await import('../pose-solver/src/performance/index.mjs');
    await import('../pose-solver/src/interaction/public.mjs');
    await import('../pose-solver/src/three-adapter/index.mjs');
    await import('../pose-solver/src/research/index.mjs');
  }finally{hook.deregister();}

  const seen=new Set();
  function visit(file,stack=[]){
    assert.ok(!stack.includes(file),'cycle: '+[...stack,file].join(' -> '));
    if(seen.has(file))return;
    seen.add(file);
    for(const child of edges.get(file)??[])visit(child,[...stack,file]);
  }
  visit('protocol.mjs');
  // Only the original opt-in contact channel belongs to the scene graph.
  // The complete performance stack is a separate entry in the same package.
  assert.deepEqual([...seen].filter(f=>f.startsWith('performance/')),['performance/director.mjs']);
  visit('performance/index.mjs');
  visit('interaction/public.mjs');
  visit('three-adapter/index.mjs');
  assert.ok(![...seen].some(f=>f.startsWith('research/')));
  visit('research/index.mjs');
  const modules=readdirSync(new URL(src),{recursive:true}).filter(f=>f.endsWith('.mjs'));
  assert.deepEqual(seen,new Set(modules.map(f=>f.replaceAll('\\','/'))));
});

test('SDK headers, lockfile and download instructions agree on the release version',()=>{
  const pkg=JSON.parse(read('package.json')), lock=JSON.parse(read('package-lock.json'));
  assert.equal(pkg.version,lock.version);
  assert.equal(pkg.version,lock.packages[''].version);
  assert.equal(pkg.version,read('../sdk/awaken.h').match(/#define AC_SDK_VERSION "([^"]+)"/)[1]);
  assert.equal(pkg.version,read('../sdk/performance/awaken_performance.h').match(/#define AP_SDK_VERSION "([^"]+)"/)[1]);
  assert.equal(pkg.dependencies.three,lock.packages['node_modules/three'].version);
  for(const path of ['../../README.md','../README.md','../sdk/README.md',
      '../sdk/performance/README.md','../sdk/THIRD_PARTY_NOTICES.md']){
    assert.equal(read(path).match(/\b\d+\.\d+\.\d+(?:-dev\.\d+)?\b/)?.[0],pkg.version,path);
  }
  const home=read('../../README.md');
  for(const module of ['AwakenCore','AwakenPerformance']){
    const archive=module+'-'+pkg.version+'-win-x64-sdk.zip';
    assert.ok(home.includes(archive),archive);
  }
});

test('the standalone solver keeps its licenses and attribution without repository fixtures',()=>{
  const pkg=JSON.parse(read('package.json')), lock=JSON.parse(read('package-lock.json'));
  assert.equal(pkg.license,'AGPL-3.0-only');
  assert.equal(lock.packages[''].license,pkg.license);
  assert.equal(pkg.private,true);
  assert.equal(lock.packages['node_modules/three'].license,'MIT');
  for(const entry of ['src','bin','licenses','NOTICE.md','LICENSE'])assert.ok(pkg.files.includes(entry));
  assert.ok(!pkg.files.includes('test'));
  const agpl=read('../licenses/Endfield-Poser-AGPL-3.0.txt');
  assert.equal(read('LICENSE'),agpl);
  assert.equal(read('../../LICENSE').replaceAll('\r\n','\n'),agpl);
  for(const name of ['npc-runtime-MIT.txt','three-0.180.0-MIT.txt']){
    assert.equal(read('licenses/'+name),read('../licenses/'+name));
    assert.ok(read('NOTICE.md').includes('licenses/'+name));
  }
  for(const text of ['AGPL-3.0-only','CMU','src/three-adapter/MOTION_NOTICES.md']){
    assert.ok(read('NOTICE.md').includes(text));
  }
});

test('the SDK scope keeps the 11 MIT sources separate from runtime and historical code',()=>{
  const scope=read('../LICENSE');
  assert.ok(scope.includes('AGPL-3.0-only'));
  const sdk=scope.split('Source tree\n')[1].split('Corresponding files')[0];
  const paths=sdk.trim().split('\n').map(s=>s.trim());
  assert.deepEqual(paths.sort(),[
    'sdk/awaken.h','sdk/example.c','sdk/README.md','sdk/performance/awaken_performance.h',
    'sdk/performance/AwakenPerformance.cs','sdk/performance/example.c','sdk/performance/README.md',
    'docs/grab-v1.md','docs/performance.md','examples/performance/frame.mjs','examples/interaction.mjs'
  ].sort());
  for(const path of paths)assert.ok(read('../'+path).includes('MIT'),path);
  for(const path of ['shared/hand-tween.mjs','pose-solver/src/scene/demo.mjs','pose-solver/src/motion/fall-reference.mjs']){
    assert.ok(scope.includes(path));
  }
});
