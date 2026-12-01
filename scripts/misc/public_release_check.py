"""Check the exact Git index: this distribution only allows source, configuration examples and approved README screenshots."""
from hashlib import sha256
from pathlib import PurePosixPath
import re
import subprocess

files = subprocess.check_output(["git", "ls-files", "-z"]).decode().split("\0")[:-1]
text_extensions = {".md", ".py", ".ts", ".tsx", ".js", ".cjs", ".css", ".html", ".json", ".txt", ".sh", ".yml", ".yaml"}
other = {".dockerignore", ".gitignore", ".gitattributes", ".env.example", "Dockerfile", "LICENSE"}
sensitive = re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9]{24,}|\bsk-[A-Za-z0-9_-]{20,}|\bAKIA[A-Z0-9]{16}|data:(?:image|video)/[^,;\s]+;base64,[A-Za-z0-9+/]{48,}|\biVBORw0KGgo[A-Za-z0-9+/]{16,}")
approved_screenshots = {
    "docs/screenshots/ai-chat.png": "77bae970b7faf79b4b232e6f50c330d11583b57312215cea3dfdb3c97c061ab9",
    "docs/screenshots/image-studio.png": "be1e1808b6776d885c69c809386fa07104233d3f09781a34f4cfd8b1c57567a8",
    "docs/screenshots/video-studio.png": "3f5bbfd8f62c2dd811771bd31c27995b4c378dff276ea4a22487ac5ecc2ed0e2",
}
bad = sorted(approved_screenshots.keys() - set(files))
for name in files:
    if name in approved_screenshots:
        data = subprocess.check_output(["git", "show", ":" + name])
        if sha256(data).hexdigest() != approved_screenshots[name]:
            bad.append(name)
        continue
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
print(f"PASS: {len(files) - len(approved_screenshots)} text files and {len(approved_screenshots)} approved screenshots; no other media, databases, archives or matching secrets.")

