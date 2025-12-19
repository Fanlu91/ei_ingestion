#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Fetch YouTube transcripts using youtube-transcript-api's latest features.

- Accepts a YouTube URL or raw video_id.
- Language priority via --lang (e.g., --lang zh-Hans en).
- Optional: --translate <lang_code>, --preserve-formatting.
- Optional helpers from the official docs:
  * Transcript listing (--list-transcripts) & manual/generated preference
  * Output formatters (--formatter {json,pretty,text,srt,vtt})
  * Webshare / generic proxy parameters to work around RequestBlocked/IpBlocked
- Default output: JSON with metadata + snippets [{text,start,duration}, ...].

Docs: https://pypi.org/project/youtube-transcript-api/
"""

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, Optional
from urllib.parse import urlparse, parse_qs

from youtube_transcript_api import YouTubeTranscriptApi
from youtube_transcript_api.formatters import (
    JSONFormatter,
    PrettyPrintFormatter,
    TextFormatter,
    WebVTTFormatter,
    SRTFormatter,
)
from youtube_transcript_api.proxies import (
    GenericProxyConfig,
    WebshareProxyConfig,
    ProxyConfig,
)

# Some exceptions may not exist in older versions; import defensively.
try:
    from youtube_transcript_api._errors import (
        TranscriptsDisabled,
        NoTranscriptFound,
        VideoUnavailable,
        NotTranslatable,
        TranslationLanguageNotAvailable,
        # Newer/IP-ban related in docs; guard with getattr later
        RequestBlocked,
        IpBlocked,
        AgeRestricted,
    )
except Exception:  # pragma: no cover
    from youtube_transcript_api._errors import (
        TranscriptsDisabled,
        NoTranscriptFound,
        VideoUnavailable,
    )
    RequestBlocked = type("RequestBlocked", (Exception,), {})
    IpBlocked = type("IpBlocked", (Exception,), {})
    NotTranslatable = type("NotTranslatable", (Exception,), {})
    TranslationLanguageNotAvailable = type(
        "TranslationLanguageNotAvailable", (Exception,), {}
    )
    AgeRestricted = type("AgeRestricted", (Exception,), {})

try:
    from youtube_transcript_api._errors import YouTubeRequestFailed
except Exception:  # pragma: no cover
    YouTubeRequestFailed = type("YouTubeRequestFailed", (Exception,), {})

try:  # TooManyRequests was renamed/removed in certain releases.
    from youtube_transcript_api._errors import TooManyRequests
except Exception:  # pragma: no cover
    TooManyRequests = type("TooManyRequests", (Exception,), {})

FORMATTER_FACTORIES = {
    "json": (JSONFormatter, "json"),
    "pretty": (PrettyPrintFormatter, "txt"),
    "text": (TextFormatter, "txt"),
    "srt": (SRTFormatter, "srt"),
    "vtt": (WebVTTFormatter, "vtt"),
}


def build_proxy_config(args) -> Optional[ProxyConfig]:
    """
    Create the appropriate ProxyConfig helper (if any) as described in the README.
    """
    wants_webshare = any(
        (
            args.webshare_proxy_username,
            args.webshare_proxy_password,
            args.webshare_filter_locations,
        )
    )
    if wants_webshare:
        if not args.webshare_proxy_username or not args.webshare_proxy_password:
            raise ValueError("Webshare 需要同时提供用户名与密码。")
        return WebshareProxyConfig(
            proxy_username=args.webshare_proxy_username,
            proxy_password=args.webshare_proxy_password,
            filter_ip_locations=args.webshare_filter_locations,
        )
    if args.http_proxy or args.https_proxy:
        return GenericProxyConfig(
            http_url=args.http_proxy,
            https_url=args.https_proxy,
        )
    return None


def extract_video_id(s: str) -> str:
    """
    Accept raw video_id, full watch URL, or youtu.be short URL.
    Returns the video_id or raises ValueError.
    """
    # If it looks like a bare ID (typical length 11, but don't hard-enforce)
    if "://" not in s and "/" not in s and "=" not in s:
        return s.strip()

    # Try parse URL
    u = urlparse(s)
    # watch?v=ID
    if u.netloc.endswith("youtube.com"):
        qs = parse_qs(u.query)
        if "v" in qs and qs["v"]:
            return qs["v"][0]
        # Shorts or embed formats: /shorts/ID or /embed/ID
        parts = u.path.strip("/").split("/")
        if parts and parts[0] in {"shorts", "embed"} and len(parts) > 1:
            return parts[1]
    # youtu.be/ID
    if u.netloc.endswith("youtu.be"):
        vid = u.path.strip("/")
        if vid:
            return vid

    raise ValueError(f"无法从输入解析出 video_id：{s}")


def choose_transcript(transcript_list, languages: Iterable[str], transcript_type: str):
    finder_map = {
        "any": transcript_list.find_transcript,
        "manual": transcript_list.find_manually_created_transcript,
        "generated": transcript_list.find_generated_transcript,
    }
    return finder_map[transcript_type](languages)


def find_any_translatable(transcript_list):
    for transcript in transcript_list:
        if transcript.is_translatable:
            return transcript
    return None


def main():
    ap = argparse.ArgumentParser(description="Fetch YouTube transcript and save as JSON.")
    ap.add_argument("video", help="YouTube URL 或 video_id")
    ap.add_argument(
        "-l", "--lang", nargs="+", default=["en"],
        help="语言优先级列表（例如：--lang zh-Hans en）。默认为 ['en']。"
    )
    ap.add_argument(
        "--transcript-type",
        choices=("any", "manual", "generated"),
        default="any",
        help="若仅想要手动字幕或自动字幕，可指定 manual/generated。默认 any。",
    )
    ap.add_argument(
        "--list-transcripts",
        action="store_true",
        help="仅列出所有可用字幕（含翻译信息），不拉取正文。",
    )
    ap.add_argument(
        "--translate", default=None,
        help="将已获取的字幕机器翻译成目标语言（如：de、zh-Hans）。"
    )
    ap.add_argument(
        "--preserve-formatting", action="store_true",
        help="保持 HTML 格式标记（<i>, <b> 等）。"
    )
    ap.add_argument(
        "-o", "--output", default=None,
        help="输出 JSON 路径；未指定则自动用 video_id 命名。"
    )
    ap.add_argument(
        "--formatter",
        choices=tuple(FORMATTER_FACTORIES.keys()),
        help="使用官方 formatter 额外导出字幕（json/pretty/text/srt/vtt）。默认关闭。",
    )
    ap.add_argument(
        "--formatter-output",
        help="formatter 输出路径，未设定则依据 video_id 与格式自动命名。",
    )
    ap.add_argument(
        "--formatter-indent",
        type=int,
        default=2,
        help="JSON formatter 缩进，其他格式忽略此参数。",
    )
    ap.add_argument(
        "--webshare-proxy-username",
        help="Webshare Residential Proxy 用户名（参考 README）。",
    )
    ap.add_argument(
        "--webshare-proxy-password",
        help="Webshare Residential Proxy 密码。",
    )
    ap.add_argument(
        "--webshare-filter-locations",
        nargs="+",
        help="Webshare 代理国家/地区过滤列表（如：--webshare-filter-locations us jp）。",
    )
    ap.add_argument(
        "--http-proxy",
        help="通用 HTTP 代理 URL（如：http://user:pass@host:port）。",
    )
    ap.add_argument(
        "--https-proxy",
        help="通用 HTTPS 代理 URL（如：https://user:pass@host:port）。",
    )
    args = ap.parse_args()

    try:
        video_id = extract_video_id(args.video)
    except ValueError as e:
        print(str(e), file=sys.stderr)
        sys.exit(2)

    output_path = Path(args.output or f"{video_id}.transcript.json").expanduser()

    try:
        proxy_config = build_proxy_config(args)
    except ValueError as e:
        print(f"❌ {e}", file=sys.stderr)
        sys.exit(2)

    api = YouTubeTranscriptApi(proxy_config=proxy_config)

    try:
        transcript_list = api.list(video_id)
        if args.list_transcripts:
            print(transcript_list)
            print("ℹ️ 仅列出字幕完成。如需拉取正文，请移除 --list-transcripts。")
            return

        info_messages = []
        try:
            transcript = choose_transcript(
                transcript_list, args.lang, args.transcript_type
            )
        except NoTranscriptFound as e:
            if not args.translate or args.transcript_type != "any":
                raise e
            transcript = find_any_translatable(transcript_list)
            if not transcript:
                raise e
            info_messages.append(
                "⚠️ 未找到指定语言的字幕，已退回到任意可翻译轨道。"
            )

        if args.translate:
            if not transcript.is_translatable:
                fallback_transcript = find_any_translatable(transcript_list)
                if fallback_transcript and fallback_transcript != transcript:
                    transcript = fallback_transcript
                    info_messages.append(
                        "⚠️ 当前字幕无法翻译，已退回到首个可翻译轨道。"
                    )
                else:
                    raise NotTranslatable(video_id)
            transcript = transcript.translate(args.translate)

        fetched = transcript.fetch(preserve_formatting=args.preserve_formatting)
        raw = fetched.to_raw_data()

        payload = {
            "video_id": video_id,
            "fetched_at": datetime.now(timezone.utc).isoformat(),
            "language": fetched.language,
            "language_code": fetched.language_code,
            "requested_languages": args.lang,
            "transcript_type_requested": args.transcript_type,
            "transcript_type_resolved": "generated" if fetched.is_generated else "manual",
            "is_generated": fetched.is_generated,
            "preserve_formatting": bool(args.preserve_formatting),
            "translated_to": args.translate or None,
            "snippets": raw,
            "source": "youtube-transcript-api",
            "notes": "If you deploy on cloud and hit RequestBlocked/IpBlocked, use rotating residential proxies.",
        }

        output_path.parent.mkdir(parents=True, exist_ok=True)
        with output_path.open("w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)

        print(f"✅ Saved transcript JSON -> {output_path}")

        if args.formatter:
            formatter_cls, extension = FORMATTER_FACTORIES[args.formatter]
            formatter = formatter_cls()
            formatter_kwargs = {}
            if args.formatter == "json" and args.formatter_indent is not None:
                formatter_kwargs["indent"] = args.formatter_indent
            formatter_payload = formatter.format_transcript(
                fetched, **formatter_kwargs
            )
            if args.formatter_output:
                formatter_path = Path(args.formatter_output).expanduser()
            else:
                formatter_path = (
                    output_path.with_name(f"{output_path.stem}.formatter.{extension}")
                    if args.formatter == "json"
                    else output_path.with_suffix(f".{extension}")
                )
            formatter_path.parent.mkdir(parents=True, exist_ok=True)
            with formatter_path.open("w", encoding="utf-8") as f:
                f.write(formatter_payload)
            print(f"✅ Saved {args.formatter} formatter output -> {formatter_path}")

        if info_messages:
            print("\n".join(info_messages))

    except TranscriptsDisabled:
        print("❌ 该视频禁用了字幕（TranscriptsDisabled）。网页上若无字幕，本库无法获取。", file=sys.stderr)
        sys.exit(1)
    except NoTranscriptFound:
        print("❌ 未找到任何可用字幕（NoTranscriptFound）。尝试更换 --lang 或去掉 --translate。", file=sys.stderr)
        sys.exit(1)
    except VideoUnavailable:
        print("❌ 视频不可用（VideoUnavailable）。", file=sys.stderr)
        sys.exit(1)
    except AgeRestricted:
        print("❌ 视频需要登录验证或年龄验证，目前无法抓取字幕（AgeRestricted）。", file=sys.stderr)
        sys.exit(1)
    except TooManyRequests:
        print("❌ 请求过于频繁（TooManyRequests）。稍后重试或降低并发。", file=sys.stderr)
        sys.exit(1)
    except (RequestBlocked, IpBlocked):
        print("❌ 请求被 YouTube 屏蔽（RequestBlocked/IpBlocked）。在云环境常见，建议使用轮换住宅代理。", file=sys.stderr)
        sys.exit(1)
    except NotTranslatable:
        print("❌ 该字幕轨不支持机器翻译或目标语言不可用（NotTranslatable）。", file=sys.stderr)
        sys.exit(1)
    except TranslationLanguageNotAvailable:
        print("❌ 目标翻译语言不可用（TranslationLanguageNotAvailable）。", file=sys.stderr)
        sys.exit(1)
    except YouTubeRequestFailed as e:
        print(f"❌ 请求失败（YouTubeRequestFailed）：{e}", file=sys.stderr)
        sys.exit(1)
    except Exception as e:
        print(f"❌ 未知错误：{e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
