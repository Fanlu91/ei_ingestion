#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Post-process a transcript JSON (from fetch_yt_transcript.py or raw snippets)
and merge snippet fragments into sentence-level lines.

Each output line follows the format:
<start_time> - <end_time> <sentence text>

Example (默认保持较长句):
1.92 - 5.32 Joe Rogan podcast. Check it out.
3.919 - 10.214 The Joe Rogan Experience. Train by day. Joe Rogan podcast by night. All day.

为了避免单行过长，默认会在累计时长超过 20 秒后等待下一个句末标点再换行，可用参数调节或关闭。
"""

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Iterable, List, Optional, Tuple

SENTENCE_ENDINGS = set(".!?。！？？！…")
SPEAKER_MARKER_RE = re.compile(r"^(?:>>\s*)+")


def load_snippets(input_path: Path) -> List[dict]:
    """
    Load transcript snippets from a JSON file. The file can either be a list of
    snippet dictionaries or an object containing a "snippets" key.
    """
    with input_path.open("r", encoding="utf-8") as f:
        data = json.load(f)
    if isinstance(data, dict) and "snippets" in data:
        snippets = data["snippets"]
    elif isinstance(data, list):
        snippets = data
    else:
        raise ValueError("输入 JSON 需要是数组或包含 snippets 字段的对象。")
    if not isinstance(snippets, list):
        raise ValueError("snippets 字段必须是数组。")
    return snippets


def format_time(value: float, precision: int, force_int: bool = False) -> str:
    if force_int:
        if value >= 0:
            return str(int(value + 0.5))
        return str(int(value - 0.5))
    s = f"{value:.{precision}f}"
    s = s.rstrip("0").rstrip(".")
    return s or "0"


def clean_text(text: str, strip_markers: bool) -> str:
    text = text.replace("\n", " ").strip()
    if strip_markers:
        text = SPEAKER_MARKER_RE.sub("", text)
    text = re.sub(r"\s+", " ", text)
    return text.strip()


def ends_sentence(text: str) -> bool:
    stripped = text.rstrip()
    return bool(stripped) and stripped[-1] in SENTENCE_ENDINGS


def merge_snippets(
    snippets: Iterable[dict],
    gap_threshold: Optional[float],
    strip_markers: bool,
    split_on_punctuation: bool,
    respect_speaker_markers: bool,
    max_segment_duration: Optional[float],
) -> List[Tuple[float, float, str]]:
    merged: List[Tuple[float, float, str]] = []
    buffer: List[str] = []
    current_start: Optional[float] = None
    current_end: float = 0.0
    prev_end: float = -1.0
    awaiting_punctuation_split = False

    def flush_buffer() -> None:
        nonlocal buffer, current_start, current_end, awaiting_punctuation_split
        if not buffer:
            return
        start_value = current_start if current_start is not None else 0.0
        merged.append((start_value, current_end, " ".join(buffer).strip()))
        buffer = []
        current_start = None
        current_end = 0.0
        awaiting_punctuation_split = False

    for snippet in sorted(snippets, key=lambda s: s.get("start", 0.0)):
        try:
            start = float(snippet["start"])
            duration = float(snippet.get("duration") or 0.0)
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(f"无效的 snippet：{snippet}") from exc

        raw_text = str(snippet.get("text", ""))
        is_new_speaker = raw_text.lstrip().startswith(">>")
        text = clean_text(raw_text, strip_markers)
        if not text:
            prev_end = start + duration
            continue

        gap = start - prev_end if prev_end >= 0 else 0
        should_flush_for_gap = (
            buffer and gap_threshold is not None and gap > gap_threshold
        )
        should_flush_for_speaker = (
            buffer and respect_speaker_markers and is_new_speaker
        )
        if should_flush_for_gap or should_flush_for_speaker:
            flush_buffer()

        end = start + duration

        if not buffer:
            current_start = start
            current_end = end
        else:
            current_end = max(current_end, end)

        buffer.append(text)
        prev_end = end

        if (
            max_segment_duration is not None
            and current_start is not None
            and current_end - current_start >= max_segment_duration
        ):
            awaiting_punctuation_split = True

        should_flush_for_punctuation = split_on_punctuation and ends_sentence(text)
        should_flush_for_duration = (
            awaiting_punctuation_split and ends_sentence(text)
        )

        if should_flush_for_punctuation or should_flush_for_duration:
            flush_buffer()

    if buffer:
        flush_buffer()

    return merged


def parse_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(
        description="Merge transcript snippets into sentence-level lines."
    )
    ap.add_argument("input", help="输入 transcript JSON 路径。")
    ap.add_argument(
        "-o",
        "--output",
        help="输出文本路径（默认为 stdout）。",
    )
    ap.add_argument(
        "--gap-threshold",
        type=float,
        default=1.0,
        help="相邻片段开始时间间隔超过该值（秒）则强制换行；设为负数可关闭该逻辑。默认 1.0 秒。",
    )
    ap.add_argument(
        "--time-precision",
        type=int,
        default=3,
        help="起始时间显示小数位数（默认 3）。",
    )
    ap.add_argument(
        "--keep-speaker-markers",
        action="store_true",
        help="保留片段开头的 '>>' 说话人标记（默认移除）。",
    )
    ap.add_argument(
        "--ignore-speaker-markers",
        action="store_true",
        help="忽略 '>>' 说话人断点，纯粹按时间/标点合并。",
    )
    split_group = ap.add_mutually_exclusive_group()
    split_group.add_argument(
        "--split-on-punctuation",
        dest="split_on_punctuation",
        action="store_true",
        help="遇到句号/问号/感叹号时立即换行。",
    )
    split_group.add_argument(
        "--no-split-on-punctuation",
        dest="split_on_punctuation",
        action="store_false",
        help="关闭按标点拆句，只在时间间隔/说话人时换行（默认）。",
    )
    ap.set_defaults(split_on_punctuation=False)
    time_group = ap.add_mutually_exclusive_group()
    time_group.add_argument(
        "--time-as-int",
        dest="time_as_int",
        action="store_true",
        default=True,
        help="起始时间保留整数秒（默认，四舍五入）。",
    )
    time_group.add_argument(
        "--time-as-float",
        dest="time_as_int",
        action="store_false",
        help="禁用整数化，保留 --time-precision 指定的小数位。",
    )
    ap.add_argument(
        "--max-segment-duration",
        type=float,
        default=9,
        help="单行合并的最大时长（秒）。超过后将在下一个句末标点处换行，设为非正数可关闭（默认 9 秒）。",
    )
    return ap.parse_args()


def main() -> None:
    args = parse_args()
    input_path = Path(args.input).expanduser()
    gap_threshold = None if args.gap_threshold is not None and args.gap_threshold < 0 else args.gap_threshold
    max_segment_duration = (
        args.max_segment_duration
        if args.max_segment_duration is not None and args.max_segment_duration > 0
        else None
    )

    try:
        snippets = load_snippets(input_path)
        merged = merge_snippets(
            snippets,
            gap_threshold=gap_threshold,
            strip_markers=not args.keep_speaker_markers,
            split_on_punctuation=args.split_on_punctuation,
            respect_speaker_markers=not args.ignore_speaker_markers,
            max_segment_duration=max_segment_duration,
        )
    except Exception as exc:
        print(f"❌ 处理失败：{exc}", file=sys.stderr)
        sys.exit(1)

    lines = [
        "{} - {} {}".format(
            format_time(start, args.time_precision, force_int=args.time_as_int),
            format_time(end, args.time_precision, force_int=args.time_as_int),
            text,
        )
        for start, end, text in merged
    ]
    output_text = "\n".join(lines)

    if args.output:
        output_path = Path(args.output).expanduser()
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(output_text + "\n", encoding="utf-8")
    else:
        sys.stdout.write(output_text + "\n")


if __name__ == "__main__":
    main()
