"""Verify the read-only synth job's output and stage only matching, playable recordings."""

import argparse
import hashlib
import json
import shutil
import subprocess
from pathlib import Path

from render import VOICES, read_cues


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--actor", choices=VOICES, required=True)
    parser.add_argument("--artifact", type=Path, required=True)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    args = parser.parse_args()
    build = args.root / ".github/voicebuild"
    cues = {c["id"]: c for c in read_cues(build / "cues.json")}
    receipt = json.loads((args.artifact / "qc.json").read_text(encoding="utf-8"))
    title, _, ref_hash = VOICES[args.actor]
    if receipt["voice"] != args.actor or receipt["reference_sha256"] != ref_hash:
        raise ValueError("Artifact voice does not match the authorized source.")
    if receipt["synthesizer"]["model"] != "k2-fsa/OmniVoice":
        raise ValueError("Unexpected synthesizer.")
    audio = args.root / "public/assets/audio"
    audio.mkdir(parents=True, exist_ok=True)
    added = []
    for entry in receipt["cues"]:
        cue = cues[entry["id"]]
        if entry["source_text"] != cue["line"] or entry["gate"] != cue["gate"]:
            raise ValueError(f"{cue['id']}: different script revision.")
        if entry["failures"] or "existing_file" in entry:
            continue
        if cue["actor"] != title:
            raise ValueError("Wrong actor.")
        ext = "wav" if cue["id"] in ("03", "04") else "mp3"
        filename = f"{cue['id']}.{ext}"
        if Path(entry["file"]).as_posix() != f"passed/{filename}":
            raise ValueError("Unexpected source file.")
        source = args.artifact / "passed" / filename
        if hashlib.sha256(source.read_bytes()).hexdigest() != entry["sha256"]:
            raise ValueError(f"{filename}: bytes differ from the checked recording.")
        if cue["id"] == "04" and not entry.get("identical_pcm_prefix"):
            raise ValueError("The soundtrack comparison would not be fair.")
        metadata = subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "a:0",
                                            "-show_entries", "stream=codec_name,channels,sample_rate",
                                            "-of", "json", str(source)], text=True)
        streams = json.loads(metadata).get("streams", [])
        codec = "pcm_s16le" if ext == "wav" else "mp3"
        if len(streams) != 1 or streams[0] != {"codec_name": codec, "sample_rate": "24000", "channels": 1}:
            raise ValueError(f"{filename}: expected mono 24 kHz {codec}, got {streams}")
        subprocess.run(["ffmpeg", "-v", "error", "-xerror", "-i", str(source), "-f", "null", "-"], check=True)
        shutil.copyfile(source, audio / filename)
        added.append(filename)
    results = build / "results"
    results.mkdir(exist_ok=True)
    (results / f"{args.actor}.json").write_text(json.dumps({**receipt, "staged": added},
                                                ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{args.actor} staged: {', '.join(added) or 'none'}")


if __name__ == "__main__":
    main()
