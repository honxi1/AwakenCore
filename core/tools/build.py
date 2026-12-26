"""Build the engine's Windows x64 body and performance SDKs from verified inputs."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / 'build'
VERSION = json.loads((ROOT/'pose-solver/package.json').read_text(encoding='utf-8'))['version']
if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.-]+)?', VERSION):
    raise ValueError('Invalid SDK package version')
# Preserve the exact notices reviewed for the embedded components.
SDK_NOTICES = {
    'unicode-v3.txt': 'e7a93b009565cfce55919a381437ac4db883e9da2126fa28b91d12732bc53d96',
    'Apache-2.0.txt': 'c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4',
    'quickjs-file-notices.txt': '6681664c8c8aa697c94e85b9b08c90a79837ae597990424b180938dc64cd2e63',
    'json-component-notices.txt': '07d1e9dde76ae9a5631455210c5a805b6e8bb6a0597ac6c5f2a8ba967f39b78b',
}
PACKAGES = {
    'qjs': ('https://codeload.github.com/quickjs-ng/quickjs/tar.gz/refs/tags/v0.18.0',
            '28bcd89aa3683fd2a946537e5ce3f11cc46b5cbf3383c7561aaef3df5ff9f1dd'),
    'esbuild': ('https://registry.npmjs.org/@esbuild/win32-x64/-/win32-x64-0.25.12.tgz',
                'c77076b48f96323cae6257bd515e5ea96ecf38ab8f7fa34364d4fc4ae5905b74'),
    'three': ('https://registry.npmjs.org/three/-/three-0.180.0.tgz',
              'ad66d724565ee29a2467277fa84daa5ed0211d6b8d446e9ef29f6bae0cd14144'),
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def dependencies(work, offline, core):
    cache = BUILD / 'downloads'
    cache.mkdir(parents=True, exist_ok=True)
    for key, (url, expected) in PACKAGES.items():
        if key == 'three' and not core:
            continue
        dest = cache / (key + '.tgz')
        if not dest.exists():
            if offline:
                raise RuntimeError('Missing offline dependency: ' + str(dest))
            with urllib.request.urlopen(url, timeout=60) as response:
                data = response.read(24000000)
            if digest(data) != expected:
                raise RuntimeError('Unverified download: ' + key)
            dest.write_bytes(data)
        if digest(dest.read_bytes()) != expected:
            raise RuntimeError('Invalid cached archive: ' + key)
        with tarfile.open(dest, 'r:gz') as archive:
            for item in archive:
                if not item.isfile():
                    continue
                name = item.name.partition('/')[2]
                if key == 'qjs' and '/' not in name and name.endswith(('.h', '.c', 'LICENSE')):
                    path = work / 'qjs' / name
                elif key == 'esbuild' and name == 'esbuild.exe':
                    path = work / name
                elif key == 'three' and (name in ('LICENSE', 'package.json', 'src/constants.js')
                                         or name.startswith('src/math/')):
                    path = work / 'node_modules' / 'three' / name
                else:
                    continue
                if not path.resolve().is_relative_to(work) or path.exists():
                    raise ValueError(item.name)
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(archive.extractfile(item).read())


def toolchain():
    if os.environ.get('VSCMD_ARG_TGT_ARCH') == 'x64' and shutil.which('cl.exe'):
        return
    vs = Path(os.environ['ProgramFiles(x86)']) / 'Microsoft Visual Studio/Installer/vswhere.exe'
    base = subprocess.check_output([vs, '-latest', '-prerelease', '-products', '*', '-requires',
        'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath',
        '-utf8']).decode('utf-8-sig').strip()
    vc = Path(base) / 'VC/Auxiliary/Build/vcvars64.bat'
    if not vc.is_file():
        raise RuntimeError('Install MSVC x64 and the Windows SDK')
    env = subprocess.check_output('cmd.exe /d /u /c call "' + str(vc) + '" >nul && set',
                                  env={**os.environ,'VSCMD_SKIP_SENDTELEMETRY':'1'})
    for line in env.decode('utf-16le').splitlines():
        name, eq, value = line.partition('=')
        # Reassigning inherited empty values on Windows can remove them from
        # child processes, including empty entries in Git's config environment.
        if name and eq and os.environ.get(name) != value:
            os.environ[name] = value


def run(work, *args):
    subprocess.run([str(i) for i in args], cwd=work, check=True)


def compile_vm(work):
    flags = ['/nologo', '/MT', '/O2', '/utf-8', '/DNDEBUG', '/DWIN32_LEAN_AND_MEAN',
             '/D_WIN32_WINNT=0x0a00', '/D_CRT_SECURE_NO_WARNINGS', '/I.', '/Iqjs']
    objs = ['quickjs', 'dtoa', 'libregexp', 'libunicode']
    run(work, 'cl', *flags, '/std:c11', '/experimental:c11atomics', '/c', '/MP', '/wd4098',
        *['qjs/'+f+'.c' for f in objs], ROOT/'native/compile.c')
    run(work, 'lib', '/nologo', '/out:engine.lib', *[f+'.obj' for f in objs])
    run(work, 'link', '/nologo', '/out:compile.exe', 'compile.obj', 'engine.lib', '/stack:8388608')
    return flags


def bytecode(work, job, entry, expected, *extra):
    # Both targets use the same VM and compiler. Each has its own motion.inc.
    run(job, work/'esbuild.exe', entry, '--bundle', '--platform=neutral', *extra,
        '--format=iife', '--target=es2022', '--minify', '--legal-comments=none',
        '--metafile=inputs.json', '--outfile=motion.js')
    inputs = set(json.loads((job/'inputs.json').read_text(encoding='utf8'))['inputs'])
    if inputs != expected:
        raise RuntimeError(f'Review {entry} dependency changes: {sorted(inputs ^ expected)}')
    run(job, work/'compile.exe')


def dll_version(job, product):
    # Keep Explorer's product version in sync with the SDK and host handshake.
    parts = VERSION.split('-', 1)
    revision = parts[1].split('.')[-1] if len(parts) == 2 else ''
    numbers = parts[0].replace('.', ',') + ',' + (revision if revision.isdigit() else '0')
    (job/'version.rc').write_text(f"""1 VERSIONINFO
FILEVERSION {numbers}
PRODUCTVERSION {numbers}
FILEFLAGS {2 if len(parts) == 2 else 0}
FILEOS 0x40004
FILETYPE 2
BEGIN
    BLOCK "StringFileInfo"
    BEGIN
        BLOCK "040904b0"
        BEGIN
            VALUE "FileDescription", "{product}"
            VALUE "FileVersion", "{VERSION}"
            VALUE "ProductName", "{product}"
            VALUE "ProductVersion", "{VERSION}"
            VALUE "OriginalFilename", "{product}.dll"
        END
    END
    BLOCK "VarFileInfo"
    BEGIN
        VALUE "Translation", 0x0409, 1200
    END
END
""", encoding='ascii')
    run(job, 'rc.exe', '/nologo', '/fo', 'version.res', 'version.rc')
    return 'version.res'


def compile_runtime(work, flags):
    (work/'native').mkdir()
    for module in ('bridge.mjs', 'math.mjs'):
        shutil.copyfile(ROOT/'native'/module, work/'native'/module)
    (work/'shared').mkdir()
    shutil.copyfile(ROOT/'shared/hand-tween.mjs', work/'shared/hand-tween.mjs')
    shutil.copytree(ROOT/'pose-solver/src', work/'pose-solver/src')
    expected = set((ROOT/'tools/solver-inputs.txt').read_text().splitlines())
    bytecode(work, work, 'native/bridge.mjs', expected, '--alias:three=./native/math.mjs')
    run(work, 'cl', *flags, '/std:c11', '/experimental:c11atomics', '/c', ROOT/'native/vm.c')
    cpp = [*flags, '/std:c++17', '/EHsc', '/DNOMINMAX', '/I'+str(ROOT/'sdk'),
           '/I'+str(ROOT/'cpp-core/third_party')]
    # Only the actor adapter is allowed to see Win32 capture and projection headers.
    run(work, 'cl', *cpp, '/c', '/sourceDependencies', 'scene-headers.json', ROOT/'native/scene.cpp')
    run(work, 'cl', *cpp, '/I'+str(ROOT/'cpp-core/include'),
        '/LD', '/sourceDependencies', 'headers.json', ROOT/'native/runtime.cpp',
        'engine.lib', 'vm.obj', 'scene.obj', dll_version(work, 'AwakenCore'), '/Fe:AwakenCore.dll',
        '/link', '/Brepro', '/OPT:REF', '/OPT:ICF', '/INCREMENTAL:NO')
    audit_runtime(work)
    run(work, 'cl', '/nologo', '/MT', '/O2', '/utf-8', '/EHsc', '/std:c++17',
        '/DUNICODE', '/D_UNICODE', '/DWIN32_LEAN_AND_MEAN', '/D_WIN32_WINNT=0x0a00',
        '/I'+str(ROOT/'sdk'), ROOT/'native/host.cpp', '/Fe:AwakenCoreHost.exe',
        '/link', '/Brepro', '/SUBSYSTEM:WINDOWS', '/INCREMENTAL:NO')
    run(work, sys.executable, '-B', ROOT/'tests/native_scene.py', work/'AwakenCoreHost.exe')
    run(work, 'cl', '/nologo', '/MT', '/O2', '/std:c11', '/I'+str(ROOT/'sdk'),
        ROOT/'sdk/example.c', 'AwakenCore.lib', '/Fe:example.exe')
    run(work, work/'example.exe')
    run(work, sys.executable, '-B', ROOT/'tests/native_runtime.py', work/'AwakenCore.dll')
    run(work, 'cl', '/nologo', '/MT', '/O2', '/utf-8', '/EHsc', '/std:c++17',
        '/DUNICODE', '/D_UNICODE', '/DNOMINMAX', '/I'+str(ROOT/'sdk'),
        ROOT/'examples/preview.cpp','AwakenCore.lib','user32.lib','gdi32.lib',
        '/Fe:AwakenCorePreview.exe','/link','/Brepro','/SUBSYSTEM:WINDOWS','/INCREMENTAL:NO')
    run(work, work/'AwakenCorePreview.exe', '--self-test')


def compile_performance(work, flags):
    job = work/'performance'
    entry = 'native/performance/bridge.mjs'
    source = 'pose-solver/src/performance'
    shutil.copytree(ROOT/source, job/source)
    (job/entry).parent.mkdir(parents=True)
    shutil.copyfile(ROOT/entry, job/entry)
    expected = {entry} | {p.relative_to(job).as_posix() for p in (job/source).rglob('*.mjs')}
    bytecode(work, job, entry, expected)
    run(job, 'cl', *flags, '/std:c11', '/experimental:c11atomics', '/wd4098',
        '/I'+str(work/'qjs'), '/I'+str(ROOT/'sdk/performance'), '/LD',
        ROOT/'native/performance/runtime.c', work/'engine.lib', dll_version(job, 'AwakenPerformance'), '/Fe:AwakenPerformance.dll',
        '/link', '/Brepro', '/OPT:REF', '/OPT:ICF', '/INCREMENTAL:NO')
    audit_dll(job/'AwakenPerformance.dll', {b'ap_create', b'ap_step', b'ap_destroy'})


def audit_headers(report, allowed):
    includes = json.loads(report.read_text(encoding='utf-8-sig'))['Data']['Includes']
    ms = [Path(os.environ[key]).resolve() for key in ('VCToolsInstallDir','WindowsSdkDir')]
    local = set()
    for header in includes:
        path = Path(header).resolve()
        if any(path.is_relative_to(root) for root in ms):
            continue
        local.add(path.relative_to(ROOT).as_posix().lower())
    if local != allowed:
        raise RuntimeError(f'Review {report.name}: {sorted(local ^ allowed)}')


def audit_runtime(work):
    common = {'sdk/awaken.h','native/handle.h','native/vm.h','cpp-core/third_party/nlohmann/json.hpp'}
    actor = common | {'native/grab_fields.h'} | {'cpp-core/include/'+name+'.h' for name in (
        'platform_win32/desktop_input', 'interaction/desktop_hands', 'interaction/grab_projection',
        'interaction/grab_event', 'interaction/observer', 'interaction/wave', 'math/quat_math')}
    audit_headers(work/'scene-headers.json', common)
    audit_headers(work/'headers.json', actor)
    audit_dll(work/'AwakenCore.dll', {b'ac_create',b'ac_destroy',b'ac_bone_name',b'ac_bone_parent',
        b'ac_part_name',b'ac_step',b'ac_step_grab',b'ac_step_camera',b'ac_scene_create',b'ac_scene_step',b'ac_scene_destroy'})
    print(f'Body header audit: {len(common)} scene / {len(actor)} actor headers')


def audit_dll(dll, expect):
    info = subprocess.check_output(['dumpbin','/nologo','/dependents','/exports',str(dll)])
    deps = re.findall(rb'(?mi)^\s+([\w.-]+\.dll)\s*$',info)
    exports = re.findall(rb'(?m)^\s*\d+\s+[0-9A-F]+\s+[0-9A-F]+\s+(\S+)',info)
    if [x.lower() for x in deps] != [b'kernel32.dll'] or set(exports) != expect:
        raise RuntimeError(f'Review DLL dependencies and exports: {deps}, {exports}')
    data = dll.read_bytes().lower()
    for name in (str(ROOT),'.pdb','.mjs','endfield','applepie','il2cpp','hast-sec','unityengine'):
        if any(name.lower().encode(enc) in data for enc in ('utf8','utf-16le')):
            raise RuntimeError('Unexpected DLL content: '+name)
    print(f'DLL audit: {dll.name}, KERNEL32 only, {len(exports)} exports')


def package_core(work, output=ROOT/'dist'):
    files = {
        'bin/AwakenCore.dll': work/'AwakenCore.dll',
        'bin/AwakenCoreHost.exe': work/'AwakenCoreHost.exe',
        'bin/AwakenCorePreview.exe': work/'AwakenCorePreview.exe',
        'lib/AwakenCore.lib': work/'AwakenCore.lib',
        'include/awaken.h': ROOT/'sdk/awaken.h',
        'example.c': ROOT/'sdk/example.c',
        'README.md': ROOT/'sdk/README.md',
        'THIRD_PARTY_NOTICES.md': ROOT/'sdk/THIRD_PARTY_NOTICES.md',
        'licenses/npc-runtime-MIT.txt': ROOT/'licenses/npc-runtime-MIT.txt',
        'licenses/three.txt': work/'node_modules/three/LICENSE',
        'licenses/json.txt': ROOT/'licenses/nlohmann-json-3.11.3-MIT.txt',
    }
    package(work, work, 'AwakenCore', files, SDK_NOTICES, check_core, output)


def check_core(sdk):
    run(sdk, 'cl', '/nologo','/MT','/O2','/std:c11','/Iinclude','example.c',
        'lib/AwakenCore.lib','/Fe:bin/example.exe')
    run(sdk, sdk/'bin/example.exe')
    run(sdk, sdk/'bin/AwakenCorePreview.exe','--self-test')
    run(sdk, sys.executable, '-B', ROOT/'tests/native_scene.py', sdk/'bin/AwakenCoreHost.exe')
    print('Unpacked SDK: C example, scene host and offline preview passed.')


def package_performance(work, output=ROOT/'dist'):
    job = work/'performance'
    public = ROOT/'sdk/performance'
    # Match the standalone ZIP layout without changing source-tree links.
    readme = (public/'README.md').read_text(encoding='utf8')
    (job/'README.md').write_text(readme.replace('../../licenses/sdk/', 'licenses/').replace('../../', ''),
                                  encoding='utf8', newline='\n')
    protocol = (ROOT/'docs/performance.md').read_text(encoding='utf8')
    (job/'performance.md').write_text(protocol.replace('../sdk/performance/README.md', '../README.md'),
                                      encoding='utf8', newline='\n')
    sample = """import {standingFrame} from './examples/performance/frame.mjs';
        const interaction={tap:{part:'hips',zone:'waist',since:100}};
        process.stdout.write(JSON.stringify({v:1,op:'step',dt:1/60,frame:standingFrame(.1),interaction}));"""
    (job/'waist.json').write_bytes(subprocess.check_output(
        ['node', '--input-type=module', '-e', sample], cwd=ROOT))
    files = {
        'bin/AwakenPerformance.dll': job/'AwakenPerformance.dll',
        'lib/AwakenPerformance.lib': job/'AwakenPerformance.lib',
        'include/awaken_performance.h': public/'awaken_performance.h',
        'bindings/AwakenPerformance.cs': public/'AwakenPerformance.cs',
        'example.c': public/'example.c',
        'examples/waist.json': job/'waist.json',
        'examples/performance/frame.mjs': ROOT/'examples/performance/frame.mjs',
        'README.md': job/'README.md',
        'THIRD_PARTY_NOTICES.md': public/'THIRD_PARTY_NOTICES.md',
        'docs/performance.md': job/'performance.md',
    }
    package(work, job, 'AwakenPerformance', files,
            ['unicode-v3.txt', 'quickjs-file-notices.txt'], check_performance, output)


def check_performance(sdk):
    run(sdk, 'cl', '/nologo', '/MT', '/O2', '/std:c11', '/D_CRT_SECURE_NO_WARNINGS', '/Iinclude',
        'example.c', 'lib/AwakenPerformance.lib', '/Fe:bin/example.exe')
    sample = subprocess.check_output([sdk/'bin/example.exe', 'examples/waist.json'], cwd=sdk)
    if json.loads(sample).get('cue') != 'touch-waist':
        raise RuntimeError('SDK example failed to trigger the waist reaction')
    csc = Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    if csc.is_file():
        run(sdk, csc, '/nologo', '/platform:x64', '/out:'+str(sdk/'bin/check_binding.exe'),
            sdk/'bindings/AwakenPerformance.cs', ROOT/'native/performance/check_binding.cs')
        run(sdk, sdk/'bin/check_binding.exe')
    else:
        print('C# binding smoke test skipped: .NET Framework x64 compiler unavailable')
    run(sdk, sys.executable, '-B', ROOT/'tests/native_performance.py', sdk/'bin/AwakenPerformance.dll')


def source_guide(product):
    module = 'core' if product == 'AwakenCore' else 'performance'
    project = 'https://github.com/honxi1/AwakenCore'
    # Avoid attributing a local edit, fork or unpacked source tree to a release commit.
    origin = 'Local build. Supply the matching source tree alongside this SDK.'
    if (ROOT.parent/'.git').exists() and shutil.which('git'):
        def git(*args):
            return subprocess.check_output(['git', *args], cwd=ROOT, stderr=subprocess.DEVNULL).strip()
        try:
            url = git('remote', 'get-url', 'origin').decode('utf8').removesuffix('.git')
            if url in (project, 'git@github.com:honxi1/AwakenCore') and not git('status', '--porcelain', '--', '.'):
                revision = git('rev-parse', '--verify', 'HEAD').decode('ascii')
                origin = (f'[Source code]({project}/tree/{revision}/core) · '
                          f'[Download ZIP]({project}/archive/{revision}.zip)\n\nCommit `{revision}`.')
        except (OSError, subprocess.CalledProcessError, UnicodeError):
            print("Warning: could not determine the source revision for " + product, file=sys.stderr)

    inputs = ('qjs', 'three') if module == 'core' else ('qjs',)
    deps = '\n'.join(f'- [{key}.tgz]({PACKAGES[key][0]}) · SHA-256 `{PACKAGES[key][1]}`' for key in inputs)
    return f"""# {product} {VERSION} · Corresponding source

{origin}

Before redistributing this SDK, make the complete matching source available
to recipients, including the required dependency sources and build scripts.
Private repository links require access. See [LICENSE](LICENSE) and
[third-party notices](THIRD_PARTY_NOTICES.md).

From `core/` run `python -B tools/build.py --module {module}` with Python 3.13,
Node.js 24, MSVC x64 and the Windows SDK. The build script pins and verifies
its inputs, including the esbuild tool. Runtime dependency sources fetched
by the build are listed below. Other source inputs are in the source tree.

{deps}
"""


def package(work, job, product, files, notices, verify, out):
    files['LICENSE'] = ROOT/'LICENSE'
    files['licenses/Endfield-Poser-AGPL-3.0.txt'] = ROOT/'licenses/Endfield-Poser-AGPL-3.0.txt'
    files['SOURCE.md'] = job/'SOURCE.md'
    files['SOURCE.md'].write_text(source_guide(product), encoding='utf8', newline='\n')
    files['licenses/AwakenCore-SDK-MIT.txt'] = ROOT/'licenses/AwakenCore-SDK-MIT.txt'
    files['licenses/quickjs-ng.txt'] = work/'qjs/LICENSE'
    for filename in notices:
        path = ROOT/'licenses/sdk'/filename
        if digest(path.read_bytes()) != SDK_NOTICES[filename]:
            raise RuntimeError('Unexpected SDK notice: ' + filename)
        files['licenses/'+filename] = path
    # Source notices link into the shared tree. Resolve each link to an
    # identical license in this SDK before computing its manifest.
    source = files['THIRD_PARTY_NOTICES.md']
    bundled = {path.read_bytes(): name for name, path in files.items() if name.startswith('licenses/')}
    def license_link(match):
        path = (source.parent / match[1]).resolve()
        if (ROOT/'licenses') not in path.parents:
            raise RuntimeError('Unexpected license path: ' + match[1])
        name = bundled.get(path.read_bytes())
        if not name:
            raise RuntimeError('Missing or mismatched SDK license: ' + match[1])
        return '](' + name + ')'
    notice = re.sub(r'\]\(((?:\.\./)+licenses/[^()]+)\)', license_link, source.read_text(encoding='utf8'))
    files['THIRD_PARTY_NOTICES.md'] = job/'THIRD_PARTY_NOTICES.md'
    files['THIRD_PARTY_NOTICES.md'].write_text(notice, encoding='utf8', newline='\n')
    out.mkdir(parents=True,exist_ok=True)
    name = product+'-'+VERSION+'-win-x64-sdk'
    hashes = {key: digest(path.read_bytes()) for key, path in files.items()}
    # Normalize ZIP timestamps to the original source import unless the builder
    # supplies a release timestamp. The linker hashes its own output with /Brepro.
    stamp = time.gmtime(int(os.environ.get('SOURCE_DATE_EPOCH','1797316254')))[:6]
    manifest = ''.join(f'{v}  {k}\n' for k,v in hashes.items()).encode('ascii')
    with zipfile.ZipFile(job/'sdk.zip','w',zipfile.ZIP_DEFLATED) as archive:
        for key in (*files, 'SHA256SUMS'):
            data = manifest if key=='SHA256SUMS' else files[key].read_bytes()
            archive.writestr(zipfile.ZipInfo(name+'/'+key, stamp), data, zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(job/'sdk.zip') as archive:
        expected = {name+'/'+key for key in (*hashes, 'SHA256SUMS')}
        if set(archive.namelist())!=expected or len(archive.namelist())!=len(expected):
            raise RuntimeError('Unexpected SDK payload')
        if archive.read(name+'/SHA256SUMS')!=manifest:
            raise RuntimeError('Invalid SDK hash manifest')
        for key, sha in hashes.items():
            if digest(archive.read(name+'/'+key)) != sha:
                raise RuntimeError('Corrupt SDK: '+key)
        # Test the actual deliverable with no private directory in the include path.
        archive.extractall(job/'unpacked')
    verify(job/'unpacked'/name)
    path = out/(name+'.zip')
    staged = out/(name+'-'+work.name+'.tmp')
    shutil.copyfile(job/'sdk.zip',staged)
    staged.replace(path)
    sha = digest(path.read_bytes())
    path.with_suffix('.zip.sha256').write_text(sha+'  '+path.name+'\n',encoding='ascii')
    print('SDK:',path,'SHA256:',sha)


def check_core_inputs():
    if f'#define AC_SDK_VERSION "{VERSION}"' not in (ROOT/'sdk/awaken.h').read_text(encoding='utf8').splitlines():
        raise RuntimeError('SDK header and package versions differ')
    header = (ROOT/'cpp-core/third_party/nlohmann/json.hpp').read_bytes().replace(b'\r\n',b'\n')
    if digest(header)!='9bea4c8066ef4a1c206b2be5a36302f8926f7fdc6087af5d20b417d0cf103ea6':
        raise RuntimeError('Unexpected nlohmann/json header')
    if digest((ROOT/'licenses/nlohmann-json-3.11.3-MIT.txt').read_bytes()) != (
            '86b998c792894ccb911a1cb7994f7a9652894e7a094c0b5e45be2f553f45cf14'):
        raise RuntimeError('Unexpected nlohmann/json license')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--offline', action='store_true', help='Use only verified local archives')
    parser.add_argument('--module', choices=('core', 'performance'), help='Build one module (default: both)')
    parser.add_argument('--output', type=Path, default=ROOT/'dist', help='SDK archive destination')
    args = parser.parse_args()
    core, performance = args.module != 'performance', args.module != 'core'
    if core:
        check_core_inputs()
    if performance:
        public = ROOT/'sdk/performance/awaken_performance.h'
        if f'#define AP_SDK_VERSION "{VERSION}"' not in public.read_text(encoding='utf8').splitlines():
            raise RuntimeError('Performance header and engine versions differ')
    BUILD.mkdir(exist_ok=True)
    directory = Path(tempfile.mkdtemp(prefix='native-',dir=BUILD))
    print('Work:',directory,flush=True)
    dependencies(directory, args.offline, core)
    toolchain()
    flags = compile_vm(directory)
    if core:
        compile_runtime(directory, flags)
    if performance:
        compile_performance(directory, flags)
    if core:
        package_core(directory, args.output)
    if performance:
        package_performance(directory, args.output)
