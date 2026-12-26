"""Exercise the public ABI from an independent host. No camera, game or network."""
import ctypes as c
import json
import math
from pathlib import Path
import statistics
import subprocess
import sys
import threading
import time
import unittest
import uuid

ROOT = Path(__file__).resolve().parents[1]
U,F,I,Q = c.c_uint32,c.c_float,c.c_int32,c.c_uint64
DLL = c.CDLL(str(Path(sys.argv.pop(1)).resolve()))
PARTS = 'leftHand rightHand leftShoulder rightShoulder hips head leftElbow rightElbow leftKnee rightKnee leftAnkle rightAnkle chest'.split()


class Palm(c.Structure):
    _fields_ = [('x',F),('y',F),('reach',F),('curl',F),('loss',U),('opened',U)]


class Vision(c.Structure):
    _fields_ = [('bytes',U),('version',U),('producer',Q),('seq',Q),('at',Q),('flags',U),
                ('head_x',F),('head_y',F),('width',F),('palms',Palm*2)]


class Frame(c.Structure):
    _fields_ = [('t',c.c_double),('ms',Q),('width',F),('height',F),('view',F*16),
                ('projection',F*16),('basis',F*4),('mask',U),('joints',F*3*13)]


class Cursor(c.Structure):
    _fields_ = [('x',F),('y',F),('visible',I),('closed',I),('missing',I),('near',I)]


class Pose(c.Structure):
    _fields_ = [('rot',F*4*21),('pos',F*3),('rotation',F*4),('expr',F*7),('gaze',F*2),
                ('hands',Cursor*2),('held',I),('hand',I),('rigid',I),('touch',I),('wave',I),
                ('progress',F),('pet',F),('state',c.c_char*48),('focus',c.c_char*48),
                ('points',F*3*13),('offer',I),('floor_mode',I),('planted',U),
                ('hip_height',F),('clearance',F*2),('pitch',F*2)]


def abi(name, result, *types):
    func = getattr(DLL,'ac_'+name)
    func.argtypes = types
    func.restype = result
    return func


handle = c.c_void_p
create = abi('create',handle,U,c.POINTER(F))
destroy = abi('destroy',None,handle)
bone = abi('bone_name',c.c_char_p,handle,I)
parent = abi('bone_parent',I,handle,I)
part = abi('part_name',c.c_char_p,I)
step = abi('step',I,handle,c.POINTER(Frame),c.POINTER(Vision),c.POINTER(Pose))
camera = abi('step_camera',I,handle,c.POINTER(Frame),c.c_wchar_p,c.POINTER(Pose))


class Host:
    def __init__(self, case, joint=1):
        self.actor = create(1,None)
        case.assertTrue(self.actor)
        case.addCleanup(destroy,self.actor)
        self.case = case
        self.v = Vision(c.sizeof(Vision),1,17,0,0,2)
        self.f = f = Frame(0,1000,800,600)
        f.view[0] = f.view[5] = f.view[10] = f.view[15] = f.basis[3] = 1
        f.projection[0],f.projection[5] = .75,1
        f.projection[10],f.projection[11],f.projection[14] = -1.002,-1,-.2002
        f.mask = (1<<4)|(1<<joint)
        f.joints[4][2] = -3
        f.joints[joint][:] = (-1,0,-3)
        self.cost = []

    def tick(self, curl=0, x=.375, y=.5, *, dt=20, mode='direct', channel=None, hand=0, flags=0):
        v,f,p = self.v,self.f,Pose()
        f.ms += dt
        f.t = (f.ms-1000)/1000
        if mode == 'direct':
            v.seq += 1
            v.at = f.ms
            v.flags = (2<<hand)|flags
            v.palms[hand].x,v.palms[hand].y,v.palms[hand].curl = x,y,curl
        start = time.perf_counter()
        if channel:
            rc = camera(self.actor,f,channel,p)
        else:
            rc = step(self.actor,f,None if mode=='off' else v,p)
        self.cost.append((time.perf_counter()-start)*1000)
        self.case.assertEqual(rc,0,(f.t,v.seq))
        for q in [p.rotation,*p.rot]:
            self.case.assertAlmostEqual(math.hypot(*q),1,delta=.0002)
        self.case.assertTrue(all(math.isfinite(x) for x in (*p.gaze,*p.pos,p.pet)))
        self.case.assertTrue(all(0<=x<=1 for x in p.expr))
        self.case.assertTrue(p.state)
        self.case.assertTrue(all(math.isfinite(x) for pt in p.points for x in pt))
        self.case.assertEqual(list(p.points[4]),[0,0,0])
        self.case.assertIn(p.floor_mode,(0,1,2))
        self.case.assertLessEqual(p.planted,3 if p.floor_mode==1 else 0)
        return p


class Runtime(unittest.TestCase):
    def test_abi_and_invalid_frames(self):
        self.assertEqual(c.sizeof(Vision),96)
        self.assertEqual(c.sizeof(Pose),760)
        self.assertFalse(create(2,None))
        self.assertFalse(create(1,(F*2)(0,.125)))
        self.assertFalse(create(1,(F*2)(1,math.nan)))
        h = Host(self)
        self.assertEqual([part(i).decode() for i in range(13)],PARTS)
        self.assertFalse(part(-1))
        self.assertFalse(part(13))
        self.assertEqual(bone(h.actor,0),b'hips')
        self.assertEqual(len({bone(h.actor,i) for i in range(21)}),21)
        self.assertFalse(bone(h.actor,21))
        for i in range(21):
            self.assertTrue((-1 if i==0 else 0)<=parent(h.actor,i)<i)
        f,v,p = h.f,h.v,Pose()
        p.held = 101
        f.projection[0] = 0
        self.assertEqual(step(h.actor,f,None,p),-1)
        f.projection[0] = .75
        v.version = 2
        self.assertEqual(step(h.actor,f,v,p),-1)
        v.version = 1
        f.joints[1][0] = math.nan
        self.assertEqual(step(h.actor,f,v,p),-1)
        self.assertEqual(p.held,101)
        f.joints[1][0] = -1
        self.assertEqual(step(h.actor,f,None,p),0)
        self.assertEqual(step(h.actor,f,None,p),-2)
        h.tick()

    def test_all_grips_and_locks(self):
        for joint,name in enumerate(PARTS):
            with self.subTest(name=name):
                h = Host(self,joint)
                side = joint%2
                self.assertEqual(h.tick(hand=side).hands[side].near,joint)
                grip = h.tick(1,hand=side)
                self.assertEqual((grip.held,grip.hand),(joint,side))
                for n in range(1,34):
                    p = h.tick(1,hand=side)
                    self.assertEqual(p.held,joint)
                    self.assertEqual(bool(p.rigid),n>=30 and joint not in (5,12),n)
                self.assertEqual(h.tick(hand=side).held,-1)

    def test_dropout_recovery_and_isolation(self):
        a,b = Host(self),Host(self)
        a.tick()
        a.tick(1)
        for _ in range(10):
            a.tick(1)
        frozen = a.tick(mode='repeat',dt=880)
        self.assertEqual((frozen.held,frozen.hands[0].missing,frozen.rigid),(1,1,0))
        self.assertEqual(b.tick(1).held,-1)
        resumed = a.tick(1)
        self.assertEqual((resumed.held,resumed.rigid),(1,0))
        self.assertAlmostEqual(resumed.progress,frozen.progress)
        self.assertEqual(a.tick(mode='repeat',dt=1001).held,-1)
        self.assertEqual(a.tick(1).held,-1)
        a.tick()
        self.assertEqual(a.tick(1).held,1)
        self.assertEqual(a.tick(mode='off').held,-1)

    def test_wave_and_one_second_boundary(self):
        h = Host(self)
        wave = [h.tick(0,x=q,y=.16,dt=65).wave
                for q in (.1,.18,.26,.18,.1,.18,.26,.18,.1)]
        self.assertEqual(sum(wave),1)
        h.tick()
        h.tick(1)
        held = h.tick(1,dt=1003-(h.f.ms-1000))
        self.assertEqual(held.held,1)
        self.assertEqual(h.tick(mode='repeat',dt=1000).held,1)
        self.assertEqual(h.tick(mode='repeat',dt=1).held,-1)

    def test_clutch_requires_observation(self):
        h = Host(self)
        h.tick()
        h.tick(1)
        held = h.tick(1)
        for _ in range(16):
            locked = h.tick(.5,flags=32,dt=100)
            self.assertEqual(locked.held,1)
            self.assertEqual(locked.progress,held.progress)
        self.assertFalse(h.tick(1).rigid)
        for _ in range(12):
            missing = h.tick(.5,dt=100)
        self.assertEqual(missing.held,-1)

    def test_drag_pet_release_and_recovery(self):
        a = Host(self,5)
        states = [a.tick(x=.385) for _ in range(30)]
        self.assertIn(5,[p.touch for p in states])
        self.assertGreater(max(p.pet for p in states),0)
        h = Host(self,4)
        h.tick()
        for n in range(48):
            p = h.tick(1,x=.375+.002*n)
            self.assertFalse(p.rigid)
        self.assertEqual(p.held,4)
        b = Host(self,4)
        b.tick()
        for _ in range(35):
            b.tick(1)
        high = [b.tick(1,y=.5-.004*i) for i in range(30)]
        self.assertTrue(high[-1].rigid)
        self.assertGreater(max(p.pos[1] for p in high),.35)
        self.assertEqual(high[-1].floor_mode,0)
        landing = [b.tick() for _ in range(240)]
        self.assertEqual(landing[0].held,-1)
        self.assertFalse(landing[-1].rigid)
        self.assertLess(abs(landing[-1].pos[1]),.1)
        self.assertEqual(landing[-1].floor_mode,1)
        costs = b.cost[5:]
        print(f'{len(costs)} ticks incl. lift & recovery, median {statistics.median(costs):.3f} ms, '
              f'p95 {statistics.quantiles(costs,n=20)[18]:.3f} ms',flush=True)

    def test_cross_process_camera(self):
        h = Host(self)
        name = 'Local\\AwakenCore.Test.'+uuid.uuid4().hex
        self.assertEqual(h.tick(channel=name).held,-1)
        tool = ROOT/'examples/publish_hands.py'
        with subprocess.Popen([sys.executable,'-B','-I','-u','-X','utf8',str(tool),'--name',name],
                              text=True,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as child:
            guard = threading.Timer(15,child.kill)
            guard.start()
            try:
                self.assertEqual(child.stdout.readline().strip(),'READY')
                # Soft grip -> explicit release -> rigid grip -> writer exit.
                for curl,count,expected in [(0,9,-1),(1,10,1),(0,10,-1),(1,32,1)]:
                    for _ in range(count):
                        row = dict(clutchKey='off',hands=[dict(x=.375,y=.5,curl=curl),None])
                        child.stdin.write(json.dumps(row)+'\n')
                        child.stdin.flush()
                        time.sleep(.033)
                        p = h.tick(channel=name,dt=33)
                    self.assertEqual(p.hands[0].visible,1)
                    self.assertEqual(p.held,expected)
                    if count == 32:
                        self.assertTrue(p.rigid)
                # One 15 Hz step should travel across multiple 60 Hz render ticks.
                row['hands'][0]['x'] = .43
                child.stdin.write(json.dumps(row)+'\n')
                child.stdin.flush()
                xs = []
                for _ in range(10):
                    time.sleep(.016)
                    xs.append(h.tick(channel=name,dt=16).hands[0].x)
                self.assertTrue(any(300.1 < x < 343.8 for x in xs),xs)
                self.assertAlmostEqual(xs[-1],344,delta=1)
                paused = h.tick(channel=name,dt=16)
                self.assertEqual(paused.held,1)
            finally:
                child.stdin.close()
                child.wait(timeout=5)
                guard.cancel()
            self.assertEqual(child.returncode,0)
        self.assertEqual(h.tick(channel=name).held,-1)


if __name__ == '__main__':
    unittest.main(verbosity=2)
