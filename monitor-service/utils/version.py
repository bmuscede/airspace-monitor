"""Which code is running: read from the git checkout once, when the service starts."""
import subprocess
from typing import Any, Dict, Optional

from utils.logs import GetLogger
from utils.paths import REPO_ROOT

GIT_TIMEOUT_SECONDS = 5


def _git(*args: str, repo: str) -> Optional[str]:
    try:
        result = subprocess.run(
            # safe.directory: the service runs as root on a checkout it may not
            # own, which git otherwise refuses to read.
            ["git", "-c", f"safe.directory={repo}", "-C", repo, *args],
            capture_output=True, text=True, timeout=GIT_TIMEOUT_SECONDS,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    output = result.stdout.strip()
    return output if result.returncode == 0 and output else None


def ReadCodeVersion(repo: str = REPO_ROOT) -> Optional[Dict[str, Any]]:
    """
    {commit, branch, committed_at} for the checkout, or None when it is not a
    git checkout or git is missing. branch is None on a detached HEAD.

    Read at start-up on purpose: after POST /api/git-pull the files on disk
    are newer than what is running until the service restarts, and this
    reports what is running.
    """
    commit = _git("rev-parse", "--short", "HEAD", repo=repo)
    if commit is None:
        GetLogger("Version").warning(f"Could not read the code version from {repo}.")
        return None
    branch = _git("rev-parse", "--abbrev-ref", "HEAD", repo=repo)
    committed = _git("log", "-1", "--format=%ct", repo=repo)
    return {
        "commit": commit,
        "branch": None if branch in (None, "HEAD") else branch,
        "committed_at": float(committed) if committed and committed.isdigit() else None,
    }
