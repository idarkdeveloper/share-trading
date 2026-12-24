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


needs_node = pytest.mark.skipif(not _have_playwright(), reason="node with playwright is not installed")   # a real picture run needs the browser
only_node = pytest.mark.skipif(not NODE, reason="node is not installed")   # the plan of what a run may write, and the clearing, need only node: tools/next_check.js loads without Playwright


def _node(script, cwd=ROOT, env=None):
    r = subprocess.run([NODE, "-e", script], capture_output=True, text=True, cwd=cwd, env={**os.environ, **(env or {})})
    return r


@only_node
def test_each_stage_writes_only_into_its_own_folder_and_cannot_be_pointed_at_another():
    script = r"""
const c = require('./tools/next_check.js'), path = require('path');
const rel = (p) => path.relative(process.cwd(), p).split(path.sep).join('/');
const out = {};
for (const flags of [[], ['--stage5'], ['--stage6'], ['--stage7'], ['--stage8'], ['--stage8b'], ['--stage9'], ['--stage9s'], ['--stage9b'], ['--stage9b2'], ['--stage9b3'], ['--stage9b4'], ['--stage9c']]) out[flags.join(' ') || 'none'] = rel(c.shotsPlan(['--shots', ...flags], {}).dir);
const bad = {};
for (const [name, argv, env] of [['two stages', ['--stage5', '--stage7'], {}], ['stage 7 into stage 6', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage6'}], ['stage 7 into stage 1', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage1'}],
  ['stage 7 into a subfolder of stage 5', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage5/x'}], ['stage 7 into ../stage6', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage7/../stage6'}],
  ['stage 7 into the baseline folder', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/baseline'}], ['stage 7 into docs/design/rebuild', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild'}],
  ['stage 7 into the repository root', ['--stage7'], {STAGE7_SHOTS: '.'}], ['stage 7 into docs', ['--stage7'], {STAGE7_SHOTS: 'docs'}], ['stage 7 into a new folder in the repository', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/mine'}], ['stage 7 into stage 8', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage8'}],
  ['stage 8 into stage 7', ['--stage8'], {STAGE8_SHOTS: 'docs/design/rebuild/stage7'}], ['stage 8 into stage 6', ['--stage8'], {STAGE8_SHOTS: 'docs/design/rebuild/stage6'}], ['stage 8 into stage 5', ['--stage8'], {STAGE8_SHOTS: 'docs/design/rebuild/stage5'}],
  ['stage 8 into stage 1', ['--stage8'], {STAGE8_SHOTS: 'docs/design/rebuild/stage1'}], ['stage 8 into ../stage7', ['--stage8'], {STAGE8_SHOTS: 'docs/design/rebuild/stage8/../stage7'}], ['stage 8 into a subfolder of stage 6', ['--stage8'], {STAGE8_SHOTS: 'docs/design/rebuild/stage6/x'}],
  ['stage 8 into docs/design/rebuild', ['--stage8'], {STAGE8_SHOTS: 'docs/design/rebuild'}], ['stage 8 into the repository root', ['--stage8'], {STAGE8_SHOTS: '.'}], ['stage 8 into a new folder in the repository', ['--stage8'], {STAGE8_SHOTS: 'docs/design/rebuild/mine'}],
  ['stage 8 with stage 7', ['--stage8', '--stage7'], {}],
  ['stage 8b into stage 8', ['--stage8b'], {STAGE8B_SHOTS: 'docs/design/rebuild/stage8'}], ['stage 8 into stage 8b', ['--stage8'], {STAGE8_SHOTS: 'docs/design/rebuild/stage8b'}], ['stage 7 into stage 8b', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage8b'}],
  ['stage 8b into stage 7', ['--stage8b'], {STAGE8B_SHOTS: 'docs/design/rebuild/stage7'}], ['stage 8b into stage 6', ['--stage8b'], {STAGE8B_SHOTS: 'docs/design/rebuild/stage6'}], ['stage 8b into stage 5', ['--stage8b'], {STAGE8B_SHOTS: 'docs/design/rebuild/stage5'}],
  ['stage 8b into stage 1', ['--stage8b'], {STAGE8B_SHOTS: 'docs/design/rebuild/stage1'}], ['stage 8b into ../stage8', ['--stage8b'], {STAGE8B_SHOTS: 'docs/design/rebuild/stage8b/../stage8'}], ['stage 8b into a subfolder of stage 8', ['--stage8b'], {STAGE8B_SHOTS: 'docs/design/rebuild/stage8/x'}],
  ['stage 8b into docs/design/rebuild', ['--stage8b'], {STAGE8B_SHOTS: 'docs/design/rebuild'}], ['stage 8b into the repository root', ['--stage8b'], {STAGE8B_SHOTS: '.'}], ['stage 8b into a new folder in the repository', ['--stage8b'], {STAGE8B_SHOTS: 'docs/design/rebuild/mine'}],
  ['stage 8b with stage 8', ['--stage8b', '--stage8'], {}], ['stage 8 with stage 8b', ['--stage8', '--stage8b'], {}], ['stage 5 with stage 8b', ['--stage5', '--stage8b'], {}],
  ['stage 9 into stage 8b', ['--stage9'], {STAGE9_SHOTS: 'docs/design/rebuild/stage8b'}], ['stage 9 into stage 8', ['--stage9'], {STAGE9_SHOTS: 'docs/design/rebuild/stage8'}], ['stage 9 into stage 7', ['--stage9'], {STAGE9_SHOTS: 'docs/design/rebuild/stage7'}],
  ['stage 9 into stage 6', ['--stage9'], {STAGE9_SHOTS: 'docs/design/rebuild/stage6'}], ['stage 9 into stage 5', ['--stage9'], {STAGE9_SHOTS: 'docs/design/rebuild/stage5'}], ['stage 9 into stage 1', ['--stage9'], {STAGE9_SHOTS: 'docs/design/rebuild/stage1'}],
  ['stage 9 into ../stage8b', ['--stage9'], {STAGE9_SHOTS: 'docs/design/rebuild/stage9/../stage8b'}], ['stage 9 into a subfolder of stage 8b', ['--stage9'], {STAGE9_SHOTS: 'docs/design/rebuild/stage8b/x'}],
  ['stage 9 into docs/design/rebuild', ['--stage9'], {STAGE9_SHOTS: 'docs/design/rebuild'}], ['stage 9 into the repository root', ['--stage9'], {STAGE9_SHOTS: '.'}], ['stage 9 into a new folder in the repository', ['--stage9'], {STAGE9_SHOTS: 'docs/design/rebuild/mine'}],
  ['stage 9 into the baseline folder', ['--stage9'], {STAGE9_SHOTS: 'docs/design/rebuild/baseline'}], ['stage 9 into docs', ['--stage9'], {STAGE9_SHOTS: 'docs'}],
  ['stage 9 with stage 8b', ['--stage9', '--stage8b'], {}], ['stage 8b with stage 9', ['--stage8b', '--stage9'], {}], ['stage 5 with stage 9', ['--stage5', '--stage9'], {}], ['stage 9 with stage 7', ['--stage9', '--stage7'], {}],
  ['stage 8b into stage 9', ['--stage8b'], {STAGE8B_SHOTS: 'docs/design/rebuild/stage9'}], ['stage 8 into stage 9', ['--stage8'], {STAGE8_SHOTS: 'docs/design/rebuild/stage9'}], ['stage 7 into stage 9', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage9'}],
  ['stage 9s into stage 9', ['--stage9s'], {STAGE9S_SHOTS: 'docs/design/rebuild/stage9'}], ['stage 9s into stage 8b', ['--stage9s'], {STAGE9S_SHOTS: 'docs/design/rebuild/stage8b'}], ['stage 9s into stage 1', ['--stage9s'], {STAGE9S_SHOTS: 'docs/design/rebuild/stage1'}],
  ['stage 9s into ../stage9', ['--stage9s'], {STAGE9S_SHOTS: 'docs/design/rebuild/stage9s/../stage9'}], ['stage 9s into a subfolder of stage 9', ['--stage9s'], {STAGE9S_SHOTS: 'docs/design/rebuild/stage9/x'}],
  ['stage 9s into docs/design/rebuild', ['--stage9s'], {STAGE9S_SHOTS: 'docs/design/rebuild'}], ['stage 9s into the repository root', ['--stage9s'], {STAGE9S_SHOTS: '.'}], ['stage 9s into a new folder in the repository', ['--stage9s'], {STAGE9S_SHOTS: 'docs/design/rebuild/mine'}],
  ['stage 9s into the baseline folder', ['--stage9s'], {STAGE9S_SHOTS: 'docs/design/rebuild/baseline'}], ['stage 9s into docs', ['--stage9s'], {STAGE9S_SHOTS: 'docs'}],
  ['stage 9s with stage 9', ['--stage9s', '--stage9'], {}], ['stage 9 with stage 9s', ['--stage9', '--stage9s'], {}], ['stage 9s with stage 5', ['--stage9s', '--stage5'], {}], ['stage 9s with stage 8b', ['--stage9s', '--stage8b'], {}],
  ['stage 9 into stage 9s', ['--stage9'], {STAGE9_SHOTS: 'docs/design/rebuild/stage9s'}], ['stage 8b into stage 9s', ['--stage8b'], {STAGE8B_SHOTS: 'docs/design/rebuild/stage9s'}], ['stage 7 into stage 9s', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage9s'}],
  ['stage 8 into stage 9s', ['--stage8'], {STAGE8_SHOTS: 'docs/design/rebuild/stage9s'}], ['stage 8b into a subfolder of stage 9s', ['--stage8b'], {STAGE8B_SHOTS: 'docs/design/rebuild/stage9s/x'}],
  ['stage 8b into a subfolder of stage 9', ['--stage8b'], {STAGE8B_SHOTS: 'docs/design/rebuild/stage9/x'}],
  ['stage 9b into stage 9s', ['--stage9b'], {STAGE9B_SHOTS: 'docs/design/rebuild/stage9s'}], ['stage 9b into stage 9', ['--stage9b'], {STAGE9B_SHOTS: 'docs/design/rebuild/stage9'}], ['stage 9b into stage 1', ['--stage9b'], {STAGE9B_SHOTS: 'docs/design/rebuild/stage1'}],
  ['stage 9b into ../stage9s', ['--stage9b'], {STAGE9B_SHOTS: 'docs/design/rebuild/stage9b/../stage9s'}], ['stage 9b into a subfolder of stage 9s', ['--stage9b'], {STAGE9B_SHOTS: 'docs/design/rebuild/stage9s/x'}],
  ['stage 9b into docs/design/rebuild', ['--stage9b'], {STAGE9B_SHOTS: 'docs/design/rebuild'}], ['stage 9b into the repository root', ['--stage9b'], {STAGE9B_SHOTS: '.'}], ['stage 9b into a new folder in the repository', ['--stage9b'], {STAGE9B_SHOTS: 'docs/design/rebuild/mine'}],
  ['stage 9b into the baseline folder', ['--stage9b'], {STAGE9B_SHOTS: 'docs/design/rebuild/baseline'}], ['stage 9b into docs', ['--stage9b'], {STAGE9B_SHOTS: 'docs'}],
  ['stage 9b with stage 9s', ['--stage9b', '--stage9s'], {}], ['stage 9s with stage 9b', ['--stage9s', '--stage9b'], {}], ['stage 9b with stage 5', ['--stage9b', '--stage5'], {}], ['stage 9b with stage 9', ['--stage9b', '--stage9'], {}],
  ['stage 9s into stage 9b', ['--stage9s'], {STAGE9S_SHOTS: 'docs/design/rebuild/stage9b'}], ['stage 9 into stage 9b', ['--stage9'], {STAGE9_SHOTS: 'docs/design/rebuild/stage9b'}], ['stage 7 into stage 9b', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage9b'}],
  ['stage 8 into stage 9b', ['--stage8'], {STAGE8_SHOTS: 'docs/design/rebuild/stage9b'}], ['stage 8b into a subfolder of stage 9b', ['--stage8b'], {STAGE8B_SHOTS: 'docs/design/rebuild/stage9b/x'}],
  ['stage 9b part 2 into stage 9b', ['--stage9b2'], {STAGE9B2_SHOTS: 'docs/design/rebuild/stage9b'}], ['stage 9b part 2 into stage 9s', ['--stage9b2'], {STAGE9B2_SHOTS: 'docs/design/rebuild/stage9s'}], ['stage 9b part 2 into stage 1', ['--stage9b2'], {STAGE9B2_SHOTS: 'docs/design/rebuild/stage1'}],
  ['stage 9b part 2 into ../stage9b', ['--stage9b2'], {STAGE9B2_SHOTS: 'docs/design/rebuild/stage9b-2/../stage9b'}], ['stage 9b part 2 into a subfolder of stage 9b', ['--stage9b2'], {STAGE9B2_SHOTS: 'docs/design/rebuild/stage9b/x'}],
  ['stage 9b part 2 into docs/design/rebuild', ['--stage9b2'], {STAGE9B2_SHOTS: 'docs/design/rebuild'}], ['stage 9b part 2 into the repository root', ['--stage9b2'], {STAGE9B2_SHOTS: '.'}], ['stage 9b part 2 into a new folder in the repository', ['--stage9b2'], {STAGE9B2_SHOTS: 'docs/design/rebuild/mine'}],
  ['stage 9b part 2 into the baseline folder', ['--stage9b2'], {STAGE9B2_SHOTS: 'docs/design/rebuild/baseline'}], ['stage 9b part 2 into docs', ['--stage9b2'], {STAGE9B2_SHOTS: 'docs'}],
  ['stage 9b part 2 with stage 9b', ['--stage9b2', '--stage9b'], {}], ['stage 9b with stage 9b part 2', ['--stage9b', '--stage9b2'], {}], ['stage 9b part 2 with stage 5', ['--stage9b2', '--stage5'], {}], ['stage 9b part 2 with stage 9s', ['--stage9b2', '--stage9s'], {}],
  ['stage 9b into stage 9b part 2', ['--stage9b'], {STAGE9B_SHOTS: 'docs/design/rebuild/stage9b-2'}], ['stage 9s into stage 9b part 2', ['--stage9s'], {STAGE9S_SHOTS: 'docs/design/rebuild/stage9b-2'}], ['stage 7 into stage 9b part 2', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage9b-2'}],
  ['stage 8 into stage 9b part 2', ['--stage8'], {STAGE8_SHOTS: 'docs/design/rebuild/stage9b-2'}], ['stage 9b into a subfolder of stage 9b part 2', ['--stage9b'], {STAGE9B_SHOTS: 'docs/design/rebuild/stage9b-2/x'}],
  ['stage 9b part 3 into stage 9b part 2', ['--stage9b3'], {STAGE9B3_SHOTS: 'docs/design/rebuild/stage9b-2'}], ['stage 9b part 3 into stage 9b', ['--stage9b3'], {STAGE9B3_SHOTS: 'docs/design/rebuild/stage9b'}], ['stage 9b part 3 into stage 1', ['--stage9b3'], {STAGE9B3_SHOTS: 'docs/design/rebuild/stage1'}],
  ['stage 9b part 3 into ../stage9b-2', ['--stage9b3'], {STAGE9B3_SHOTS: 'docs/design/rebuild/stage9b-3/../stage9b-2'}], ['stage 9b part 3 into a subfolder of stage 9b part 2', ['--stage9b3'], {STAGE9B3_SHOTS: 'docs/design/rebuild/stage9b-2/x'}],
  ['stage 9b part 3 into docs/design/rebuild', ['--stage9b3'], {STAGE9B3_SHOTS: 'docs/design/rebuild'}], ['stage 9b part 3 into the repository root', ['--stage9b3'], {STAGE9B3_SHOTS: '.'}], ['stage 9b part 3 into a new folder in the repository', ['--stage9b3'], {STAGE9B3_SHOTS: 'docs/design/rebuild/mine'}],
  ['stage 9b part 3 into the baseline folder', ['--stage9b3'], {STAGE9B3_SHOTS: 'docs/design/rebuild/baseline'}], ['stage 9b part 3 into docs', ['--stage9b3'], {STAGE9B3_SHOTS: 'docs'}],
  ['stage 9b part 3 with stage 9b part 2', ['--stage9b3', '--stage9b2'], {}], ['stage 9b part 2 with stage 9b part 3', ['--stage9b2', '--stage9b3'], {}], ['stage 9b part 3 with stage 9b', ['--stage9b3', '--stage9b'], {}], ['stage 9b part 3 with stage 5', ['--stage9b3', '--stage5'], {}],
  ['stage 9b part 2 into stage 9b part 3', ['--stage9b2'], {STAGE9B2_SHOTS: 'docs/design/rebuild/stage9b-3'}], ['stage 9b into stage 9b part 3', ['--stage9b'], {STAGE9B_SHOTS: 'docs/design/rebuild/stage9b-3'}], ['stage 7 into stage 9b part 3', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage9b-3'}],
  ['stage 9s into stage 9b part 3', ['--stage9s'], {STAGE9S_SHOTS: 'docs/design/rebuild/stage9b-3'}], ['stage 9b part 2 into a subfolder of stage 9b part 3', ['--stage9b2'], {STAGE9B2_SHOTS: 'docs/design/rebuild/stage9b-3/x'}],
  ['stage 9b part 4 into stage 9b part 3', ['--stage9b4'], {STAGE9B4_SHOTS: 'docs/design/rebuild/stage9b-3'}], ['stage 9b part 4 into stage 9b', ['--stage9b4'], {STAGE9B4_SHOTS: 'docs/design/rebuild/stage9b'}], ['stage 9b part 4 into stage 1', ['--stage9b4'], {STAGE9B4_SHOTS: 'docs/design/rebuild/stage1'}],
  ['stage 9b part 4 into ../stage9b-3', ['--stage9b4'], {STAGE9B4_SHOTS: 'docs/design/rebuild/stage9b-4/../stage9b-3'}], ['stage 9b part 4 into a subfolder of stage 9b part 3', ['--stage9b4'], {STAGE9B4_SHOTS: 'docs/design/rebuild/stage9b-3/x'}],
  ['stage 9b part 4 into docs/design/rebuild', ['--stage9b4'], {STAGE9B4_SHOTS: 'docs/design/rebuild'}], ['stage 9b part 4 into the repository root', ['--stage9b4'], {STAGE9B4_SHOTS: '.'}], ['stage 9b part 4 into a new folder in the repository', ['--stage9b4'], {STAGE9B4_SHOTS: 'docs/design/rebuild/mine'}],
  ['stage 9b part 4 into the baseline folder', ['--stage9b4'], {STAGE9B4_SHOTS: 'docs/design/rebuild/baseline'}], ['stage 9b part 4 into docs', ['--stage9b4'], {STAGE9B4_SHOTS: 'docs'}],
  ['stage 9b part 4 with stage 9b part 3', ['--stage9b4', '--stage9b3'], {}], ['stage 9b part 3 with stage 9b part 4', ['--stage9b3', '--stage9b4'], {}], ['stage 9b part 4 with stage 9b', ['--stage9b4', '--stage9b'], {}], ['stage 9b part 4 with stage 5', ['--stage9b4', '--stage5'], {}],
  ['stage 9b part 3 into stage 9b part 4', ['--stage9b3'], {STAGE9B3_SHOTS: 'docs/design/rebuild/stage9b-4'}], ['stage 9b into stage 9b part 4', ['--stage9b'], {STAGE9B_SHOTS: 'docs/design/rebuild/stage9b-4'}], ['stage 7 into stage 9b part 4', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage9b-4'}],
  ['stage 9b part 3 into a subfolder of stage 9b part 4', ['--stage9b3'], {STAGE9B3_SHOTS: 'docs/design/rebuild/stage9b-4/x'}],
  ['stage 9c into stage 9b part 4', ['--stage9c'], {STAGE9C_SHOTS: 'docs/design/rebuild/stage9b-4'}], ['stage 9c into stage 7', ['--stage9c'], {STAGE9C_SHOTS: 'docs/design/rebuild/stage7'}], ['stage 9c into ../stage7', ['--stage9c'], {STAGE9C_SHOTS: 'docs/design/rebuild/stage9c/../stage7'}],
  ['stage 9c into docs/design/rebuild', ['--stage9c'], {STAGE9C_SHOTS: 'docs/design/rebuild'}], ['stage 9c into the repository root', ['--stage9c'], {STAGE9C_SHOTS: '.'}], ['stage 9c with stage 7', ['--stage9c', '--stage7'], {}],
  ['stage 9b part 4 into stage 9c', ['--stage9b4'], {STAGE9B4_SHOTS: 'docs/design/rebuild/stage9c'}], ['stage 7 into a subfolder of stage 9c', ['--stage7'], {STAGE7_SHOTS: 'docs/design/rebuild/stage9c/x'}]]) {
  try { c.shotsPlan(argv, env); bad[name] = 'allowed'; } catch (e) { bad[name] = 'refused'; }
}
let scratch;
try { scratch = rel(c.shotsPlan(['--stage7'], {STAGE7_SHOTS: '/tmp/some-scratch-folder'}).dir); } catch (e) { scratch = 'refused'; }
console.log(JSON.stringify({out, bad, scratch}));
"""
    r = _node(script)
    assert r.returncode == 0, r.stderr
    got = json.loads(r.stdout)
    assert got["out"] == {"none": "docs/design/rebuild/stage1", "--stage5": "docs/design/rebuild/stage5", "--stage6": "docs/design/rebuild/stage6", "--stage7": "docs/design/rebuild/stage7", "--stage8": "docs/design/rebuild/stage8", "--stage8b": "docs/design/rebuild/stage8b", "--stage9": "docs/design/rebuild/stage9", "--stage9s": "docs/design/rebuild/stage9s", "--stage9b": "docs/design/rebuild/stage9b", "--stage9b2": "docs/design/rebuild/stage9b-2", "--stage9b3": "docs/design/rebuild/stage9b-3", "--stage9b4": "docs/design/rebuild/stage9b-4", "--stage9c": "docs/design/rebuild/stage9c"}
    assert set(got["bad"].values()) == {"refused"}, got["bad"]
    assert got["scratch"].endswith("some-scratch-folder"), got["scratch"]   # a scratch folder outside the five is allowed


@only_node
def test_clearing_removes_only_the_jpg_files_directly_in_the_folder(tmp_path):
    d = tmp_path / "shots"
    (d / "sub").mkdir(parents=True)
    for name in ("a.jpg", "b.jpg", "keep.png", "README.md", "c.jpeg"):
        (d / name).write_text(name)
    (d / "sub" / "deep.jpg").write_text("deep")
    r = _node(f"const c = require('./tools/next_check.js'); console.log(c.clearShots({json.dumps(str(d))}));")
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "2" and sorted(p.name for p in d.iterdir()) == ["README.md", "c.jpeg", "keep.png", "sub"] and (d / "sub" / "deep.jpg").exists()


@only_node
def test_stage_7_clears_only_the_strategy_pictures_it_makes(tmp_path):
    d = tmp_path / "shots"
    d.mkdir()
    for name in ("strategy-full-1440.jpg", "strategy-old-1440.jpg", "overview-1440.jpg", "gallery-1440.jpg", "strategy-x.png", "mystrategy-1.jpg", "README.md"):
        (d / name).write_text(name)
    r = _node(f"const c = require('./tools/next_check.js'); console.log(c.clearShots({json.dumps(str(d))}, c.STAGE7_FILES));")
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "2" and sorted(p.name for p in d.iterdir()) == ["README.md", "gallery-1440.jpg", "mystrategy-1.jpg", "overview-1440.jpg", "strategy-x.png"]


@only_node
def test_stage_8_clears_only_the_replay_pictures_it_makes(tmp_path):
    d = tmp_path / "shots"
    d.mkdir()
    for name in ("replay-open-stepped-1440.jpg", "replay-ended-768.jpg", "replay-1440.jpg.bak", "overview-1440.jpg", "strategy-full-1440.jpg", "replay-x.png", "myreplay-1.jpg", "README.md"):
        (d / name).write_text(name)
    r = _node(f"const c = require('./tools/next_check.js'); console.log(c.clearShots({json.dumps(str(d))}, c.STAGE8_FILES));")
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "2" and sorted(p.name for p in d.iterdir()) == ["README.md", "myreplay-1.jpg", "overview-1440.jpg", "replay-1440.jpg.bak", "replay-x.png", "strategy-full-1440.jpg"]


def _digest(folder: Path):
    return {p.relative_to(folder).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(folder.rglob("*")) if p.is_file()}


def _tree_copy(tmp_path):
    """A scratch copy of the tree (its own sample dashboard, its own state folder)."""
    copy = tmp_path / "tree"
    skip = shutil.ignore_patterns(".git", "__pycache__", ".superpowers", "node_modules", ".venv", "*.pyc", ".pytest_cache", ".mypy_cache", ".ruff_cache")

    def ignore(folder, names):   # the top-level state folder only: trading_agent/ui/next/state/ is code
        return set(skip(folder, names)) | ({"state"} if Path(folder) == ROOT and "state" in names else set())
    shutil.copytree(ROOT, copy, ignore=ignore)
    return copy, copy / "docs" / "design" / "rebuild"


def _run_shots(copy, flag, extra_env=None):
    env = {k: v for k, v in os.environ.items() if not k.lower().endswith("_proxy")}
    env.update(extra_env or {})
    return subprocess.run([NODE, "tools/next_check.js", flag, "--shots"], capture_output=True, text=True, cwd=copy, env=env, timeout=900)


@only_node
def test_stage_9_clears_only_the_health_pictures_it_makes(tmp_path):
    d = tmp_path / "shots"
    d.mkdir()
    for name in ("health-healthy-1440.jpg", "health-fold-open-390.jpg", "health-x.png", "screener-complete-1440.jpg", "overview-1440.jpg", "myhealth-1.jpg", "README.md"):
        (d / name).write_text(name)
    r = _node(f"const c = require('./tools/next_check.js'); console.log(c.clearShots({json.dumps(str(d))}, c.STAGE9_FILES));")
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "2" and sorted(p.name for p in d.iterdir()) == ["README.md", "health-x.png", "myhealth-1.jpg", "overview-1440.jpg", "screener-complete-1440.jpg"]


@only_node
def test_stage_8b_clears_only_the_screener_pictures_it_makes(tmp_path):
    d = tmp_path / "shots"
    d.mkdir()
    for name in ("screener-complete-1440.jpg", "screener-drawer-768.jpg", "screener-x.png", "overview-1440.jpg", "replay-ended-768.jpg", "myscreener-1.jpg", "README.md"):
        (d / name).write_text(name)
    r = _node(f"const c = require('./tools/next_check.js'); console.log(c.clearShots({json.dumps(str(d))}, c.STAGE8B_FILES));")
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "2" and sorted(p.name for p in d.iterdir()) == ["README.md", "myscreener-1.jpg", "overview-1440.jpg", "replay-ended-768.jpg", "screener-x.png"]


@needs_node
def test_a_real_stage_7_shots_run_leaves_the_other_stages_folders_byte_identical(tmp_path):
    copy, rebuild = _tree_copy(tmp_path)
    stages = {n: rebuild / n for n in ("stage1", "stage5", "stage6", "stage8", "stage8b", "stage9", "stage9s", "stage9b", "stage9b-2", "stage9b-3", "stage9b-4")}
    assert all(p.is_dir() and any(p.glob("*.jpg")) for p in stages.values())
    before = {n: _digest(p) for n, p in stages.items()}
    shutil.rmtree(rebuild / "stage7", ignore_errors=True)
    r = _run_shots(copy, "--stage7")
    assert r.returncode == 0, r.stdout[-4000:] + r.stderr[-4000:]
    after = {n: _digest(p) for n, p in stages.items()}
    assert after == before, "a stage 7 run changed another stage's folder"
    made = sorted(p.name for p in (rebuild / "stage7").glob("*.jpg"))
    assert len(made) == 16 and all(n.startswith("strategy-") for n in made) and sum((rebuild / "stage7" / n).stat().st_size for n in made) < 7 * 1024 * 1024
    assert not list((rebuild / "stage7").glob("*.png"))


@needs_node
def test_a_real_stage_8_shots_run_writes_only_replay_pictures_into_stage_8_and_leaves_every_other_folder_byte_identical(tmp_path):
    """A narrow run (two states, through STAGE8_ONLY): the whole run takes ten minutes and the plan of what it may touch is the same."""
    copy, rebuild = _tree_copy(tmp_path)
    stages = {n: rebuild / n for n in ("stage1", "stage5", "stage6", "stage7", "stage8b", "stage9", "stage9s", "stage9b", "stage9b-2", "stage9b-3", "stage9b-4")}
    assert all(p.is_dir() and any(p.glob("*.jpg")) for p in stages.values())
    before = {n: _digest(p) for n, p in stages.items()}
    keep = rebuild / "stage8" / "README.md"
    readme = keep.read_bytes() if keep.exists() else None
    (rebuild / "stage8" / "not-a-replay-picture.jpg").write_bytes(b"x")   # survives: only replay-*.jpg is cleared
    r = _run_shots(copy, "--stage8", {"STAGE8_ONLY": "open-stepped,ended"})
    assert r.returncode == 3 and "PARTIAL RUN" in r.stdout and "FAILED" not in r.stdout, r.stdout[-4000:] + r.stderr[-4000:]   # a narrowed run passes its states but is never the OK run
    assert {n: _digest(p) for n, p in stages.items()} == before, "a stage 8 run changed another stage's folder"
    made = sorted(p.name for p in (rebuild / "stage8").glob("replay-*.jpg"))
    assert made == sorted(f"replay-{n}-{w}.jpg" for n in ("open-stepped", "ended") for w in (1440, 1024, 768)), made
    assert (rebuild / "stage8" / "not-a-replay-picture.jpg").exists()
    assert readme is None or keep.read_bytes() == readme
    assert not list((rebuild / "stage8").glob("*.png"))


@needs_node
def test_a_real_stage_8b_shots_run_writes_only_screener_pictures_into_stage_8b_and_leaves_every_other_folder_byte_identical(tmp_path):
    """A narrow run (two states, through STAGE8B_ONLY): the whole run takes a long time and the plan of what it may touch is the same."""
    copy, rebuild = _tree_copy(tmp_path)
    stages = {n: rebuild / n for n in ("stage1", "stage5", "stage6", "stage7", "stage8", "stage9", "stage9s", "stage9b", "stage9b-2", "stage9b-3", "stage9b-4")}
    assert all(p.is_dir() and any(p.glob("*.jpg")) for p in stages.values())
    before = {n: _digest(p) for n, p in stages.items()}
    keep = rebuild / "stage8b" / "README.md"
    readme = keep.read_bytes() if keep.exists() else None
    (rebuild / "stage8b" / "not-a-screener-picture.jpg").write_bytes(b"x")   # survives: only screener-*.jpg is cleared
    r = _run_shots(copy, "--stage8b", {"STAGE8B_ONLY": "complete,stale"})
    assert r.returncode == 3 and "PARTIAL RUN" in r.stdout and "FAILED" not in r.stdout, r.stdout[-4000:] + r.stderr[-4000:]   # a narrowed run passes its states but is never the OK run
    assert {n: _digest(p) for n, p in stages.items()} == before, "a stage 8b run changed another stage's folder"
    made = sorted(p.name for p in (rebuild / "stage8b").glob("screener-*.jpg"))
    assert made == sorted([f"screener-complete-{w}.jpg" for w in (1440, 1024, 768, 390)] + ["screener-stale-1440.jpg"]), made
    assert (rebuild / "stage8b" / "not-a-screener-picture.jpg").exists()
    assert readme is None or keep.read_bytes() == readme
    assert not list((rebuild / "stage8b").glob("*.png"))


@needs_node
def test_a_real_stage_9_shots_run_writes_only_health_pictures_into_stage_9_and_leaves_every_other_folder_byte_identical(tmp_path):
    """A narrow run (two states, through STAGE9_ONLY, no flows): the plan of what it may touch is the same as for the whole run."""
    copy, rebuild = _tree_copy(tmp_path)
    stages = {n: rebuild / n for n in ("stage1", "stage5", "stage6", "stage7", "stage8", "stage8b", "stage9s", "stage9b", "stage9b-2", "stage9b-3", "stage9b-4")}
    assert all(p.is_dir() and any(p.glob("*.jpg")) for p in stages.values())
    before = {n: _digest(p) for n, p in stages.items()}
    keep = rebuild / "stage9" / "README.md"
    readme = keep.read_bytes() if keep.exists() else None
    (rebuild / "stage9" / "not-a-health-picture.jpg").write_bytes(b"x")   # survives: only health-*.jpg is cleared
    r = _run_shots(copy, "--stage9", {"STAGE9_ONLY": "healthy,halted"})
    assert r.returncode == 3 and "PARTIAL RUN" in r.stdout and "FAILED" not in r.stdout, r.stdout[-4000:] + r.stderr[-4000:]   # a narrowed run passes its states but is never the OK run
    assert {n: _digest(p) for n, p in stages.items()} == before, "a stage 9 run changed another stage's folder"
    made = sorted(p.name for p in (rebuild / "stage9").glob("health-*.jpg"))
    assert made == sorted([f"health-healthy-{w}.jpg" for w in (1440, 1024, 390)] + [f"health-halted-{w}.jpg" for w in (1440, 768, 390)]), made
    assert (rebuild / "stage9" / "not-a-health-picture.jpg").exists()
    assert readme is None or keep.read_bytes() == readme
    assert not list((rebuild / "stage9").glob("*.png"))

@only_node
def test_stage_9s_clears_only_the_settings_pictures_it_makes(tmp_path):
    d = tmp_path / "shots"
    d.mkdir()
    for name in ("settings-plain-1440.jpg", "settings-real-confirm-1440.jpg", "settings-x.png", "health-healthy-1440.jpg", "overview-1440.jpg", "mysettings-1.jpg", "README.md"):
        (d / name).write_text(name)
    r = _node(f"const c = require('./tools/next_check.js'); console.log(c.clearShots({json.dumps(str(d))}, c.STAGE9S_FILES));")
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "2" and sorted(p.name for p in d.iterdir()) == ["README.md", "health-healthy-1440.jpg", "mysettings-1.jpg", "overview-1440.jpg", "settings-x.png"]


@needs_node
def test_a_real_stage_9s_shots_run_writes_only_settings_pictures_into_stage_9s_and_leaves_every_other_folder_byte_identical(tmp_path):
    """A narrow run (two states, through STAGE9S_ONLY, no flows): the plan of what it may touch is the same as for the whole run."""
    copy, rebuild = _tree_copy(tmp_path)
    stages = {n: rebuild / n for n in ("stage1", "stage5", "stage6", "stage7", "stage8", "stage8b", "stage9", "stage9b", "stage9b-2", "stage9b-3", "stage9b-4")}
    assert all(p.is_dir() and any(p.glob("*.jpg")) for p in stages.values())
    before = {n: _digest(p) for n, p in stages.items()}
    (rebuild / "stage9s").mkdir(exist_ok=True)
    keep = rebuild / "stage9s" / "README.md"
    readme = keep.read_bytes() if keep.exists() else None
    (rebuild / "stage9s" / "not-a-settings-picture.jpg").write_bytes(b"x")   # survives: only settings-*.jpg is cleared
    r = _run_shots(copy, "--stage9s", {"STAGE9S_ONLY": "bad_email,mixed"})
    assert r.returncode == 3 and "PARTIAL RUN" in r.stdout and "FAILED" not in r.stdout, r.stdout[-4000:] + r.stderr[-4000:]   # a narrowed run passes its states but is never the OK run
    assert {n: _digest(p) for n, p in stages.items()} == before, "a stage 9s run changed another stage's folder"
    made = sorted(p.name for p in (rebuild / "stage9s").glob("settings-*.jpg"))
    assert made == ["settings-bad-email-1440.jpg", "settings-mixed-1440.jpg"], made
    assert (rebuild / "stage9s" / "not-a-settings-picture.jpg").exists()
    assert readme is None or keep.read_bytes() == readme
    assert not list((rebuild / "stage9s").glob("*.png"))


@only_node
def test_stage_9b_clears_only_the_practice_pictures_it_makes(tmp_path):
    d = tmp_path / "shots"
    d.mkdir()
    for name in ("practice-positions-1440.jpg", "practice-buy-confirm-390.jpg", "practice-x.png", "settings-plain-1440.jpg", "overview-1440.jpg", "mypractice-1.jpg", "README.md"):
        (d / name).write_text(name)
    r = _node(f"const c = require('./tools/next_check.js'); console.log(c.clearShots({json.dumps(str(d))}, c.STAGE9B_FILES));")
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "2" and sorted(p.name for p in d.iterdir()) == ["README.md", "mypractice-1.jpg", "overview-1440.jpg", "practice-x.png", "settings-plain-1440.jpg"]


@needs_node
def test_a_real_stage_9b_shots_run_writes_only_practice_pictures_into_stage_9b_and_leaves_every_other_folder_byte_identical(tmp_path):
    """A narrow run (two states, through STAGE9B_ONLY): the plan of what it may touch is the same as for the whole run."""
    copy, rebuild = _tree_copy(tmp_path)
    stages = {n: rebuild / n for n in ("stage1", "stage5", "stage6", "stage7", "stage8", "stage8b", "stage9", "stage9s", "stage9b-2", "stage9b-3", "stage9b-4")}
    assert all(p.is_dir() and any(p.glob("*.jpg")) for p in stages.values())
    before = {n: _digest(p) for n, p in stages.items()}
    (rebuild / "stage9b").mkdir(exist_ok=True)
    keep = rebuild / "stage9b" / "README.md"
    readme = keep.read_bytes() if keep.exists() else None
    (rebuild / "stage9b" / "not-a-practice-picture.jpg").write_bytes(b"x")   # survives: only practice-*.jpg is cleared
    r = _run_shots(copy, "--stage9b", {"STAGE9B_ONLY": "health,copy_confirm"})
    assert r.returncode == 3 and "PARTIAL RUN" in r.stdout and "FAILED" not in r.stdout, r.stdout[-4000:] + r.stderr[-4000:]   # a narrowed run passes its states but is never the OK run
    assert {n: _digest(p) for n, p in stages.items()} == before, "a stage 9b run changed another stage's folder"
    made = sorted(p.name for p in (rebuild / "stage9b").glob("practice-*.jpg"))
    assert made == sorted(["practice-health-1440.jpg"] + [f"practice-copy-confirm-{w}.jpg" for w in (1440, 1024, 768, 390)]), made
    assert (rebuild / "stage9b" / "not-a-practice-picture.jpg").exists()
    assert readme is None or keep.read_bytes() == readme
    assert not list((rebuild / "stage9b").glob("*.png"))


@only_node
def test_stage_9b_part_2_clears_only_the_pictures_it_makes(tmp_path):
    d = tmp_path / "shots"
    d.mkdir()
    for name in ("part2-cards-1440.jpg", "part2-paper-confirm-390.jpg", "part2-x.png", "practice-positions-1440.jpg", "overview-1440.jpg", "mypart2-1.jpg", "README.md"):
        (d / name).write_text(name)
    r = _node(f"const c = require('./tools/next_check.js'); console.log(c.clearShots({json.dumps(str(d))}, c.STAGE9B2_FILES));")
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "2" and sorted(p.name for p in d.iterdir()) == ["README.md", "mypart2-1.jpg", "overview-1440.jpg", "part2-x.png", "practice-positions-1440.jpg"]


@needs_node
def test_a_real_stage_9b_part_2_shots_run_writes_only_its_pictures_into_stage_9b_2_and_leaves_every_other_folder_byte_identical(tmp_path):
    """A narrow run (two states, through STAGE9B2_ONLY): the plan of what it may touch is the same as for the whole run."""
    copy, rebuild = _tree_copy(tmp_path)
    stages = {n: rebuild / n for n in ("stage1", "stage5", "stage6", "stage7", "stage8", "stage8b", "stage9", "stage9s", "stage9b", "stage9b-3", "stage9b-4")}
    assert all(p.is_dir() and any(p.glob("*.jpg")) for p in stages.values())
    before = {n: _digest(p) for n, p in stages.items()}
    (rebuild / "stage9b-2").mkdir(exist_ok=True)
    keep = rebuild / "stage9b-2" / "README.md"
    readme = keep.read_bytes() if keep.exists() else None
    (rebuild / "stage9b-2" / "not-a-part-2-picture.jpg").write_bytes(b"x")   # survives: only part2-*.jpg is cleared
    r = _run_shots(copy, "--stage9b2", {"STAGE9B2_ONLY": "lookup,restored"})
    assert r.returncode == 3 and "PARTIAL RUN" in r.stdout and "FAILED" not in r.stdout, r.stdout[-4000:] + r.stderr[-4000:]   # a narrowed run passes its states but is never the OK run
    assert {n: _digest(p) for n, p in stages.items()} == before, "a stage 9b part 2 run changed another stage's folder"
    made = sorted(p.name for p in (rebuild / "stage9b-2").glob("part2-*.jpg"))
    assert made == sorted([f"part2-{n}-{w}.jpg" for n in ("lookup", "drawer") for w in (1440, 1024, 768, 390)] + ["part2-restored-1440.jpg", "part2-restored-390.jpg"]), made
    assert (rebuild / "stage9b-2" / "not-a-part-2-picture.jpg").exists()
    assert readme is None or keep.read_bytes() == readme
    assert not list((rebuild / "stage9b-2").glob("*.png"))


@only_node
def test_stage_9b_part_3_clears_only_the_pictures_it_makes(tmp_path):
    d = tmp_path / "shots"
    d.mkdir()
    for name in ("part3-dialog-1440.jpg", "part3-answer-live-390.jpg", "part3-x.png", "part2-cards-1440.jpg", "overview-1440.jpg", "mypart3-1.jpg", "README.md"):
        (d / name).write_text(name)
    r = _node(f"const c = require('./tools/next_check.js'); console.log(c.clearShots({json.dumps(str(d))}, c.STAGE9B3_FILES));")
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "2" and sorted(p.name for p in d.iterdir()) == ["README.md", "mypart3-1.jpg", "overview-1440.jpg", "part2-cards-1440.jpg", "part3-x.png"]


@needs_node
def test_a_real_stage_9b_part_3_shots_run_writes_only_its_pictures_into_stage_9b_3_and_leaves_every_other_folder_byte_identical(tmp_path):
    """A narrow run (two states, through STAGE9B3_ONLY): the plan of what it may touch is the same as for the whole run."""
    copy, rebuild = _tree_copy(tmp_path)
    stages = {n: rebuild / n for n in ("stage1", "stage5", "stage6", "stage7", "stage8", "stage8b", "stage9", "stage9s", "stage9b", "stage9b-2", "stage9b-4")}
    assert all(p.is_dir() and any(p.glob("*.jpg")) for p in stages.values())
    before = {n: _digest(p) for n, p in stages.items()}
    (rebuild / "stage9b-3").mkdir(exist_ok=True)
    keep = rebuild / "stage9b-3" / "README.md"
    readme = keep.read_bytes() if keep.exists() else None
    (rebuild / "stage9b-3" / "not-a-part-3-picture.jpg").write_bytes(b"x")   # survives: only part3-*.jpg is cleared
    r = _run_shots(copy, "--stage9b3", {"STAGE9B3_ONLY": "waiting,refused"})
    assert r.returncode == 3 and "PARTIAL RUN" in r.stdout and "FAILED" not in r.stdout, r.stdout[-4000:] + r.stderr[-4000:]   # a narrowed run passes its states but is never the OK run
    assert {n: _digest(p) for n, p in stages.items()} == before, "a stage 9b part 3 run changed another stage's folder"
    made = sorted(p.name for p in (rebuild / "stage9b-3").glob("part3-*.jpg"))
    assert made == sorted(f"part3-{n}-{w}.jpg" for n in ("waiting", "asking-box", "refused") for w in (1440, 390)), made
    assert (rebuild / "stage9b-3" / "not-a-part-3-picture.jpg").exists()
    assert readme is None or keep.read_bytes() == readme
    assert not list((rebuild / "stage9b-3").glob("*.png"))


@only_node
def test_stage_9b_part_4_clears_only_the_pictures_it_makes(tmp_path):
    d = tmp_path / "shots"
    d.mkdir()
    for name in ("part4-stock-1440.jpg", "part4-us-390.jpg", "part4-x.png", "part3-dialog-1440.jpg", "overview-1440.jpg", "mypart4-1.jpg", "README.md"):
        (d / name).write_text(name)
    r = _node(f"const c = require('./tools/next_check.js'); console.log(c.clearShots({json.dumps(str(d))}, c.STAGE9B4_FILES));")
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "2" and sorted(p.name for p in d.iterdir()) == ["README.md", "mypart4-1.jpg", "overview-1440.jpg", "part3-dialog-1440.jpg", "part4-x.png"]


@needs_node
def test_a_real_stage_9b_part_4_shots_run_writes_only_its_pictures_into_stage_9b_4_and_leaves_every_other_folder_byte_identical(tmp_path):
    """A narrow run (two states, through STAGE9B4_ONLY): the plan of what it may touch is the same as for the whole run."""
    copy, rebuild = _tree_copy(tmp_path)
    stages = {n: rebuild / n for n in ("stage1", "stage5", "stage6", "stage7", "stage8", "stage8b", "stage9", "stage9s", "stage9b", "stage9b-2", "stage9b-3")}
    assert all(p.is_dir() and any(p.glob("*.jpg")) for p in stages.values())
    before = {n: _digest(p) for n, p in stages.items()}
    (rebuild / "stage9b-4").mkdir(exist_ok=True)
    keep = rebuild / "stage9b-4" / "README.md"
    readme = keep.read_bytes() if keep.exists() else None
    (rebuild / "stage9b-4" / "not-a-part-4-picture.jpg").write_bytes(b"x")   # survives: only part4-*.jpg is cleared
    r = _run_shots(copy, "--stage9b4", {"STAGE9B4_ONLY": "us,exports"})
    assert r.returncode == 3 and "PARTIAL RUN" in r.stdout and "FAILED" not in r.stdout, r.stdout[-4000:] + r.stderr[-4000:]   # a narrowed run passes its states but is never the OK run
    assert {n: _digest(p) for n, p in stages.items()} == before, "a stage 9b part 4 run changed another stage's folder"
    made = sorted(p.name for p in (rebuild / "stage9b-4").glob("part4-*.jpg"))
    assert made == sorted(f"part4-{n}-{w}.jpg" for n in ("us", "export-screen", "export-deals") for w in (1440, 1024, 768, 390)), made
    assert (rebuild / "stage9b-4" / "not-a-part-4-picture.jpg").exists()
    assert readme is None or keep.read_bytes() == readme
    assert not list((rebuild / "stage9b-4").glob("*.png"))


@needs_node
def test_a_real_stage_9c_shots_run_writes_only_its_pictures_into_stage_9c_and_leaves_every_other_folder_byte_identical(tmp_path):
    copy, rebuild = _tree_copy(tmp_path)
    stages = {n: rebuild / n for n in ("stage1", "stage5", "stage6", "stage7", "stage8", "stage8b", "stage9", "stage9s", "stage9b", "stage9b-2", "stage9b-3", "stage9b-4")}
    before = {n: _digest(p) for n, p in stages.items()}
    (rebuild / "stage9c").mkdir(exist_ok=True)
    (rebuild / "stage9c" / "not-a-run-picture.jpg").write_bytes(b"x")   # survives: only run-*.jpg is cleared
    r = _run_shots(copy, "--stage9c", {"STAGE9C_ONLY": "closed,cancelled"})
    assert r.returncode == 3 and "PARTIAL RUN" in r.stdout and "FAILED" not in r.stdout, r.stdout[-4000:] + r.stderr[-4000:]
    assert {n: _digest(p) for n, p in stages.items()} == before, "a stage 9c run changed another stage's folder"
    assert sorted(p.name for p in (rebuild / "stage9c").glob("run-*.jpg")) == ["run-closed-1440.jpg", "run-closed-390.jpg"]
    assert (rebuild / "stage9c" / "not-a-run-picture.jpg").exists()
