#!/usr/bin/env python3
"""
Builds the single-file WebAssembly solver bundle `ui/metrox_engine.js` from C++20 `src/`.

Usage:
  python build_wasm.py                 # Compile src/wasm_api.cpp via em++ and write ui/metrox_engine.js
  python build_wasm.py --verify-hash   # Fast CI check (no emsdk needed): verify ui/metrox_engine.js matches src/
"""

import argparse
import base64
import hashlib
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile

TRACKED_SOURCES = [
    os.path.join("src", "types.hpp"),
    os.path.join("src", "parser.hpp"),
    os.path.join("src", "solver.hpp"),
    os.path.join("src", "wasm_api.cpp"),
    os.path.join("src", "metrox_engine_template.js"),
]


def compute_source_sha256(workspace: str) -> str:
    h = hashlib.sha256()
    for rel in TRACKED_SOURCES:
        full = os.path.join(workspace, rel)
        if not os.path.exists(full):
            raise FileNotFoundError(f"Missing required source file: {rel}")
        with open(full, "rb") as f:
            # Normalize CRLF -> LF so hash is identical on Windows and Linux
            data = f.read().replace(b"\r\n", b"\n")
        h.update(rel.replace("\\", "/").encode("utf-8") + b"\0")
        h.update(data + b"\0")
    return h.hexdigest()


def verify_bundle_hash(workspace: str, bundle_path: str) -> bool:
    expected = compute_source_sha256(workspace)
    if not os.path.exists(bundle_path):
        print(f"[FAIL] {bundle_path} does not exist. Run 'python build_wasm.py'.")
        return False
    with open(bundle_path, "r", encoding="utf-8") as f:
        head = f.read(1024)
    m = re.search(r"Source-SHA256:\s*([0-9a-fA-F]{64})", head)
    if not m:
        print(f"[FAIL] Missing Source-SHA256 header in {bundle_path}. Run 'python build_wasm.py'.")
        return False
    actual = m.group(1).lower()
    if actual != expected:
        print("[FAIL] Checked-in WASM bundle 'ui/metrox_engine.js' is out of sync with C++ sources in 'src/'!")
        print(f"       Expected Source-SHA256: {expected}")
        print(f"       Found Source-SHA256:    {actual}")
        print("       Run 'python build_wasm.py' to rebuild ui/metrox_engine.js.")
        return False
    print(f"[OK] ui/metrox_engine.js Source-SHA256 verified ({expected[:12]}...).")
    return True


def find_emxx() -> str:
    env_emxx = os.environ.get("EMXX")
    if env_emxx and os.path.exists(env_emxx):
        return env_emxx

    which_emxx = shutil.which("em++")
    if which_emxx:
        return which_emxx

    is_win = platform.system() == "Windows"
    exe_names = ["em++.exe", "em++.bat", "em++"] if is_win else ["em++"]
    roots = [
        os.environ.get("EMSDK", ""),
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "emsdk"),
        os.path.expanduser("~/emsdk"),
        os.path.expanduser("~/.emsdk"),
        "/emsdk",
    ]
    for root in roots:
        if not root:
            continue
        for name in exe_names:
            cand = os.path.join(root, "upstream", "emscripten", name)
            if os.path.exists(cand):
                return cand
    return ""


def build_bundle(workspace: str, out_path: str) -> None:
    emxx = find_emxx()
    if not emxx:
        print("[ERROR] Could not find 'em++' (Emscripten SDK). Install emsdk or set EMXX=/path/to/em++.", file=sys.stderr)
        sys.exit(1)

    src_dir = os.path.join(workspace, "src")
    wasm_cpp = os.path.join(src_dir, "wasm_api.cpp")
    template_js = os.path.join(src_dir, "metrox_engine_template.js")

    with tempfile.TemporaryDirectory() as tmpdir:
        wasm_out = os.path.join(tmpdir, "metrox.wasm")
        cmd = [
            emxx,
            "-O3",
            "-flto",
            "-std=c++20",
            "-fno-exceptions",
            "-fno-rtti",
            "-msimd128",
            "-mbulk-memory",
            "--no-entry",
            "-I",
            src_dir,
            wasm_cpp,
            "-sSTANDALONE_WASM=1",
            "-sALLOW_MEMORY_GROWTH=1",
            "-sINITIAL_MEMORY=16777216",
            "-sMAXIMUM_MEMORY=536870912",
            "-sEXPORTED_FUNCTIONS=['_malloc','_free','_mx_last_error','_mx_create_solver','_mx_destroy_solver','_mx_set_max_states','_mx_get_max_states','_mx_solve','_mx_solve_warm_start','_mx_solve_root_shard','_mx_compute_upper_bound','_mx_generate_moves']",
            "-o",
            wasm_out,
        ]
        print(f"[build_wasm] Compiling C++20 -> WASM with: {emxx}")
        res = subprocess.run(cmd)
        if res.returncode != 0:
            print("[ERROR] em++ WebAssembly compilation failed!", file=sys.stderr)
            sys.exit(res.returncode)

        with open(wasm_out, "rb") as f:
            wasm_bytes = f.read()

    b64 = base64.b64encode(wasm_bytes).decode("ascii")
    chunk_width = 120
    b64_lines = ",\n".join(f"    '{b64[i:i + chunk_width]}'" for i in range(0, len(b64), chunk_width))

    source_sha = compute_source_sha256(workspace)
    with open(template_js, "r", encoding="utf-8") as f:
        tpl = f.read()

    rendered = tpl.replace("__SOURCE_SHA256__", source_sha).replace("__WASM_BASE64_LINES__", b64_lines)
    with open(out_path, "w", encoding="utf-8", newline="\n") as f:
        f.write(rendered)

    wasm_kb = len(wasm_bytes) / 1024.0
    js_kb = os.path.getsize(out_path) / 1024.0
    print(f"[build_wasm] Built {out_path} ({wasm_kb:.1f} KB raw WASM -> {js_kb:.1f} KB single-file JS, SHA256={source_sha[:12]}...)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build or verify ui/metrox_engine.js single-file WASM bundle.")
    parser.add_argument("--verify-hash", action="store_true", help="Verify ui/metrox_engine.js matches current src/ SHA-256.")
    parser.add_argument("--out", default=None, help="Override output JS path (defaults to ui/metrox_engine.js).")
    args = parser.parse_args()

    workspace = os.path.dirname(os.path.abspath(__file__))
    out_path = args.out or os.path.join(workspace, "ui", "metrox_engine.js")

    if args.verify_hash:
        ok = verify_bundle_hash(workspace, out_path)
        sys.exit(0 if ok else 1)

    build_bundle(workspace, out_path)


if __name__ == "__main__":
    main()
