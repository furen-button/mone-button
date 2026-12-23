"""yt-comment-archiver の Parquet から、語に合うチャット・時刻付きコメント・配信情報を JSON で出す。

標準入力: {"data": <data_dir>, "pattern": <正規表現>}
"""
import json
import sys

import duckdb

req = json.load(sys.stdin)
data = req["data"]
con = duckdb.connect()


def rows(sql, params):
    cur = con.execute(sql, params)
    names = [d[0] for d in cur.description]
    return [dict(zip(names, r)) for r in cur.fetchall()]


out = {
    "videos": rows(
        """SELECT video_id AS "videoId", title, duration_sec AS duration, view_count AS "viewCount",
                  channel_title AS uploader, thumbnail_url AS thumbnail,
                  strftime(published_at AT TIME ZONE 'UTC', '%Y%m%d') AS "uploadDate",
                  strftime(actual_start_time AT TIME ZONE 'Asia/Tokyo', '%Y-%m-%dT%H:%M:%S+09:00') AS "streamStartedAt"
           FROM read_parquet(?)""",
        [f"{data}/videos/*.parquet"],
    ),
    "chat": rows(
        """SELECT video_id AS "videoId", offset_ms / 1000.0 AS t, author_channel_id AS "user", message AS text
           FROM read_parquet(?)
           WHERE offset_ms > 0 AND NOT coalesce(is_owner, false) AND regexp_matches(message, ?)
           ORDER BY 1, 2""",
        [f"{data}/live_chat/*/*.parquet", req["pattern"]],
    ),
    "comments": rows(
        r"""SELECT video_id AS "videoId", trim(line, E' \r') AS text
           FROM (SELECT video_id, unnest(string_split(text, chr(10))) AS line FROM read_parquet(?))
           WHERE regexp_matches(line, '\d{1,2}:\d{2}') AND regexp_matches(line, ?)""",
        [f"{data}/comments/*/*.parquet", req["pattern"]],
    ),
}
json.dump(out, sys.stdout, ensure_ascii=False)
