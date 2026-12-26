import {pipeline} from 'node:stream/promises';
import {createSession} from '../src/protocol.mjs';

const session = createSession({
  legacyHello:process.argv.includes('--legacy-hello'),
});

async function* replies(input) {
  yield JSON.stringify(session.hello())+'\n';
  // Bound the input before decoding or parsing, even when no newline arrives.
  const line = Buffer.alloc(64*1024);
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let size = 0;
  for await (const chunk of input) {
    for (let start=0; start<chunk.length;) {
      const lf = chunk.indexOf(10,start);
      const end = lf < 0 ? chunk.length : lf;
      if (size+end-start > line.length) throw new Error('line_too_long');
      size += chunk.copy(line,size,start,end);
      if (lf < 0) break;
      const packet = JSON.parse(decoder.decode(line.subarray(0,size)));
      const pose = session.handle(packet);
      if (pose) yield JSON.stringify(pose)+'\n';
      size = 0;
      start = lf+1;
    }
  }
  if (size) throw new Error('truncated_tick');
}

try {
  await pipeline(process.stdin,replies,process.stdout);
} catch {
  // Never echo untrusted input or diagnostics onto the pose stream.
  process.stderr.write('Local solver stopped on invalid input or a broken pipe.\n');
  process.exitCode = 1;
} finally {
  session.close();
}
