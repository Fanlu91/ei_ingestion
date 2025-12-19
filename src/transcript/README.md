## YouTube Transcript Helpers

Two small utilities live in this folder:

1. `fetch_yt_transcript.py` – talks directly to [`youtube-transcript-api`](https://pypi.org/project/youtube-transcript-api/) to download a video’s transcript (optionally translating, formatting, or proxying the request) and saves rich JSON.
2. `merge_transcript_lines.py` – takes that JSON (or any raw snippet list) and merges subtitle fragments into reader-friendly lines.

Install dependencies once (Python ≥3.8 is already available in the environment):

```bash
pip install youtube-transcript-api
```

---

### fetch_yt_transcript.py

```
python3 fetch_yt_transcript.py VIDEO_OR_URL [options]
```


Key options:

| Option | Description |
| --- | --- |
| `-l/--lang zh-Hans en` | Language priority list (default: `en`). |
| `--transcript-type {any,manual,generated}` | Control whether to prefer official/manual or auto-generated subtitles. |
| `--list-transcripts` | Only print the transcript catalog (language, generated/manual, translation availability). |
| `--translate de` | Ask YouTube for a machine-translated track. |
| `--preserve-formatting` | Keep `<i>`, `<b>`, etc. |
| `-o/--output PATH` | JSON output path (default: `<video_id>.transcript.json`). |
| `--formatter {json,pretty,text,srt,vtt}` | Emit an additional formatter output alongside the metadata JSON. |
| `--formatter-output PATH` | Where to write the formatter result (defaults to `video_id.formatter.<ext>`). |
| `--webshare-proxy-username/--webshare-proxy-password/--webshare-filter-locations` | Configure rotating Webshare proxies directly from the README recipe. |
| `--http-proxy/--https-proxy` | Use a generic proxy instead. |

Example:

```bash
python3 fetch_yt_transcript.py https://www.youtube.com/watch?v=dQw4w9WgXcQ \
  -l en zh-Hans \
  --formatter srt \
  --translate zh-Hans
```

This writes `dQw4w9WgXcQ.transcript.json` with metadata + snippets and a sibling `dQw4w9WgXcQ.srt`.

---

### merge_transcript_lines.py

```
python3 merge_transcript_lines.py INPUT_JSON [options]
```

Loads either the JSON produced above or a bare list of snippets (`[{text,start,duration}, …]`) and merges them into lines like:

```
1.92 Joe Rogan podcast. Check it out.
3.919 The Joe Rogan Experience. Train by day. Joe Rogan podcast by night. All day.
```

Key options:

| Option | Description |
| --- | --- |
| `-o/--output PATH` | Write to a file (default: stdout). |
| `--gap-threshold 1.0` | Force a new line if the next snippet starts more than N seconds later (set `<0` to disable). |
| `--time-precision 3` | Number of decimal places when printing timestamps. |
| `--time-as-int` | Ignore decimals entirely and print integer seconds (floored). |
| `--keep-speaker-markers` | Preserve leading `>>` markers. |
| `--ignore-speaker-markers` | Treat `>>` as normal text so they don’t trigger new paragraphs. |
| `--split-on-punctuation` | (Default is *off*) break lines whenever the snippet ends with `. ! ? …`. |
| `--no-split-on-punctuation` | Explicitly keep the default long-line behavior. |

Example pipeline:

```bash
python3 fetch_yt_transcript.py dQw4w9WgXcQ -l en --output transcript.json
python3 merge_transcript_lines.py transcript.json --split-on-punctuation --time-as-int > merged.txt
```

`merged.txt` now contains sentence-level lines prefixed with integer start times.

---

Troubleshooting tips:

- If the fetcher prints `RequestBlocked`/`IpBlocked`, supply Webshare credentials or your own proxy config as documented.
- `merge_transcript_lines.py` accepts any JSON list of `{text,start,duration}` dictionaries, so you can use it with transcripts obtained elsewhere as long as the field names match. 
