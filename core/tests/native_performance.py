# SPDX-FileCopyrightText: 2026 honxi1
# SPDX-License-Identifier: AGPL-3.0-only
# Modified 2026-12-26 to compare neutral contacts and legacy v1 inputs.

"""Run against a built AwakenPerformance.dll and compare to the public JS API."""
import ctypes as c
import json
import math
from pathlib import Path
import subprocess
import sys
import unittest


ROOT = Path(__file__).resolve().parents[1]
DLL = c.CDLL(str(Path(sys.argv.pop(1)).resolve()))
create, step, destroy = DLL.ap_create, DLL.ap_step, DLL.ap_destroy
create.argtypes = [c.c_uint32]
create.restype = c.c_void_p
step.argtypes = [c.c_void_p, c.c_char_p, c.c_uint32, c.POINTER(c.c_void_p), c.POINTER(c.c_uint32)]
step.restype = c.c_int32
destroy.argtypes = [c.c_void_p]
destroy.restype = None

LIMIT = 65536
RESET = b'{"v":1,"op":"reset"}'
OK = {'v': 1, 'ok': True}
INVALID = {'v': 1, 'error': 'invalid_request'}


class NativeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Record requests and expected poses from an independent Node runtime.
        script = """
        import {createPerformance} from './pose-solver/src/performance/index.mjs';
        import {standingFrame} from './examples/performance/frame.mjs';
        const touched=createPerformance(), neutral=createPerformance();
        for(let i=0;i<=30;i++){
          const request={v:1,op:'step',dt:1/60,frame:standingFrame(.1+i/60)};
          const tap=i?request:{...request,interaction:{tap:{part:'hips',zone:'waist',since:100}}};
          console.log(JSON.stringify({tap,request,active:touched(tap),idle:neutral(request)}));
        }"""
        data = subprocess.check_output(['node', '--input-type=module', '-e', script], cwd=ROOT)
        cls.trace = [json.loads(line) for line in data.splitlines()]

    def session(self):
        handle = create(1)
        self.assertTrue(handle)
        self.addCleanup(destroy, handle)
        return handle

    def test_replay_seed(self):
        actor = self.session()
        for seed in (0, 173, 4294967295):
            self.assertEqual(self.send(actor, dict(v=1, op='reset', seed=seed)), OK)
        for seed in (-1, 4294967296, 1.2, '173', None):
            self.assertEqual(self.send(actor, dict(v=1, op='reset', seed=seed)), INVALID)

    def send(self, handle, raw, expected=0):
        if isinstance(raw, dict):
            raw = json.dumps(raw, separators=(',', ':')).encode()
        ptr, size = c.c_void_p(1), c.c_uint32(42)
        rc = step(handle, raw, len(raw) if raw else 0, ptr, size)
        self.assertEqual(rc, expected)
        if expected:
            self.assertFalse(ptr.value)
            self.assertEqual(size.value, 0)
            return None
        self.assertTrue(ptr.value)
        self.assertTrue(0 < size.value <= 1024*1024)
        return json.loads(c.string_at(ptr, size.value))

    def equivalent(self, actual, expected):
        if isinstance(expected, dict):
            self.assertEqual(actual.keys(), expected.keys())
            for key in expected:
                self.equivalent(actual[key], expected[key])
        elif isinstance(expected, list):
            self.assertEqual(len(actual), len(expected))
            for a, b in zip(actual, expected):
                self.equivalent(a, b)
        elif type(expected) in (int, float):
            self.assertTrue(math.isclose(actual, expected, rel_tol=1e-8, abs_tol=1e-8), (actual, expected))
        else:
            self.assertEqual(actual, expected)

    def test_c_arguments(self):
        self.assertFalse(create(0))
        self.assertFalse(create(2))
        destroy(None)
        h = self.session()
        self.send(None, RESET, -1)
        for raw in [None, b'', RESET + b'\0', b'[]', b'false', b'{"bad":"\xff"}', b'{}{}',
                    b'{', b'\x00', b' ' * (LIMIT+1)]:
            self.send(h, raw, -1)
        ptr, size = c.c_void_p(1), c.c_uint32(42)
        self.assertEqual(step(h, RESET, len(RESET), ptr, None), -1)
        self.assertFalse(ptr.value)
        self.assertEqual(step(h, RESET, len(RESET), None, size), -1)
        self.assertEqual(size.value, 0)
        # There is a non-NUL byte directly after the specified input slice.
        self.assertEqual(step(h, RESET + b'x', len(RESET), ptr, size), 0)
        self.assertEqual(json.loads(c.string_at(ptr, size.value)), OK)
        self.assertEqual(self.send(h, RESET.ljust(LIMIT)), OK)

    def test_invalid_request_can_recover(self):
        h = self.session()
        for request in [{}, {'v': 2, 'op': 'reset'}, {'v': 1, 'op': 'step', 'dt': .01}]:
            self.assertEqual(self.send(h, request), INVALID)
        self.assertEqual(self.send(h, RESET), OK)
        self.assertEqual(self.send(h, self.trace[0]['tap'])['cue'], 'touch-waist')

    def test_touch_follow_through_is_local_and_matches_js(self):
        a, b = self.session(), self.session()
        reacted = False
        for i, row in enumerate(self.trace):
            active = self.send(a, row['tap'])
            if i == 3:
                # Bad transport and bad protocol data must not spend a tick.
                self.send(a, b'{', -1)
                self.assertEqual(self.send(a, {}), INVALID)
            idle = self.send(b, row['request'])
            self.equivalent(active, row['active'])
            self.equivalent(idle, row['idle'])
            if not i:
                self.assertEqual(active['cue'], 'touch-waist')
                self.assertFalse(idle.get('cue'))
            elif active['weights'] != idle['weights'] and active['pose'] != idle['pose']:
                reacted = True
        self.assertTrue(reacted, 'No visible follow-through after releasing the waist')
        self.assertEqual(self.send(a, RESET), OK)
        self.equivalent(self.send(a, self.trace[0]['request']), self.trace[0]['idle'])

    def test_eye_pixels_and_surface_strokes_match_js(self):
        # Use the same serialized head-hover and stroke fixtures exercised by
        # performance-caress.test.mjs. Compare every output field, including
        # finger factors and mood memory, across independent player resets.
        script = """
        import {createPerformance} from './pose-solver/src/performance/index.mjs';
        import {hoverHead,legacyStroke,stroke,zones} from './pose-solver/test/performance-inputs.mjs';
        const cases = [
          ...['idle','locked','suspended'].map(state=>[state,n=>hoverHead(n,state)]),
          ...Object.keys(zones).map(zone=>[zone,n=>stroke(n,zone)])
        ];
        for(const zone of ['chest','lips'])for(const style of ['warm','cover']){
          cases.push([zone+'-'+style,n=>legacyStroke(n,zone,style)]);
          cases.push(['hold-'+zone+'-'+style,n=>{
            const r=legacyStroke(n,zone,style);
            r.interaction.press={part:zones[zone],zone,since:0};
            if(n===16)r.events=[{type:'cancel'}];
            return r;
          }]);
        }
        for(const [name,request] of cases){
          const run=createPerformance();
          for(let n=0;n<18;n++){
            const input=request(n);
            console.log(JSON.stringify({name,n,input,output:run(input)}));
          }
        }"""
        data = subprocess.check_output(['node', '--input-type=module', '-e', script], cwd=ROOT)
        h = self.session()
        seen = set()
        for line in data.splitlines():
            row = json.loads(line)
            with self.subTest(case=row['name'], frame=row['n']):
                if row['n'] == 0:
                    self.assertEqual(self.send(h, RESET), OK)
                    seen.add(row['name'])
                actual = self.send(h, row['input'])
                self.assertNotIn('error', actual)
                self.equivalent(actual, row['output'])
                name = row['name']
                if name.startswith(('chest', 'lips', 'hold-')):
                    self.assertNotIn('chestOffset', actual['status'])
                    self.assertEqual(actual['status']['blush'], 0)
                    self.assertEqual(actual['status']['mood']['relax'], 0)
                    guard = name.startswith('hold-chest-') and row['n'] == 4
                    self.assertEqual(actual['cue'], 'touch-cover' if guard else None)
                elif row['n'] == 17:
                    if name in ('idle', 'locked', 'suspended'):
                        self.assertGreater(actual['pose']['gaze']['x'], 0)
                    else:
                        self.assertGreater(actual['status']['mood']['relax'], 0)
        self.assertEqual(len(seen), 30)


if __name__ == '__main__':
    unittest.main()
