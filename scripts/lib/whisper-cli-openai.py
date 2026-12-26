#!/usr/bin/env python3
"""whisper-cli（whisper.cpp）の引数で呼べる openai-whisper。whisper-cli の無い環境（WSL など）用。

.env.local に次の 2 行を書いて使う（どちらも絶対パス）:
  WHISPER_CLI=<リポジトリ>/scripts/lib/whisper-cli-openai.py
  WHISPER_MODEL_PATH=<ホーム>/.cache/whisper/large-v3-turbo.pt

このリポジトリが使う引数だけを受ける。知らない引数はエラーにする。
"""
import argparse
import json
import os
import shutil
import sys


def use_whisper_python():
    """whisper コマンド（uv tool install openai-whisper）と同じ Python で動かし直す。"""
    command = shutil.which("whisper") or os.path.expanduser("~/.local/bin/whisper")
    try:
        with open(command, encoding="utf8") as f:
            line = f.readline()
    except (OSError, UnicodeDecodeError):
        line = ""
    python = line[2:].strip()
    if not line.startswith("#!") or not os.path.isfile(python):
        sys.exit("openai-whisper の whisper コマンドが見つかりません（uv tool install openai-whisper）")
    if os.environ.get("WHISPER_CLI_OPENAI") == python:
        sys.exit(f"{python} で openai-whisper を読み込めません")
    os.environ["WHISPER_CLI_OPENAI"] = python
    os.execv(python, [python, os.path.abspath(__file__), *sys.argv[1:]])


def parse_args():
    p = argparse.ArgumentParser(allow_abbrev=False)
    p.add_argument("-m", dest="model", required=True, help="openai-whisper のモデル（.pt）")
    p.add_argument("-l", dest="language", default="ja")
    p.add_argument("-f", dest="files", action="append", required=True)
    p.add_argument("-of", dest="prefix", help="出力の名前（拡張子なし）。無ければ <入力>.txt / .json")
    p.add_argument("-mc", dest="max_context", type=int, default=-1, help="0 なら前の文を引き継がない")
    p.add_argument("-otxt", action="store_true")
    p.add_argument("-ojf", action="store_true")
    p.add_argument("-ng", dest="cpu", action="store_true", help="GPU を使わない")
    p.add_argument("-nt", action="store_true", help="無視する")
    p.add_argument("-np", action="store_true", help="無視する")
    args = p.parse_args()
    if args.prefix and len(args.files) > 1:
        p.error("-of は入力が 1 つのときだけ使えます")
    if not args.model.endswith(".pt"):
        p.error("openai-whisper のモデルは .pt です（ggml-*.bin は whisper.cpp 用）")
    return args


def offsets(start, end):
    return {"from": round(start * 1000), "to": round(end * 1000)}


def to_cpp_json(result):
    """whisper.cpp の -ojf のうち、このリポジトリが読む項目だけ。トークンは語で代用する。"""
    return {
        "result": {"language": result["language"]},
        "transcription": [
            {
                "offsets": offsets(s["start"], s["end"]),
                "text": s["text"],
                "tokens": [{"text": w["word"], "offsets": offsets(w["start"], w["end"])} for w in s.get("words", [])],
            }
            for s in result["segments"]
        ],
    }


def main():
    args = parse_args()
    try:
        import whisper
    except ImportError:
        use_whisper_python()
    model = whisper.load_model(args.model, device="cpu" if args.cpu else None)
    # パスで読むと語の時刻に使う層が既定のままになるので、名前の分かるモデルは公式の設定にする。
    heads = whisper._ALIGNMENT_HEADS.get(os.path.basename(args.model)[: -len(".pt")])
    if heads:
        model.set_alignment_heads(heads)
    for file in args.files:
        # 語の時刻は JSON のときだけ要る（計算に時間がかかる）。無音の幻聴を飛ばす設定は語の時刻が前提。
        words = {"word_timestamps": True, "hallucination_silence_threshold": 2} if args.ojf else {}
        result = model.transcribe(
            file, language=args.language, **words,
            condition_on_previous_text=args.max_context != 0, fp16=model.device.type == "cuda", verbose=None,
        )
        prefix = args.prefix or file
        if args.otxt:
            with open(f"{prefix}.txt", "w", encoding="utf8") as f:
                f.writelines(f"{s['text'].strip()}\n" for s in result["segments"])
        if args.ojf:
            with open(f"{prefix}.json", "w", encoding="utf8") as f:
                json.dump(to_cpp_json(result), f, ensure_ascii=False)


if __name__ == "__main__":
    main()
