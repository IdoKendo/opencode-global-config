"""Collect review evidence without changing the checkout."""

import argparse
import json
import os
import re
import stat
import subprocess
import sys
from functools import partial
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import unquote
from urllib.parse import urlsplit


def git(*args, env=None, data=None, errors="replace"):
    return subprocess.run(
        ["git", *args], stdin=subprocess.DEVNULL if data is None else None,
        input=data, capture_output=True, check=True, env=env,
    ).stdout.decode("utf-8", errors=errors)


def config(key):
    try:
        return git("config", "--get", key).strip()
    except subprocess.CalledProcessError as error:
        if error.returncode == 1:
            return ""
        raise


def resolve_target(ref, override):
    if ref and re.match(r"https?://", ref, re.I):
        url = urlsplit(ref)
        match = re.fullmatch(r"/(.+?)/(-/merge_requests|pull)/(\d+)(?:/.*)?", url.path)
        if not match or not url.hostname or url.username is not None:
            raise ValueError("Expected a pull request or merge request URL.")
        project, kind, number = match.groups()
        provider = "github" if kind == "pull" else "gitlab"
        if override and provider != override:
            raise ValueError("URL and --provider disagree.")
        return provider, url.netloc, unquote(project), number

    current = git("branch", "--show-current").strip()
    if not current and not ref:
        raise ValueError("Detached HEAD: specify a change URL, number, or branch.")
    number = ref and ref.isdecimal()
    branch = ref if ref and not number else current
    remote = branch and config(f"branch.{branch}.remote")
    upstream = remote and config(f"branch.{branch}.merge").removeprefix("refs/heads/")
    if not remote or remote == ".":
        remotes = git("remote").splitlines()
        if "origin" in remotes:
            remote = "origin"
        elif len(remotes) == 1:
            remote = remotes[0]
        else:
            raise ValueError("Cannot select a remote. Specify the change URL.")
    raw = git("remote", "get-url", remote).strip()
    scp = "://" not in raw and re.fullmatch(r"(?:[^@/]+@)?([^:/]+):(.+)", raw)
    url = urlsplit(f"ssh://{scp[1]}/{scp[2]}" if scp else raw)
    host = url.hostname
    if not host:
        raise ValueError("Remote has no host. Specify the change URL.")
    if url.scheme != "ssh" and url.port:
        host = f"{host}:{url.port}"
    provider = override or {"github.com": "github", "gitlab.com": "gitlab"}.get(host)
    if not provider:
        raise ValueError(
            f"Unknown provider for {host}; specify --provider github or gitlab."
        )
    return (
        provider,
        host,
        url.path.strip("/").removesuffix(".git"),
        ref if number else upstream or branch,
    )


DIFF = ("diff", "--no-ext-diff", "--no-textconv", "--find-renames")
OBJECT_ID = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})")


def patch(run_git, *revisions):
    return run_git(*DIFF, "--stat", "--patch", "--no-color", *revisions, "--")


def tracked_diff(run_git, *revisions):
    fields = iter(run_git(*DIFF, "--name-status", "-z", *revisions, "--").split("\0"))
    files = []
    for status in fields:
        if not status:
            break
        old = next(fields)
        path = next(fields) if status.startswith(("R", "C")) else old
        entry = {"path": path, "status": status, "url": None}
        if old != path:
            entry["oldPath"] = old
        files.append(entry)
    return files, patch(run_git, *revisions)


def local_diff(change, file_url):
    head = change["head"]
    if not all(OBJECT_ID.fullmatch(sha) for sha in (change["base"], head)):
        return None
    try:
        base = git("merge-base", change["base"], head).strip()
    except subprocess.CalledProcessError:
        return None
    files, diff = tracked_diff(git, base, head)
    for file in files:
        file["url"] = file_url(file["path"], base if file["status"] == "D" else head)
    return {"base": base, "files": files, "diff": diff, "warning": None}


def hosted_evidence(ref, override):
    from providers import collect

    provider, host, project, ref = resolve_target(ref, override)
    change = collect(provider, host, project, ref)
    fallback = change.pop("fallback_diff")
    evidence = local_diff(change, change.pop("file_url")) or fallback()
    return {"provider": provider, **change, **evidence}


def commit(run_git, ref):
    if not ref:
        raise ValueError("Expected a nonempty commit revision.")
    try:
        oid = run_git("rev-parse", "--verify", "--end-of-options", ref).strip()
        if not OBJECT_ID.fullmatch(oid):
            raise ValueError(f"Expected one local commit for {ref!r}.")
        return run_git("rev-parse", "--verify", f"{oid}^{{commit}}").strip()
    except subprocess.CalledProcessError as error:
        raise ValueError(f"Cannot resolve local commit {ref!r}.") from error


def disable_clean_filters(run_git, env):
    keys = run_git("config", "--null", "--name-only", "--list").split("\0")
    drivers = {key.removeprefix("filter.").rsplit(".", 1)[0] for key in keys
               if key.startswith("filter.") and key.endswith((".clean", ".process"))}
    env["GATHER_EMPTY_FILTER"] = ""
    options = []
    for driver in sorted(drivers):
        for key in ("clean", "process", "required"):
            options.append(f"--config-env=filter.{driver}.{key}=GATHER_EMPTY_FILTER")
    return partial(run_git, *options), drivers


def worktree_diff(run_git, root, out, base):
    outputs = {out / name for name in ("evidence.json", "summary.json", "overview.html")}
    status = run_git("status", "--porcelain=v1", "-z", "--renames", "--untracked-files=all")
    records = iter(status.split("\0"))
    files = []
    for record in records:
        if not record:
            break
        xy, path = record[:2], record[3:]
        if xy == "??":
            if root / path not in outputs:
                files.append({"path": path, "status": xy, "url": None, "layer": "untracked"})
            continue
        old = next(records) if "R" in xy or "C" in xy else None
        if xy in {"DD", "AU", "UD", "UA", "DU", "AA", "UU"}:
            xy = "UU"  # No single index version of an unmerged path.
        for status, layer in zip(xy, ("staged", "unstaged")):
            if status != " ":
                file = {"path": path, "status": status, "url": None, "layer": layer}
                if status in ("R", "C"):
                    file["oldPath"] = old
                files.append(file)

    staged = patch(run_git, "--cached", base) or "(no changes)\n"
    unstaged = patch(run_git) or "(no changes)\n"
    return files, f"Staged (HEAD to index):\n{staged}\nUnstaged (index to working tree):\n{unstaged}"


def check_destination(run_git, root, out, worktree_base):
    target = out / "evidence.json"
    if target.is_symlink():
        raise ValueError(f"Refusing to replace symbolic link {target}. Choose another output directory.")
    if root is None or not target.is_relative_to(root):
        return
    tree = [f"--with-tree={worktree_base}"] if worktree_base else []
    if run_git("--literal-pathspecs", "ls-files", "-z", *tree, "--", target.relative_to(root)):
        raise ValueError(f"Refusing to overwrite tracked file {target}. Choose another output directory.")
    if not target.exists():
        return
    flags = os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW
    with os.fdopen(os.open(target, flags), "rb") as previous:
        if not stat.S_ISREG(os.fstat(previous.fileno()).st_mode):
            raise ValueError(f"{target} is not a regular evidence file.")
        try:
            data = json.load(previous)
        except ValueError:
            data = None
    if not (isinstance(data, dict) and data.get("provider") in ("local", "github", "gitlab")
            and {"base", "head", "files", "diff"}.issubset(data)):
        raise ValueError(f"{target} is not prior review evidence. Choose another output directory.")


def display_local_bytes(files, diff, warnings):
    # Git paths need not be UTF-8. Keep the exact bytes alongside any escaped display path.
    invalid_bytes = re.compile(r"[\udc80-\udcff]")
    for file in files:
        for key in ("path", "oldPath"):
            if invalid_bytes.search(file.get(key, "")):
                raw = os.fsencode(file[key])
                file[key + "Bytes"] = raw.hex()
                file[key] = raw.decode("utf-8", errors="backslashreplace")
    if any("pathBytes" in file or "oldPathBytes" in file for file in files):
        warnings.append("Non-UTF-8 path bytes are escaped; their exact hex values accompany the affected paths.")
    if invalid_bytes.search(diff):
        warnings.append("Non-UTF-8 patch bytes are shown as byte escapes.")
        return diff.encode("utf-8", errors="surrogateescape").decode("utf-8", errors="backslashreplace")
    return diff


def local_evidence(out, endpoints, staged):
    # Local Git reads need repository context, not unrelated credentials.
    keys = (
        "PATH", "HOME", "USERPROFILE", "SYSTEMROOT", "XDG_CONFIG_HOME", "TMPDIR", "TEMP", "TMP",
        "GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM",
        "GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_NOSYSTEM", "GIT_NO_REPLACE_OBJECTS",
    )
    env = {key: os.environ[key] for key in keys if key in os.environ}
    env.update(LC_ALL="C", GIT_NO_LAZY_FETCH="1", GIT_ALLOW_PROTOCOL="")
    run_git = partial(git, "--no-optional-locks", "-c", "core.fsmonitor=false",
                      "-c", "diff.autoRefreshIndex=false", env=env, errors="surrogateescape")
    root = None
    if run_git("rev-parse", "--is-inside-work-tree").strip() == "true":
        root = Path(run_git("rev-parse", "--show-toplevel").removesuffix("\n"))
        run_git = partial(run_git, "-C", root)

    warnings = []
    if endpoints:
        base, head = (commit(run_git, ref) for ref in endpoints)
        title = f"Local comparison: {endpoints[0]} to {endpoints[1]}"
        scope = "Exact changes between the two named commits."
        env["GIT_ATTR_SOURCE"] = head
        files, diff = tracked_diff(run_git, base, head)
    elif staged:
        base, head = commit(run_git, "HEAD"), None
        title = "Staged changes"
        scope = "HEAD to index only."
        env["GIT_ATTR_SOURCE"] = base
        files, diff = tracked_diff(run_git, "--cached", "--ita-invisible-in-index", base)
        for file in files:
            file["layer"] = "staged"
    else:
        if root is None:
            raise ValueError("--worktree requires a Git working tree.")
        base, head = commit(run_git, "HEAD"), None
        title = "Working-tree changes"
        scope = (
            "Staged (HEAD to index), unstaged (index to working tree), and nonignored untracked paths. "
            "Untracked evidence.json, summary.json, and overview.html in the report directory are excluded."
        )
        run_git, drivers = disable_clean_filters(run_git, env)
        files, diff = worktree_diff(run_git, root, out, base)
        if drivers:
            paths = b"".join(os.fsencode(f["path"]) + b"\0" for f in files if f["layer"] == "unstaged")
            attrs = run_git("check-attr", "--stdin", "-z", "filter", data=paths).split("\0")
            if not drivers.isdisjoint(attrs[2::3]):
                warnings.append("External clean filters were disabled; affected unstaged paths compare unfiltered contents.")

    check_destination(run_git, root, out, None if endpoints else base)
    if any(file["status"] == "??" for file in files):
        warnings.append("Untracked files are listed by path only; their contents are not included in the diff.")
    if re.search(r"^Binary files .* differ$", diff, re.M):
        warnings.append("Binary file contents are not included in the text diff.")
    if any(file["status"] == "U" for file in files):
        warnings.append("Unmerged paths have multiple index stages; their patches may be incomplete.")
    diff = display_local_bytes(files, diff, warnings)
    return {
        "provider": "local",
        "url": None,
        "title": os.fsencode(title).decode("utf-8", errors="backslashreplace"),
        "description": "Collected from the local Git repository.",
        "scope": scope,
        "threads": [],
        "base": base,
        "head": head,
        "files": files,
        "diff": diff,
        "warning": " ".join(warnings) or None,
    }


def write_evidence(out, evidence):
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    output = NamedTemporaryFile(mode="w", encoding="utf-8", dir=out, delete=False)
    try:
        with output:
            json.dump(evidence, output, indent=2)
        os.replace(output.name, out / "evidence.json")
    finally:
        Path(output.name).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    parser.add_argument("ref", nargs="?", help="Change URL, number, or branch")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--provider", choices=["github", "gitlab"])
    mode.add_argument("--range", dest="ranges", action="append", nargs=2, metavar=("BASE", "HEAD"),
                      help="Compare two local commits")
    mode.add_argument("--worktree", action="store_true", help="Collect staged, unstaged, and untracked changes")
    mode.add_argument("--staged", action="store_true", help="Compare HEAD to the index only")
    args = parser.parse_args()
    if args.ranges or args.worktree or args.staged:
        if args.ref is not None:
            parser.error("A local comparison cannot also specify a hosted change.")
        if args.ranges and len(args.ranges) != 1:
            parser.error("Specify --range once with one BASE and one HEAD.")
        evidence = local_evidence(args.out.resolve(), args.ranges[0] if args.ranges else None, args.staged)
    else:
        evidence = hosted_evidence(args.ref, args.provider)
    write_evidence(args.out, evidence)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(
            (
                error.stderr.decode(errors="replace")
                if isinstance(error.stderr, bytes)
                else error.stderr
            )
            or str(error)
        )
    except (ValueError, OSError, RuntimeError) as error:
        sys.exit(str(error))
