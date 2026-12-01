"""Check the exact Git index: this distribution contains source and configuration examples only."""
from pathlib import PurePosixPath
import re
import subprocess

files = subprocess.check_output(["git", "ls-files", "-z"]).decode().split("\0")[:-1]
text_extensions = {".md", ".py", ".ts", ".tsx", ".js", ".cjs", ".css", ".html", ".json", ".txt", ".sh", ".yml", ".yaml"}
other = {".dockerignore", ".gitignore", ".gitattributes", ".env.example", "Dockerfile", "LICENSE"}
sensitive = re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9]{24,}|\bsk-[A-Za-z0-9_-]{20,}|\bAKIA[A-Z0-9]{16}|data:(?:image|video)/[^,;\s]+;base64,[A-Za-z0-9+/]{48,}|\biVBORw0KGgo[A-Za-z0-9+/]{16,}")
bad = []
for name in files:
    path = PurePosixPath(name)
    if (path.suffix not in text_extensions and name not in other) or any(p in {"data", "dist", "uploads", "media", "backups", "node_modules", ".venv"} for p in path.parts):
        bad.append(name)
        continue
    data = subprocess.check_output(["git", "show", ":" + name])
    if b"\0" in data or sensitive.search(data):
        bad.append(name)
        continue
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        bad.append(name)
if bad:
    raise SystemExit("Review these paths before publishing: " + ", ".join(bad))
print(f"PASS: {len(files)} staged text files; no media, databases, archives or matching secrets.")

