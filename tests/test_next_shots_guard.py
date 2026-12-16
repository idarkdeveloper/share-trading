"""`node tools/next_check.js --stageN --shots` must be unable to delete or overwrite another stage's folder of pictures.
The plan (which folder, what may be removed) is tested directly; the real `--stage7 --shots` run is made on a scratch copy of the tree and the
stage 1, 5 and 6 folders are compared byte for byte before and after."""
import hashlib
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
NODE = shutil.which("node")


def _have_playwright():
    if not NODE:
        return False
    r = subprocess.run([NODE, "-e", "require('playwright')"], capture_output=True, cwd=ROOT)
    return r.returncode == 0


needs_node = pytest.mark.skipif(not _have_playwright(), reason="node with playwright is not installed")


def _node(script, cwd=ROOT, env=None):
    r = subprocess.run([NODE, "-e", script], capture_output=True, text=True, cwd=cwd, env={**os.environ, **(env or {})})
    return r


@needs_node
def test_each_stage_writes_only_into_its_own_folder_and_cannot_be_pointed_at_another():
    script = r"""
const c = require('./tools/next_check.js'), path = require('path');
const rel = (p) => path.relative(process.cwd(), p).split(path.sep).join('/');
const out = {};
for (const flags of [[], ['--stage5'], ['--stage6'], ['--stage7']]) out[flags.join(' ') || 'none'] = rel(c.shotsPlan(['--shots', ...flags], {}).dir);
const bad = {};
for (const [name, argv, env] of [['two stages', ['--stage5', '--stage7'], {}], ['stage 7 into stage 6', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage6'}], ['stage 7 into stage 1', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage1'}],
  ['stage 7 into a subfolder of stage 5', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage5/x'}], ['stage 7 into ../stage6', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage7/../stage6'}],
  ['stage 7 into the baseline folder', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/baseline'}], ['stage 7 into docs/design/rebuild', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild'}],
  ['stage 7 into the repository root', ['--stage7'], {STAGE7_SHOTS: '.'}], ['stage 7 into docs', ['--stage7'], {STAGE7_SHOTS: 'docs'}], ['stage 7 into a new folder in the repository', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/mine'}]]) {
  try { c.shotsPlan(argv, env); bad[name] = 'allowed'; } catch (e) { bad[name] = 'refused'; }
}
let scratch;
try { scratch = rel(c.shotsPlan(['--stage7'], {STAGE7_SHOTS: '/tmp/some-scratch-folder'}).dir); } catch (e) { scratch = 'refused'; }
console.log(JSON.stringify({out, bad, scratch}));
"""
    r = _node(script)
    assert r.returncode == 0, r.stderr
    got = json.loads(r.stdout)
    assert got["out"] == {"none": "docs/design/rebuild/stage1", "--stage5": "docs/design/rebuild/stage5", "--stage6": "docs/design/rebuild/stage6", "--stage7": "docs/design/rebuild/stage7"}
    assert set(got["bad"].values()) == {"refused"}, got["bad"]
    assert got["scratch"].endswith("some-scratch-folder"), got["scratch"]   # a scratch folder outside the four is allowed


@needs_node
def test_clearing_removes_only_the_jpg_files_directly_in_the_folder(tmp_path):
    d = tmp_path / "shots"
    (d / "sub").mkdir(parents=True)
    for name in ("a.jpg", "b.jpg", "keep.png", "README.md", "c.jpeg"):
        (d / name).write_text(name)
    (d / "sub" / "deep.jpg").write_text("deep")
    r = _node(f"const c = require('./tools/next_check.js'); console.log(c.clearShots({json.dumps(str(d))}));")
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "2" and sorted(p.name for p in d.iterdir()) == ["README.md", "c.jpeg", "keep.png", "sub"] and (d / "sub" / "deep.jpg").exists()


@needs_node
def test_stage_7_clears_only_the_strategy_pictures_it_makes(tmp_path):
    d = tmp_path / "shots"
    d.mkdir()
    for name in ("strategy-full-1440.jpg", "strategy-old-1440.jpg", "overview-1440.jpg", "gallery-1440.jpg", "strategy-x.png", "mystrategy-1.jpg", "README.md"):
        (d / name).write_text(name)
    r = _node(f"const c = require('./tools/next_check.js'); console.log(c.clearShots({json.dumps(str(d))}, c.STAGE7_FILES));")
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "2" and sorted(p.name for p in d.iterdir()) == ["README.md", "gallery-1440.jpg", "mystrategy-1.jpg", "overview-1440.jpg", "strategy-x.png"]


def _digest(folder: Path):
    return {p.relative_to(folder).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(folder.rglob("*")) if p.is_file()}


@needs_node
def test_a_real_stage_7_shots_run_leaves_the_other_stages_folders_byte_identical(tmp_path):
    """The run is made on a scratch copy of the tree (its own sample dashboard, its own state folder)."""
    copy = tmp_path / "tree"
    skip = shutil.ignore_patterns(".git", "__pycache__", ".superpowers", "node_modules", ".venv", "*.pyc", ".pytest_cache", ".mypy_cache", ".ruff_cache")

    def ignore(folder, names):   # the top-level state folder only: trading_agent/ui/next/state/ is code
        return set(skip(folder, names)) | ({"state"} if Path(folder) == ROOT and "state" in names else set())
    shutil.copytree(ROOT, copy, ignore=ignore)
    rebuild = copy / "docs" / "design" / "rebuild"
    stages = {n: rebuild / n for n in ("stage1", "stage5", "stage6")}
    assert all(p.is_dir() and any(p.glob("*.jpg")) for p in stages.values())
    before = {n: _digest(p) for n, p in stages.items()}
    shutil.rmtree(rebuild / "stage7", ignore_errors=True)
    env = {k: v for k, v in os.environ.items() if not k.lower().endswith("_proxy")}
    r = subprocess.run([NODE, "tools/next_check.js", "--stage7", "--shots"], capture_output=True, text=True, cwd=copy, env=env, timeout=900)
    assert r.returncode == 0, r.stdout[-4000:] + r.stderr[-4000:]
    after = {n: _digest(p) for n, p in stages.items()}
    assert after == before, "a stage 7 run changed another stage's folder"
    made = sorted(p.name for p in (rebuild / "stage7").glob("*.jpg"))
    assert len(made) == 16 and all(n.startswith("strategy-") for n in made) and sum((rebuild / "stage7" / n).stat().st_size for n in made) < 6 * 1024 * 1024
    assert not list((rebuild / "stage7").glob("*.png"))

