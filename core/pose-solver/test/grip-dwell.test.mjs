import test from 'node:test';
import assert from 'node:assert/strict';
import {createSolver} from '../src/index.mjs';

// Millisecond inputs, with independent capture and host clocks.
function dwell({capture=0,host=0,times=[0,200,400,599,600],gap,origin=0,mm=0}={}) {
  const solver=createSolver();
  try {
    return times.map((ms,i)=>{
      const move=i>0;
      const offset=move ? (typeof mm==='function'?mm(ms):mm) : 0;
      const event={id:1,seq:i+1,phase:move?'move':'start',bone:'leftHand',
        t:(capture+ms)/1000,target:[(origin+offset)/1000,0,0]};
      const t=(host+(gap && i===1 ? gap : ms))/1000;
      const f=solver.step({t,events:[event]});
      assert.equal(f.held,'leftHand');
      return f.rigid;
    });
  } finally {
    solver.close();
  }
}

test('exactly 250 ms between fresh packets is continuous on either clock',()=>{
  for(const gap of [249,250,250.000001,251]) {
    const expected=[false,false,false,false,gap<=250];
    assert.deepEqual(dwell({capture:300,times:[0,gap,400,599,600]}),expected);
    assert.deepEqual(dwell({host:300,gap}),expected);
  }
});

test('600 ms dwell opens on the same packet with relative or absolute timestamps',()=>{
  for(const capture of [0,8388607406,1735689600000])
    assert.deepEqual(dwell({capture,host:capture}),[false,false,false,false,true]);
});

test('an absolute clock still distinguishes one tick beyond the gap or before the deadline',()=>{
  const epoch=1735689600000;
  const sample=times=>dwell({capture:epoch,host:epoch,times});
  assert.deepEqual(sample([0,250.00025,400,599,600]),[false,false,false,false,false]);
  assert.deepEqual(sample([0,200,400,599.99975,600]),[false,false,false,false,true]);
  // The second packet lands exactly where the clock spacing doubles.
  const start=2**31*1000-250.00025;
  assert.deepEqual(dwell({capture:start,host:start,times:[0,250.00025,400,599,600]}),
    [false,false,false,false,false]);
});

test('45 mm stays inside dwell on either side of a translated origin',()=>{
  for(const sign of [-1,1]) for(const mm of [44.999,45,45.001])
    assert.deepEqual(dwell({origin:sign*500,mm:sign*mm}),[false,false,false,false,mm<=45]);
});

test('returning after an ordinary drag and a pause cannot rearm auto lift',()=>{
  const times=[0,100,200,300,400,600,800,1000];
  const flags=dwell({times,mm:t=>t<=200?80:0});
  assert.ok(flags.every(rigid=>!rigid));
});
