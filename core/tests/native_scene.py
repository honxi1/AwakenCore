"""Check the public scene ABI and the packaged windowless transport, using only local pipes."""
import ctypes as c
import json
import math
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest

HOST = Path(sys.argv.pop(1)).resolve()
DLL = c.CDLL(str(HOST.with_name('AwakenCore.dll')))
LIMIT = 65536
REPLY_LIMIT = 1024*1024
VERSION = json.loads((Path(__file__).resolve().parents[1]/'pose-solver/package.json').read_text(encoding='utf-8'))['version']
READY = (json.dumps(dict(type='ready', v=1, engine='AwakenCore', version=VERSION), separators=(',', ':'))+'\n').encode()
INIT = b'{"v":1,"op":"init","trial":true}'
STEP = b'{"v":1,"op":"step","dt":0.016,"commands":[]}'
INVALID = {'v':1, 'error':'invalid_request'}

create, step, destroy = DLL.ac_scene_create, DLL.ac_scene_step, DLL.ac_scene_destroy
create.argtypes = [c.c_uint32]
create.restype = c.c_void_p
step.argtypes = [c.c_void_p, c.c_char_p, c.c_uint32, c.POINTER(c.c_void_p), c.POINTER(c.c_uint32)]
step.restype = c.c_int32
destroy.argtypes = [c.c_void_p]
destroy.restype = None


class Scene(unittest.TestCase):
    def session(self):
        handle = create(1)
        self.assertTrue(handle)
        self.addCleanup(destroy,handle)
        return handle

    def request(self, handle, raw, expected=0):
        # Use an explicit length. The input need not include a trailing NUL.
        ptr = c.c_void_p(1)
        size = c.c_uint32(1)
        rc = step(handle,raw,len(raw) if raw else 0,ptr,size)
        self.assertEqual(rc,expected)
        if expected:
            self.assertFalse(ptr.value)
            self.assertEqual(size.value,0)
            return
        self.assertTrue(ptr.value)
        self.assertTrue(0<size.value<=REPLY_LIMIT)
        return json.loads(c.string_at(ptr,size.value))

    def frame(self, reply):
        self.assertEqual(reply['v'],1)
        f = reply['frame']
        self.assertEqual(len(f['pose']['hips']),3)
        self.assertTrue(all(map(math.isfinite, f['pose']['hips'])))
        self.assertTrue(math.isfinite(f['time']))
        return f

    def test_independent_vms(self):
        self.assertFalse(create(2))
        destroy(None)
        a,b = self.session(),self.session()
        self.assertEqual(self.request(a,STEP),INVALID)
        self.assertEqual(self.frame(self.request(a,INIT))['time'],0)
        self.assertEqual(self.request(b,STEP),INVALID)
        t1 = self.frame(self.request(a,STEP))['time']
        self.assertGreater(t1,0)
        self.assertEqual(self.frame(self.request(b,INIT))['time'],0)
        frame = self.frame(self.request(a,b'{"v":1,"op":"step","dt":0.016,"commands":[["grab","leftHand"]]}'))
        self.assertGreater(frame['time'],t1)
        self.assertEqual(frame['grip']['part'],'leftHand')
        other = self.frame(self.request(b,STEP))
        self.assertIsNone(other['grip'])
        self.assertEqual(other['time'],t1)

    def test_palm_support_in_packaged_vm(self):
        handle = self.session()
        init = dict(v=1, op='init', trial=True, idleSeed=42, stationaryIdle=True, hoverReach=False)
        pose = self.frame(self.request(handle, json.dumps(init).encode()))['pose']
        for i in range(1, 119):
            rise = .16*(1-math.cos(math.pi*min(1, max(0, (i-10)/56))))
            request = dict(v=1, op='step', dt=1/72, palms={}, surfaces={})
            for side in ('left','right'):
                a, b = pose[side+'Shoulder'], pose[side+'Elbow']
                point = [x+.1*(y-x) for x, y in zip(a,b)]
                point[1] += rise-.025
                request['palms'][side] = dict(point=point, back=[0,-1,0])
                request['surfaces'][side] = [
                    dict(link=k, site=side+'UpperArm', point=point, normal=[0,-1,0],
                         depth=.034, face='palm') for k in range(6)]
            f = self.frame(self.request(handle, json.dumps(request).encode()))
        self.assertGreater(f['pose']['hips'][1]-pose['hips'][1], .26)
        self.assertGreater(f['support']['load'], .95)
        self.assertEqual(set(f['support']['hands']), {'left','right'})
        self.assertIsNone(f['grip'])
        missing = {k:v for k,v in request.items() if k!='surfaces'}
        self.assertEqual(self.request(handle, json.dumps(missing).encode()), INVALID)
        # No command or contact is repeated implicitly on the next tick.
        unloaded = self.frame(self.request(handle, STEP)).get('support') or {}
        self.assertEqual(unloaded.get('load', 0), 0)
        self.assertFalse(unloaded.get('hands'))

    def test_displayed_arm_transfer_through_dll(self):
        handle = self.session()
        initial = self.frame(self.request(handle, INIT))
        def send(*commands, dt=1/60):
            packet = dict(v=1, op='step', dt=dt, commands=commands)
            return self.frame(self.request(handle, json.dumps(packet).encode()))

        # Offset the displayed rig deliberately. Only its directions should
        # cross the solver boundary, even with no simulation tick yet.
        arm = dict(shoulder=[1,1.5,.2], elbow=[1,1.75,.2], hand=[1,2,.2])
        f = send(['grab','leftHand',arm], dt=0)
        self.assertTrue(f['grip']['handoff'])
        shoulder = initial['pose']['leftShoulder']
        wrist = f['grip']['target']
        self.assertAlmostEqual(wrist[1]-shoulder[1], .54)
        self.assertAlmostEqual(wrist[0], shoulder[0])
        self.assertEqual(f['pose']['leftHand'], wrist)
        for _ in range(36):
            f = send()
        f = send(['lift','leftHand',[0,.08,0]])
        self.assertTrue(f['grip']['rigid'])
        for _ in range(45):
            f = send()
        self.assertEqual(f['steps'], initial['steps'])
        for key in ('leftAnkle','rightAnkle'):
            self.assertLess(math.dist(initial['pose'][key],f['pose'][key]),.001)
        self.assertIsNone(send(['release',False])['grip'])

    def test_two_anchors_and_release_in_packaged_vm(self):
        scene = self.session()
        self.request(scene, INIT)

        def send(*commands):
            packet = dict(v=1, op='step', dt=1/30, commands=commands)
            return self.frame(self.request(scene, json.dumps(packet).encode()))

        f = send(['pin','leftHand',[.35,2.05,0]], ['pin','rightHand',[-.35,2.05,0]])
        self.assertEqual(len(f['anchors']), 2)
        for _ in range(60):
            f = send()
        self.assertEqual(f['state'], 'suspended')
        for a in f['anchors']:
            self.assertLess(math.dist(f['pose'][a['part']], a['target']), .001)
        f = send(['pin','leftHand',[.35,2.05,0],{'rope':.4}], ['unpin','rightHand'])
        self.assertEqual(len(f['anchors']), 1)
        self.assertEqual(f['anchors'][0]['rope'], .4)
        self.assertFalse(send(['unpinAll']).get('anchors'))

    def test_wrist_handoff_in_packaged_vm(self):
        left, right = [.30,1.14,.28], [-.30,1.14,.20]
        for replace in (False, True):
            scene = self.session()
            self.request(scene, INIT)

            def send(dt, *commands):
                packet = dict(v=1, op='step', dt=dt, commands=commands, capture=True)
                return self.request(scene, json.dumps(packet).encode())

            for _ in range(9):
                send(.1, ['pin','leftHand',left])
            commands = [['unpinAll']] if replace else []
            commands.append(['pin','rightHand',right])
            handoff = send(1/60, *commands)
            if not replace:
                self.assertEqual(len(handoff['samples']), 2)
                for sample in handoff['samples']:
                    self.assertLess(math.dist(sample['pose']['leftHand'], left), .001)
            for _ in range(10):
                f = self.frame(send(.1))
                expected = {'rightHand'} if replace else {'leftHand','rightHand'}
                self.assertEqual({a['part'] for a in f.get('anchors', [])}, expected)
            self.assertLess(math.dist(f['pose']['rightHand'], right), .001)

    def test_calibrated_wrist_frame_survives_handoff_only(self):
        scene = self.session()
        self.request(scene, INIT)
        offset = [-.08,.096,.011]
        left, right = [.30,1.14,.28], [-.30,1.14,.20]

        def send(*commands):
            packet = dict(v=1, op='step', dt=1/60, commands=commands, capture=True)
            return self.request(scene, json.dumps(packet).encode())

        send(['grab','leftHand'], ['lift','leftHand',offset])
        send(['pin','leftHand',left])
        send(['grab','rightHand'], ['lift','rightHand',offset], ['move',right])
        for commands in ([['pin','rightHand',right]], [['unpin','leftHand']]):
            reply = send(*commands)
            self.assertEqual(len(reply['samples']), 2)
            for f in [self.frame(reply), *reply['samples']]:
                self.assertEqual(f['pose']['rigid'].get('offset'), offset)
        fresh = self.frame(send(['unpinAll'], ['pin','leftHand',left]))
        self.assertNotIn('offset', fresh['pose']['rigid'])

    def test_raw_pair_preserves_world_space_targets(self):
        scene = self.session()
        self.request(scene, INIT)
        def send(*commands):
            packet = dict(v=1, op='step', dt=1/60, commands=commands, capture=True)
            return self.request(scene, json.dumps(packet).encode())

        left, right = [.32, 2, 0], [-.32, 2, 0]
        offset = [-.08,.096,.011]
        send(['grab','leftHand'], ['lift','leftHand',offset], ['pin','leftHand',left])
        send(['grab','rightHand'], ['move',right])
        both = send(['pin','rightHand',right])
        for f in [self.frame(both), *both['samples']]:
            self.assertNotIn('offset', f['pose']['rigid'])
        self.assertEqual(self.frame(send(['unpin','rightHand']))['pose']['rigid']['offset'], offset)

    def test_last_pin_does_not_report_landing_during_an_active_pull(self):
        scene = self.session()
        self.request(scene, INIT)

        def send(*commands):
            packet = dict(v=1, op='step', dt=1/30, commands=commands)
            return self.frame(self.request(scene, json.dumps(packet).encode()))

        send(['pin','leftHand',[.24,1.98,.05]])
        for _ in range(30):
            send()
        send(['grab','rightHand'])
        f = send(['unpinAll'])
        self.assertFalse(f.get('anchors'))
        self.assertEqual(f['grip']['part'], 'rightHand')
        self.assertIn(f['state'], ('locked', 'suspended'))
        self.assertIsNone(send(['release',False])['grip'])

    def test_paired_ankles_sweep_without_skipping_in_packaged_vm(self):
        scene = self.session()
        pose = self.frame(self.request(scene, INIT))['pose']
        parts = ('leftAnkle', 'rightAnkle')
        goals = {part: [pose[part][0],pose[part][1]+.9,pose[part][2]] for part in parts}
        commands = [['pin',part,goals[part]] for part in parts]
        packet = dict(v=1, op='step', dt=1/30, commands=commands, capture=True)
        for _ in range(12):
            reply = self.request(scene, json.dumps(packet).encode())
            self.assertEqual(len(reply['samples']), 4)
            for sample in reply['samples']:
                for part in parts:
                    self.assertLess(math.dist(pose[part], sample['pose'][part]), .055)
                pose = sample['pose']
        for part in parts:
            self.assertLess(math.dist(pose[part], goals[part]), .001)

    def test_pin_is_sampled_at_physics_rate_in_the_packaged_vm(self):
        scene = self.session()
        self.request(scene, INIT)

        def send(dt, *commands):
            packet = dict(v=1, op='step', dt=dt, commands=commands, capture=True)
            return self.request(scene, json.dumps(packet).encode())

        initial = send(0, ['grab','leftKnee'], ['lift','leftKnee',[0,0,0]])
        x,y,z = initial['frame']['grip']['target']
        samples = send(1/30, ['move',[x,y+.02,z]])['samples']
        self.assertEqual(len(samples), 4)
        for i, sample in enumerate(samples, 1):
            self.assertAlmostEqual(sample['grip']['target'][1], y+.005*i)
            self.assertTrue(sample['grip']['rigid'])

    def test_sampled_hand_lead_and_stop_in_packaged_vm(self):
        handle = self.session()
        self.request(handle, INIT)

        def tick(*commands):
            packet = dict(v=1, op='step', dt=.1, observer=[0,1.2,3],
                          commands=commands, capture=True)
            return self.request(handle, json.dumps(packet).encode())

        tick(['offer','leftHand'])
        for _ in range(12):
            tick()
        x,y,z = tick(['grab','leftHand'])['frame']['grip']['target']
        for i in range(1,21):
            reply = tick(['move',[x,y,z+.015*i]])
            self.assertEqual(len(reply['samples']),12)
            for j,sample in enumerate(reply['samples'],1):
                expected = z+.015*(i-1+j/12)
                self.assertAlmostEqual(sample['grip']['target'][2],expected)
        stop = reply['frame']
        self.assertEqual(stop['grip']['guidance']['mode'],'together')
        for _ in range(30):
            frame = tick()['frame']
            self.assertEqual(frame['grip']['part'],'leftHand')
            self.assertLess(frame['position'][2]-stop['position'][2],.09)
        self.assertEqual(frame['state'],'hold')
        self.assertEqual(frame['grip']['guidance']['mode'],'hold')

    def test_fixed_view_reorientation(self):
        handle = self.session()
        self.request(handle, INIT)
        cmd = b'{"op":"step","v":1,"dt":0.05,"restYaw":1.57,"observer":[3.6,1.6,0]}'
        rows = [self.request(handle, cmd) for _ in range(60)]
        self.assertTrue(any(r['turning'] for r in rows))
        self.assertGreater(rows[8]['frame']['pose']['headYaw'], .3)
        self.assertAlmostEqual(rows[8]['frame']['pose']['yaw'], 0)
        self.assertEqual(rows[-1]['frame']['steps'], 3)
        self.assertFalse(rows[-1]['turning'])
        self.assertLess(abs(rows[-1]['frame']['pose']['yaw']-1.57), .29)

    def test_contact_performance_survives_the_packaged_boundary(self):
        handle = self.session()
        init = b'{"op":"init","v":1,"trial":true,"performance":true}'
        self.assertIsNone(self.request(handle, init)['performance'])
        def contact(kind, x):
            return dict(type=kind, zone='cheek', side=-1, delta=[x, 0, 0])
        def send(events, commands=()):
            req = dict(v=1, op='step', dt=0.05, performance=dict(events=events), commands=commands)
            return self.request(handle, json.dumps(req).encode())
        self.assertEqual(send([contact('down', 0), contact('move', 101)]), INVALID)
        pull = send([contact('down', 0), contact('move', -.08)])
        self.assertEqual(pull['performance']['phase'], 'pull')
        self.assertIsNone(pull['frame']['grip'])
        send([contact('up', 0)])
        trace = [send([])['performance'] for _ in range(18)]
        self.assertEqual(trace[-1]['phase'], 'rub')
        self.assertEqual(trace[-1]['side'], -1)
        self.assertGreater(trace[-1]['reach'], .95)
        self.assertIsNone(send([], [['grab','rightHand']])['performance'])
        self.assertIsNone(send([], [['release',False]])['performance'])
        self.assertNotIn('performance', self.request(handle, INIT))

    def test_foreign_binding_cannot_swap_live_actor_and_scene_handles(self):
        # These two C pointer types both arrive as void* in a dynamic binding.
        actor_create, actor_destroy = DLL.ac_create, DLL.ac_destroy
        actor_create.argtypes = [c.c_uint32, c.c_void_p]
        actor_create.restype = c.c_void_p
        actor_destroy.argtypes = [c.c_void_p]
        actor_destroy.restype = None
        name = DLL.ac_bone_name
        name.argtypes = [c.c_void_p, c.c_int32]
        name.restype = c.c_char_p
        actor, scene = actor_create(1,None), self.session()
        self.assertTrue(actor)
        self.addCleanup(actor_destroy,actor)
        first = name(actor,0)
        self.assertTrue(first)
        self.frame(self.request(scene,INIT))
        self.request(actor,INIT,-1)
        self.assertIsNone(name(scene,0))
        destroy(actor)
        actor_destroy(scene)
        self.assertEqual(name(actor,0),first)
        self.assertGreater(self.frame(self.request(scene,STEP))['time'],0)

    def test_scene_envelope(self):
        scene = self.session()
        self.request(None,INIT,-1)
        self.assertEqual(step(scene,INIT,len(INIT),None,None),-1)
        for data in (None,b'',b' ',b'[]',b'null',b'false',b'"hi"',b'{}{}',
                     b'{}\0',b'{}\0{}',b'{\r}',b'{\n}',b'{"v":1,"op":"\xff"}',
                     b'{},"cursor":{}',b'{"a":0,}',INIT.ljust(LIMIT+1)):
            self.request(scene,data,-1)
        raw = INIT.ljust(LIMIT)
        self.frame(self.request(scene,raw))
        self.assertEqual(self.request(scene,b'{"v":1,"op":"not_an_operation"}'),INVALID)
        # A malformed request cannot reset a valid scene or advance its clock.
        self.request(scene,STEP+b'\0',-1)
        self.assertGreater(self.frame(self.request(scene,STEP))['time'],0)

    def test_streaming(self):
        with subprocess.Popen([HOST],stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE) as process:
            guard = threading.Timer(15,process.kill)
            guard.start()
            try:
                def reply():
                    row = process.stdout.readline(REPLY_LIMIT+2)
                    self.assertTrue(row.endswith(b'\n') and len(row)<=REPLY_LIMIT+1)
                    return json.loads(row)

                self.assertEqual(process.stdout.readline(512),READY)
                # No EOF needed. Test split writes, CRLF at the exact limit,
                # two lines in one read, and an invalid command with valid framing.
                process.stdin.write(INIT[:4])
                process.stdin.flush()
                process.stdin.write(INIT[4:].ljust(LIMIT-4)+b'\r\n')
                process.stdin.flush()
                self.assertEqual(self.frame(reply())['time'],0)
                process.stdin.write(STEP+b'\n'+STEP+b'\n')
                process.stdin.flush()
                t1 = self.frame(reply())['time']
                self.assertGreater(self.frame(reply())['time'],t1)
                # Split a multibyte code point across consecutive reads.
                raw = b'{"v":1,"op":"'+b' '*(4095-len(b'{"v":1,"op":"'))+'未知'.encode()+b'"}\n'
                process.stdin.write(raw)
                process.stdin.flush()
                self.assertEqual(reply(),INVALID)
                process.stdin.write(b'{"v":1,"op":"step","dt":0.1,"capture":true}\n')
                process.stdin.flush()
                capture = reply()
                self.frame(capture)
                self.assertGreater(len(capture['samples']),1)
                process.stdin.close()
                self.assertEqual(process.wait(timeout=5),0)
                self.assertEqual(process.stdout.read(),b'')
                self.assertEqual(process.stderr.read(),b'')
            finally:
                guard.cancel()
                if process.poll() is None:
                    process.kill()

    def test_capture_walk_and_fall(self):
        for name in ('walk','fall'):
            with self.subTest(name=name):
                commands = [['demo',name,0]]
                sequence = [INIT]
                for i in range(75):
                    msg = dict(v=1,op='step',dt=.1,capture=True,commands=commands if i==0 else [])
                    sequence.append(json.dumps(msg).encode())
                r = subprocess.run([HOST],input=b'\n'.join(sequence)+b'\n',
                                   capture_output=True,timeout=20)
                self.assertEqual((r.returncode,r.stderr),(0,b''))
                self.assertTrue(r.stdout.endswith(b'\n'))
                lines = r.stdout.splitlines()
                self.assertEqual(len(lines),len(sequence)+1)
                self.assertEqual(lines[0]+b'\n',READY)
                self.frame(json.loads(lines[1]))
                states = set()
                count,last = 0,-1
                for row in lines[2:]:
                    self.assertLessEqual(len(row),REPLY_LIMIT)
                    result = json.loads(row)
                    frame = self.frame(result)
                    samples = result['samples']
                    self.assertEqual(len(samples),12)
                    for sample in samples:
                        self.assertGreater(sample['time'],last)
                        last = sample['time']
                        states.add(sample['state'])
                        count += 1
                self.assertEqual(count,900)
                self.assertEqual(frame['state'],'idle')
                if name=='walk':
                    self.assertIn('walk',states)
                    self.assertGreater(frame['steps'],0)
                else:
                    self.assertIn('rise',states)
                    self.assertGreater(result['falls'],0)
                print(f'{name}: {count} samples, largest reply {max(map(len,lines))} bytes',flush=True)

    def test_reject_bad_lines_without_echo(self):
        for data in (b'\n',b'{"secret":"no echo"}',b'{"secret":"\xff"}\n',
                     b'{"secret":"no echo"}garbage\n',b'{}\0\n',INIT.ljust(LIMIT+1)+b'\n'):
            r = subprocess.run([HOST],input=data,capture_output=True,timeout=10)
            self.assertEqual(r.returncode,4)
            self.assertEqual((r.stdout,r.stderr),(READY,b''))

    def test_requires_sibling_dll(self):
        # The cwd contains a real DLL. There must be no fallback to that DLL.
        with tempfile.TemporaryDirectory() as td:
            other = Path(shutil.copyfile(HOST,Path(td)/HOST.name))
            r = subprocess.run([other],cwd=HOST.parent,input=b'',capture_output=True,timeout=10)
            self.assertEqual(r.returncode,2)
            self.assertEqual((r.stdout,r.stderr),(b'',b''))


if __name__ == '__main__':
    unittest.main(verbosity=2)
