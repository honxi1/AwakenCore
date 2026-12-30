# SPDX-License-Identifier: AGPL-3.0-only
"""Build only the public browser demo. No account, credentials or upload step."""
import argparse
import base64
import hashlib
import io
import json
import re
import tarfile
import secrets
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CACHE = ROOT / "build/downloads"
DIST = ROOT / "dist"
HANDS = "https://cdn.jsdelivr.net/npm/@webxr-input-profiles/assets@1.0.20/"
INPUTS = {
    "hand-left.glb": (HANDS + "dist/profiles/generic-hand/left.glb",
                      "bc67783144944ea1cda54d9247885825ea5fb9d4651469fe7d00be517a5c2b87"),
    "hand-right.glb": (HANDS + "dist/profiles/generic-hand/right.glb",
                       "291790c14f7f88a7f9bd35330c47392ed8e8d395ae6728f4bb7089f1bc1f2b96"),
    "webxr-assets-1.0.20-MIT.txt": (HANDS + "LICENSE.md",
                                    "0ef0c87e8ffdd0681f332dc3b39f284dee2166d1f853fabc3853884fe81a6f30"),
    "three.tgz": ("https://registry.npmjs.org/three/-/three-0.180.0.tgz",
                  "ad66d724565ee29a2467277fa84daa5ed0211d6b8d446e9ef29f6bae0cd14144"),
    "three-vrm-3.5.5.tgz": ("https://registry.npmjs.org/@pixiv/three-vrm/-/three-vrm-3.5.5.tgz",
                            "6f0102f987bc8abc9b9e78ef5b3259ea9f0dc51e30bf51d32aea6218394ea755"),
    "Vita.vrm": ("https://raw.githubusercontent.com/madjin/vrm-samples/"
                 "e16eb187100149a315ad92c3c9968f1d5baa6c7d/vroid/beta/Vita.vrm",
                 "f2bf78f28a24e2f75f5ca0b6c3b646654c394e4b03592dfaa0d0633ef0972b4d"),
}


def fetch(name, offline):
    path = CACHE / name
    url, digest = INPUTS[name]
    if path.exists():
        data = path.read_bytes()
    elif offline:
        raise FileNotFoundError(path)
    else:
        with urllib.request.urlopen(url, timeout=60) as response:
            data = response.read(25 * 1024 * 1024)
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Unexpected file hash for {name}")
    if not path.exists():
        path.write_bytes(data)
    return data


def build(offline):
    CACHE.mkdir(exist_ok=True, parents=True)
    solver = ROOT / "pose-solver"
    version = json.loads((solver / "package.json").read_text(encoding="utf8"))["version"]
    files = {"assets/Vita.vrm": fetch("Vita.vrm", offline)}
    for name in ("hand-left.glb", "hand-right.glb"):
        files["assets/" + name] = fetch(name, offline)
    files["licenses/webxr-assets-1.0.20-MIT.txt"] = fetch("webxr-assets-1.0.20-MIT.txt", offline)
    for name in ("index.html", "app.mjs", "stage.mjs", "avatar.mjs", "transition.mjs",
                 "spatial.mjs", "hand-contact.mjs", "hand-fit.mjs", "body-surface.mjs", "xr-surface.mjs",
                 "xr.mjs", "xr-direct.mjs", "xr-check.html", "xr-check.mjs",
                 "xr-hands.mjs", "xr-join.mjs", "xr-move.mjs", "xr-haptics.mjs", "xr-pins.mjs", "style.css", "logo.svg", "NOTICE.txt"):
        files[name] = (HERE / name).read_bytes().replace(b"\r\n", b"\n")
    files["index.html"] = files["index.html"].replace(b"__VERSION__", version.encode())
    # Only follow imported modules. Never traverse working directories or local settings.
    pending = ["scene/index.mjs", "three-adapter/index.mjs", "interaction/public.mjs",
               "output/pose-encoder.mjs", "model/math.mjs", "model/rig.mjs"]
    src = (solver / "src").resolve()
    while pending:
        name = pending.pop()
        if "engine/" + name in files:
            continue
        path = (src / name).resolve()
        if not path.is_relative_to(src) or path.suffix != ".mjs":
            raise ValueError(name)
        text = path.read_text(encoding="utf8")
        files["engine/" + name] = text.encode()
        for dep in re.findall(r"""(?:from\s*|import\s*\(?\s*)['"](\.[^'"]+\.mjs)['"]""", text):
            pending.append((path.parent / dep).resolve().relative_to(src).as_posix())
    for name in ("npc-runtime-MIT.txt", "three-0.180.0-MIT.txt"):
        files["licenses/" + name] = (solver / "licenses" / name).read_bytes()
    files["licenses/AGPL-3.0-only.txt"] = (solver / "LICENSE").read_bytes()
    credits = (solver / "NOTICE.md").read_text(encoding="utf8")
    credits = credits.replace("](src/three-adapter/MOTION_NOTICES.md)", "](motion.txt)")
    credits = credits.replace("](src/", "](../engine/").replace("](licenses/", "](").replace("](LICENSE)", "](AGPL-3.0-only.txt)")
    files["licenses/solver.txt"] = credits.encode()
    files["licenses/motion.txt"] = (src / "three-adapter/MOTION_NOTICES.md").read_bytes()
    files["source/build.py.txt"] = Path(__file__).read_text(encoding="utf8").encode()
    with tarfile.open(fileobj=io.BytesIO(fetch("three.tgz", offline))) as t:
        for name in ("build/three.module.js", "build/three.core.js",
                     "examples/jsm/loaders/GLTFLoader.js", "examples/jsm/utils/BufferGeometryUtils.js"):
            files["vendor/" + name] = t.extractfile("package/" + name).read()
    # r180 picks projection layers by prototype presence alone. Allow the
    # headset build to select Three's own XRWebGLLayer path per renderer.
    # No writes to WebXR globals or to the verified upstream archive.
    module = "vendor/build/three.module.js"
    gate = b"const supportsLayers = supportsGlBinding && 'createProjectionLayer' in XRWebGLBinding.prototype;"
    if files[module].count(gate) != 1:
        raise ValueError("Review the WebXR layer selection for this three.js version")
    files[module] = files[module].replace(gate, gate.replace(
        b"supportsGlBinding &&", b"/* AwakenCore */ !scope.preferWebGLLayer && supportsGlBinding &&"))
    with tarfile.open(fileobj=io.BytesIO(fetch("three-vrm-3.5.5.tgz", offline))) as t:
        files["vendor/three-vrm.module.js"] = t.extractfile("package/lib/three-vrm.module.js").read()
        files["licenses/pixiv-MIT.txt"] = t.extractfile("package/LICENSE").read()

    # A returning headset can keep .css and .js in its browser cache for
    # hours even after Pages has switched deployments. Give changed assets
    # fresh URLs. Leave the source paths, model, and unchanged modules alone.
    def versioned(name):
        return "./" + name + "?v=" + hashlib.sha256(files[name]).hexdigest()[:16]

    page = files["index.html"]
    original = page.split(b'<script type="importmap">')[1].split(b"</script>")[0]
    mapping = json.loads(original)
    mapping["imports"]["three"] = versioned("vendor/build/three.module.js")
    # Import maps resolve relative paths inside nested modules too. Version
    # each emitted dependency, so a cached parent still gets the new solver.
    # The two HTML entry scripts receive their URLs directly below.
    for name in sorted(files):
        if name.endswith(".mjs") and name not in ("app.mjs", "xr-check.mjs"):
            mapping["imports"]["./" + name] = versioned(name)
    imports = json.dumps(mapping, separators=(",", ":")).encode()
    page = page.replace(original, imports)
    for name in ("style.css", "app.mjs"):
        page = page.replace(('"./' + name + '"').encode(), ('"' + versioned(name) + '"').encode())
    files["index.html"] = page
    files["xr-check.html"] = files["xr-check.html"].replace(
        b'"./xr-check.mjs"', ('"' + versioned("xr-check.mjs") + '"').encode())
    tag = base64.b64encode(hashlib.sha256(imports).digest()).decode()
    files["_headers"] = f"""/*
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-{tag}'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'
  Permissions-Policy: camera=(), microphone=(), geolocation=(), display-capture=(), xr-spatial-tracking=(self)
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
""".encode()
    files["404.html"] = b'<!doctype html><title>AwakenCore</title><a href="/">AwakenCore</a>'
    DIST.mkdir(parents=True, exist_ok=True)
    # Use a new output folder on every build, so stale files cannot enter a deployment.
    out = DIST / ("playground-" + secrets.token_hex(4))
    out.mkdir()
    package = out.with_suffix(".zip")
    with zipfile.ZipFile(package, "x") as archive:
        for name, data in sorted(files.items()):
            if len(data) > 25 * 1024 * 1024:
                raise ValueError(f"Over 25 MiB: {name}")
            f = out / name
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_bytes(data)
            archive.writestr(zipfile.ZipInfo(name), data, zipfile.ZIP_DEFLATED)
    print(f"{len(files)} files, {package.stat().st_size:,} bytes in {package.name}")
    print(out)
    return out


def preview(folder, port=0):
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from urllib.parse import urlsplit

    # Match the same set of public files and headers as the ZIP.
    mime = {".js":"text/javascript", ".mjs":"text/javascript", ".html":"text/html",
            ".txt":"text/plain", ".svg":"image/svg+xml", ".css":"text/css", ".vrm":"model/gltf-binary",
            ".glb":"model/gltf-binary"}
    with zipfile.ZipFile(folder.with_suffix(".zip")) as archive:
        contents = {"/" + name: archive.read(name) for name in archive.namelist() if name != "_headers"}
        headers = archive.read("_headers").decode().splitlines()[1:]
    contents["/"] = contents["/index.html"]

    class LoopbackServer(ThreadingHTTPServer):
        # The browser imports many small modules in parallel on initial load.
        request_queue_size = 128

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        timeout = 12

        def do_GET(self):
            if self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}":
                return self.send_error(403)
            path = urlsplit(self.path).path
            if path not in contents:
                return self.send_error(404)
            data = contents[path]
            self.send_response(200)
            for line in headers:
                key, value = line.strip().split(": ", 1)
                self.send_header(key, value)
            kind = mime[Path(path).suffix] if path != "/" else "text/html"
            self.send_header("Content-Type", kind if kind.startswith("model/") else kind + "; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if self.command == "GET":
                self.wfile.write(data)

        do_HEAD = do_GET

        def log_message(self, *args):
            pass

    with LoopbackServer(("127.0.0.1", port), Handler) as server:
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--preview", action="store_true", help="Serve the built ZIP on 127.0.0.1")
    parser.add_argument("--port", type=int, default=0, help="Loopback port for preview (0 selects a free port)")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("expected a port from 0 to 65535")
    folder = build(args.offline)
    if args.preview:
        preview(folder, args.port)
