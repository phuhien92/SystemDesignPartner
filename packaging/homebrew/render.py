#!/usr/bin/env python3
import pathlib
import re
import sys

version, arm, intel, destination = sys.argv[1:]
if not re.fullmatch(r"\d+\.\d+\.\d+", version):
    raise SystemExit("Expected a stable version without a v prefix")
if not all(re.fullmatch(r"[0-9a-f]{64}", value) for value in (arm, intel)):
    raise SystemExit("Expected two SHA-256 digests")
source = pathlib.Path(__file__).with_name("systemdesignpartner.rb").read_text()
for pattern, replacement in (
    (r'(?m)^  version "[^"]+"$', f'  version "{version}"'),
    (r'(?m)^  sha256 arm:   "[0-9a-f]{64}",$', f'  sha256 arm:   "{arm}",'),
    (r'(?m)^         intel: "[0-9a-f]{64}"$', f'         intel: "{intel}"'),
):
    source, count = re.subn(pattern, replacement, source)
    if count != 1:
        raise SystemExit("Cask template does not match the expected format")
pathlib.Path(destination).write_text(source)
