"""Render the approved synthetic voices for the open case and check the delivered audio."""

import argparse
import hashlib
import json
import math
import re
import shutil
import subprocess
import tempfile
import wave
from pathlib import Path


HERE = Path(__file__).resolve().parent
RATE = 24000
VOICES = {
    "egor": ("Егор", "Егор.wav", "5547304c1b32382492c08851a941145911ef8949c87bd9073f1763d933d0f3b2"),
    "inga": ("Инга", "Инга.wav", "93b1f05582e4088cab08e68c06d6feae38beaee431be14cf27d72bbad7b7ec57"),
    "narrator": ("Рассказчик", "Рассказчик_А.wav", "90e39286c0fc4caf9b397bd24c11cd816b8e3880f743ef2d6fc7fa23c4eb1e72"),
    "lev": ("Лев", "Лев.wav", "19599dc4f176bb899f3c37e74a8bea63dc7835de18cdf525665454bd6a0da4d5"),
}
VERA_HASH = "d70a8df31e9668639b6f49c09563f16efbcba7237bb551671b62bb1d86da6a5f"
SAMPLE_LINE = "Одну минуту. Я открою письмо и прочитаю первую строку."
MODEL = ("k2-fsa/OmniVoice", "3fc979d")
ASR = ("Systran/faster-whisper-small", "536b066")
ANCHORS = {
    "01": ("пожар", "десять", "девять", "егор", "вер", "синиц"),
    "02": ("убил", "одну", "дочь", "вер"),
    "03": ("девятая", "белова"), "04": ("девятая", "белова", "помогите"),
    "05": ("деньги", "взял"), "06": ("втором", "сидела", "стол"),
    "07": ("узнал", "голос", "инг"), "08": ("фотограф", "списк", "нет"),
    "09": ("узнал", "инг", "микрофон", "не видел"),
    "10": ("портрет", "раз", "заплатил"), "11": ("кадр", "лист", "архив", "ответ"),
    "12": ("список", "подписи", "первой"), "13": ("хотя бы", "завтра"),
    "14": ("титры", "версию", "премию", "эфир"), "15": ("поправку", "десятая", "синиц"),
    "16": ("не про убийство", "дочь", "бабушк"), "17": ("имя", "обвинили", "коллаж"),
    "18": ("кадра", "стол", "дубль", "дочери"), "19": ("титры", "кадр", "стола", "вер"),
    "20": ("кадр", "план", "момент"), "21": ("синиц", "вер", "проверка", "открытым"),
    "22": ("десятая", "синиц", "вер", "не согласова"),
}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_cues(path):
    cues = json.loads(path.read_text(encoding="utf-8-sig"))
    if [cue["id"] for cue in cues] != [f"{i:02}" for i in range(1, 23)]:
        raise ValueError("Expected the ordered open-case script with 22 cues.")
    if any(not cue["line"].strip() or not cue["gate"].strip() for cue in cues):
        raise ValueError("Empty dialogue or delivery rule.")
    if cues[3]["line"].split("\n\n") != [cues[2]["line"], "Помогите!"]:
        raise ValueError("Cue 04 must replay cue 03 verbatim, then add a separate cry.")
    return cues


def checked_reference(actor, ref_dir, root):
    _, local_name, expected_hash = VOICES[actor]
    candidates = [ref_dir / f"{actor}.wav", ref_dir / local_name]
    if actor == "lev":
        candidates.insert(0, root / "public/assets/lev.wav")
    for candidate in candidates:
        if candidate.is_file():
            return check_pcm(candidate, expected_hash)
    raise FileNotFoundError(f"Missing approved {actor} reference.")


def check_pcm(path, expected_hash):
    with wave.open(str(path)) as clip:
        if clip.getparams()[:3] != (1, 2, RATE) or clip.getnframes() < RATE:
            raise ValueError(f"{path.name}: expected non-empty 24 kHz mono PCM16")
    if digest(path) != expected_hash:
        raise ValueError(f"{path.name}: this is not the approved recording")
    return path


def normalize(line):
    replacements = {"9": "девять", "10": "десять", "13": "тринадцать"}
    words = re.findall(r"[а-яa-z0-9]+", line.casefold().replace("ё", "е"))
    return " ".join(replacements.get(w, w) for w in words)


def distance(expected, heard):
    row = list(range(len(heard) + 1))
    for i, x in enumerate(expected, 1):
        next_row = [i]
        for j, y in enumerate(heard, 1):
            next_row.append(min(row[j] + 1, next_row[-1] + 1, row[j - 1] + (x != y)))
        row = next_row
    return row[-1] / max(1, len(expected))


def transcribe(asr, path):
    segments, _ = asr.transcribe(str(path), language="ru", beam_size=5, temperature=0,
                                 condition_on_previous_text=False, vad_filter=False,
                                 no_speech_threshold=None)
    return " ".join(s.text.strip() for s in segments).strip()


def load_snapshot(spec):
    from huggingface_hub import HfApi, snapshot_download

    model_id, prefix = spec
    revisions = [c.commit_id for c in HfApi().list_repo_commits(model_id) if c.commit_id.startswith(prefix)]
    if len(revisions) != 1:
        raise ValueError(f"Cannot resolve {model_id} revision {prefix}")
    path = snapshot_download(model_id, revision=revisions[0])
    return path, {"model": model_id, "revision": revisions[0]}


def chunks(text):
    groups = []
    for sentence in re.split(r"(?<=[.!?])\s+", text):
        if groups and len(groups[-1]) + len(sentence) + 1 <= 155:
            groups[-1] += " " + sentence
        else:
            groups.append(sentence)
    return groups


def synthesize(model, prompt, text, seed):
    import numpy as np
    import torch

    pieces = []
    for index, chunk in enumerate(chunks(text)):
        torch.manual_seed(seed + index)
        with torch.inference_mode():
            waveforms = model.generate(text=chunk, language="Russian", voice_clone_prompt=prompt, num_step=32)
        if index:
            pieces.append(np.zeros(int(RATE * 0.27), dtype=np.float32))
        samples = np.asarray(waveforms[0], dtype=np.float32).reshape(-1)
        if not len(samples) or not np.isfinite(samples).all():
            raise ValueError("Model produced empty or non-finite samples.")
        pieces.append(samples)
    return np.concatenate(pieces)


def codec(source, destination):
    if destination.suffix == ".wav":
        shutil.copyfile(source, destination)
    else:
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(source),
                        "-map_metadata", "-1", "-ac", "1", "-ar", str(RATE), "-c:a", "libmp3lame",
                        "-b:a", "64k", str(destination)], check=True)


def assess(cue, path, asr):
    import numpy as np

    raw = subprocess.check_output(["ffmpeg", "-loglevel", "error", "-i", str(path),
                                   "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"])
    pcm = np.frombuffer(raw, dtype="<f4")
    duration = len(pcm) / RATE
    rms = math.sqrt(float(np.mean(pcm ** 2))) if len(pcm) else 0
    transcript = transcribe(asr, path)
    expected, heard = normalize(cue["line"]), normalize(transcript)
    error = distance(expected.replace(" ", ""), heard.replace(" ", ""))
    missing = [w for w in ANCHORS[cue["id"]] if w not in heard]
    words = len(expected.split())
    failures = []
    if error > (0.10 if words < 9 else 0.12):
        failures.append("transcript")
    if missing:
        failures.append("key wording")
    if not max(0.45, words / 5.2) <= duration <= max(4.5, words / 0.82):
        failures.append("duration")
    if rms < 0.008 or not len(pcm) or float(np.mean(np.abs(pcm) >= 0.999)) > 0.004:
        failures.append("silence or clipping")
    return {"id": cue["id"], "source_text": cue["line"], "gate": cue["gate"], "heard": transcript,
            "duration_seconds": round(duration, 3), "rms": round(rms, 4), "character_error": round(error, 4),
            "missing_anchors": missing, "failures": failures, "sha256": digest(path)}


def shared_prefix(a, b):
    with wave.open(str(a)) as first, wave.open(str(b)) as second:
        frames = first.getnframes()
        return (second.getnframes() > frames and first.getparams()[:3] == second.getparams()[:3]
                and first.readframes(frames) == second.readframes(frames))


def render_cue(cue, out, work_dir, asr, model, prompt, prefix_path):
    import numpy as np
    import soundfile as sf

    cue_id = cue["id"]
    ext = "wav" if cue_id in ("03", "04") else "mp3"
    records = []
    for attempt in range(3):
        seed = 240700 + int(cue_id) * 100 + attempt * 10
        line = cue["line"] if cue_id != "04" else cue["line"].split("\n\n")[1]
        samples = synthesize(model, prompt, line, seed)
        if cue_id == "04":
            prefix, rate = sf.read(prefix_path, dtype="float32")
            if rate != RATE:
                raise ValueError("Unexpected sample rate in cue 03.")
            samples = np.concatenate([prefix, np.zeros(round(RATE * 0.65), np.float32), samples])
        temp = work_dir / f"{cue_id}-{attempt}.wav"
        sf.write(temp, samples, RATE, subtype="PCM_16")
        delivery = work_dir / f"play-{cue_id}-{attempt}.{ext}"
        codec(temp, delivery)
        assessment = assess(cue, delivery, asr)
        if cue_id == "04" and not shared_prefix(prefix_path, delivery):
            raise ValueError("Cue 04 no longer contains an exact PCM copy of cue 03.")
        assessment.update({"attempt": attempt + 1, "seed": seed})
        records.append((assessment, delivery))
        if not assessment["failures"]:
            break
    best, media = min(records, key=lambda a: (len(a[0]["failures"]), len(a[0]["missing_anchors"]),
                                              a[0]["character_error"]))
    folder = out / ("review" if best["failures"] else "passed")
    folder.mkdir(exist_ok=True)
    final = folder / f"{cue_id}.{ext}"
    shutil.copyfile(media, final)
    best = {**best, "file": str(final.relative_to(out)), "attempts": len(records)}
    return best, final


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--actor", choices=VOICES, required=True)
    parser.add_argument("--ref-dir", type=Path, default=HERE / "refs")
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--out", type=Path, default=Path("voice-output"))
    parser.add_argument("--check", action="store_true", help="Verify script and approved reference identity only.")
    args = parser.parse_args()
    cues = read_cues(HERE / "cues.json")
    actor = args.actor
    ref = checked_reference(actor, args.ref_dir, args.root)
    if actor == "lev":
        vera = check_pcm(args.root / "public/assets/vera.wav", VERA_HASH)
    if args.check:
        print(f"{actor}: verified {digest(ref)}; {len(cues)} canonical cues")
        return

    import torch
    from faster_whisper import WhisperModel
    from omnivoice import OmniVoice

    torch.set_num_threads(4)
    torch.set_num_interop_threads(1)
    asr_path, asr_version = load_snapshot(ASR)
    asr = WhisperModel(asr_path, device="cpu", compute_type="int8", cpu_threads=4)
    ref_heard = transcribe(asr, ref)
    if actor == "narrator":
        prompt_text = ref_heard
        if len(normalize(prompt_text).split()) < 4:
            raise ValueError("Insufficient independent transcript for the approved narrator reference.")
    elif actor == "lev":
        prompt_text = cues[13]["line"]
    else:
        prompt_text = SAMPLE_LINE
    if actor != "narrator" and distance(normalize(prompt_text), normalize(ref_heard)) > 0.30:
        raise ValueError(f"Approved reference words differ from independent ASR: {ref_heard}")
    model_path, model_version = load_snapshot(MODEL)
    model = OmniVoice.from_pretrained(model_path, device_map="cpu", dtype=torch.float32)
    prompt = model.create_voice_clone_prompt(ref_audio=str(ref), ref_text=prompt_text)
    args.out.mkdir(parents=True, exist_ok=True)
    report = {"voice": actor, "reference_sha256": digest(ref), "reference_asr": ref_heard,
              "prompt_transcript": prompt_text, "synthesizer": model_version, "recognizer": asr_version,
              "sample_rate": RATE, "cues": []}
    report_path = args.out / "qc.json"
    with tempfile.TemporaryDirectory() as work:
        prefix_path = None
        for cue in cues:
            if cue["id"] in ("12", "14") and actor == "lev":
                existing = vera if cue["id"] == "12" else ref
                entry = {**assess(cue, existing, asr), "existing_file": existing.name}
            elif cue["actor"] == VOICES[actor][0]:
                entry, media = render_cue(cue, args.out, Path(work), asr, model, prompt, prefix_path)
                if cue["id"] == "03":
                    prefix_path = media
                if cue["id"] == "04":
                    entry["identical_pcm_prefix"] = shared_prefix(prefix_path, media)
            else:
                continue
            report["cues"].append(entry)
            report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(f"{actor} {cue['id']}: {entry['heard']} | {entry['failures']}", flush=True)
    if any(item["failures"] for item in report["cues"]):
        raise SystemExit("Some recordings require listening review. See qc.json and review/.")


if __name__ == "__main__":
    main()
