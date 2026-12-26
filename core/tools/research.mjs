// Offline lab. Run from the repository root with Node.js 24.
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {datasetRows,replay} from '../pose-solver/src/research/index.mjs';
import {recordPull,evaluatePull,variants} from '../examples/research/pull-reversal.mjs';

const read=file=>readFileSync(file,'utf8');
const json=file=>JSON.parse(read(file));
const sha256=text=>createHash('sha256').update(text).digest('hex');
const version=json(new URL('../pose-solver/package.json',import.meta.url)).version;
const save=(dir,name,text)=>writeFileSync(join(dir,name),text,{encoding:'utf8',flag:'wx'});

function preview(take){
  // Compact side view in millimetres. Source traces retain the full precision.
  const joints=['hips','chest','neck','head',...['left','right'].flatMap(side=>
    ['Shoulder','Elbow','Hand','Hip','Knee','Ankle','Toe'].map(k=>side+k))];
  const xyz=point=>point.map(x=>Math.round(x*1000));
  let missed,missedAt;
  return take.ticks.map(({samples,acting,input},index)=>{
    const {pose,state,grip,tension}=samples.at(-1);
    const move=input.commands?.findLast(c=>c[0]==='move');
    if(move&&!grip){missed=xyz(move[1]);missedAt=index}
    return {points:joints.map(k=>xyz(pose[k])),state,grip:grip?xyz(grip.target):null,
      missed:missed&&index-missedAt<27?missed:undefined,
      mode:grip?.guidance.mode,tension:Math.round(tension*100),
      effort:Math.round(acting.status.effort*100),anger:Math.round(acting.status.anger*100)};
  });
}

export function demo(root='build/research'){
  mkdirSync(root,{recursive:true});
  const dir=mkdtempSync(join(root,'pull-'));
  const report=[], clips=[];
  const review={group:'pull-reversal',split:null,items:[]};
  for(const variant of variants){
    const {id,label}=variant;
    const take=recordPull(version,variant);
    const raw=JSON.stringify(take);
    const result=replay(JSON.parse(raw));
    if(!result.ok)throw new Error(JSON.stringify(result));
    const stats=evaluatePull(take);
    save(dir,id+'.json',raw);
    report.push({id,label,...stats});
    clips.push(preview(take));
    review.items.push({id,sha256:sha256(raw),decision:'pending',note:''});
  }
  save(dir,'report.json',JSON.stringify(report,null,2));
  save(dir,'review.json',JSON.stringify(review,null,2));
  const page=read(new URL('../examples/research/review.html',import.meta.url));
  const data=JSON.stringify({report,clips,review}).replaceAll('<','\\u003c');
  save(dir,'review.html',page.replace('/*RECORDINGS*/null',()=>data));
  return {dir,report};
}

export function exportReviewed(dir,file=join(dir,'review.json')){
  const {group,split,items}=json(file);
  if(group!=='pull-reversal'||!Array.isArray(items)||items.length!==variants.length||
     variants.some(({id},i)=>items[i]?.id!==id))throw new Error('Invalid review group');
  const lines=[];
  for(const {id,sha256:hash,decision,note} of items){
    if(decision==='pending'||decision==='exclude')continue;
    const raw=read(join(dir,id+'.json'));
    if(sha256(raw)!==hash)throw new Error('Recording changed since review: '+id);
    const take=JSON.parse(raw);
    if(take.scenario!==group+'/'+id||take.engine!==version)throw new Error('Unexpected scenario or engine');
    for(const row of datasetRows(take,{split,decision,note}))lines.push(JSON.stringify(row));
  }
  if(!lines.length)throw new Error('No reviewed recordings selected');
  // All variants share a split. A second export cannot overwrite the first.
  save(dir,'dataset.jsonl',lines.join('\n')+'\n');
  return join(dir,'dataset.jsonl');
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [command='demo',path,file]=process.argv.slice(2);
  try{
    if(command==='demo'){
      const {dir,report}=demo();
      console.table(report.map(({id,samples,falls,turnMs,forwardMm,wristP95mm,settleMs})=>
        ({id,samples,falls,turnMs,forwardMm,wristP95mm,settleMs})));
      console.log(resolve(dir,'review.html'));
    }else if(command==='replay'&&path){
      const result=replay(json(path));
      console.log(result);
      if(!result.ok)process.exitCode=1;
    }else if(command==='export'&&path){
      console.log(exportReviewed(path,file));
    }else throw new Error('Usage: node tools/research.mjs demo | replay <take.json> | export <directory> [review.json]');
  }catch(error){
    console.error(error.message);
    process.exitCode=1;
  }
}
