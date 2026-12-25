"""タグの付いた版を GitHub のリリースに載せる。リリースは新しい3つだけ残し、古いものは消す（タグとコードの記録は残る）。
使い方: 版を上げてコミット → git tag 0.6.0 → git push origin main --tags → python release.py 0.6.0"""
import pathlib, re, subprocess, sys, tempfile
REPO = "hosoken3/obsidian-taskchute-otasuke"
KEEP = 3
FILES = ["main.js", "manifest.json", "styles.css"]
here = pathlib.Path(__file__).parent

def run(*cmd):
    return subprocess.run(cmd, cwd=here, check=True, stdout=subprocess.PIPE).stdout

def releases():
    out = run("gh", "release", "list", "--repo", REPO, "--limit", "100", "--json", "tagName", "--jq", ".[].tagName")
    return sorted(out.decode().split(), key=lambda v: [int(n) for n in v.split(".")], reverse=True)

ver = sys.argv[1]
if not re.fullmatch(r"\d+\.\d+\.\d+", ver):
    sys.exit("版は 0.6.0 の形で書く")
row = re.search(rf"^\| {re.escape(ver)} \| (.+?) \|$", (here / "README.md").read_text(encoding="utf-8"), re.M)
if not row:
    sys.exit(f"README の版の表に {ver} が無い")
with tempfile.TemporaryDirectory() as tmp:
    paths = []
    for name in FILES:  # 手元ではなく、タグの時点の中身を載せる
        path = pathlib.Path(tmp, name)
        path.write_bytes(run("git", "show", f"{ver}:{name}"))
        paths.append(str(path))
    run("gh", "release", "create", ver, *paths, "--repo", REPO, "--verify-tag", "--title", ver, "--notes", row[1])
for old in releases()[KEEP:]:
    run("gh", "release", "delete", old, "--repo", REPO, "--yes")
    print("古いリリースを消した", old)
print("今のリリース", *releases())
