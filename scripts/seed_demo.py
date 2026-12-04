#!/usr/bin/env python3
"""Create real, opt-in sample activities through public/admin APIs. No direct DB writes."""
from http.cookies import SimpleCookie
import datetime as dt
import json
import os
import secrets
import urllib.error
import urllib.request
import time

base = os.getenv("API_URL", "http://127.0.0.1:28080")
key = os.getenv("ADMIN_API_KEY", "")
if not key:
    raise SystemExit("Set ADMIN_API_KEY first (or run make demo after copying .env.example)")


def request(path, body=None, user=None, method=None):
    headers = {"Content-Type": "application/json"}
    if user:
        login = urllib.request.Request(
            base + "/api/auth/dev-login",
            data=json.dumps({"user_id": user}).encode(),
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(login, timeout=20) as response:
                cookies = SimpleCookie()
                for value in response.headers.get_all("Set-Cookie", []):
                    cookies.load(value)
                session = cookies.get("shiguang_chatdraw_session")
                if session is None:
                    raise SystemExit("Development login did not return a session cookie")
                headers["Cookie"] = "shiguang_chatdraw_session=" + session.value
        except urllib.error.HTTPError as error:
            raise SystemExit(f"Development login failed (HTTP {error.code}); enable AUTH_DEV_LOGIN only on a test server") from error
        headers["Idempotency-Key"] = "demo-entry-1"
    else:
        headers["Authorization"] = "Bearer " + key
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(10):
        req = urllib.request.Request(base + path, data=data, headers=headers, method=method or ("POST" if data else "GET"))
        try:
            with urllib.request.urlopen(req, timeout=20) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code == 503 and attempt < 9:
                time.sleep(.1)
                continue
            raise SystemExit(f"HTTP {error.code}: {error.read().decode()}") from error

now = dt.datetime.now(dt.timezone.utc)
iso = lambda d: d.isoformat()
batch = secrets.token_hex(3)
template_html = request("/api/admin/templates/default")["html"]
for name, mode, state, count in [("冬日暖心好礼", "instant", "active", 60), ("周末幸运签", "scheduled", "active", 18), ("会员专属惊喜", "instant", "paused", 12), ("新年好运计划", "scheduled", "draft", 0)]:
    campaign = request("/api/admin/campaigns", {
        "template_html": template_html,
        "name": name, "description": "演示活动 · 真实接口数据，可自行管理",
        "mode": mode, "starts_at": iso(now - dt.timedelta(hours=1)),
        "ends_at": iso(now + dt.timedelta(days=7)),
        "draw_at": iso(now + dt.timedelta(days=7, minutes=5)) if mode == "scheduled" else None,
        "per_user_limit": 1, "miss_weight": 65 if mode == "instant" else 0,
        "prizes": [{"name": "精选礼盒", "stock": 20, "weight": 5 if mode == "instant" else 0}, {"name": "咖啡兑换券", "stock": 100, "weight": 30 if mode == "instant" else 0}]
    })
    cid = campaign["id"]
    if state != "draft":
        request(f"/api/admin/campaigns/{cid}/publish", method="POST")
        for index in range(count):
            suffix = "draw" if mode == "instant" else "entries"
            request(f"/api/v1/campaigns/{cid}/{suffix}", user=f"demo-{batch}-{cid[:4]}-{index+1:03d}", method="POST")
        if state == "paused":
            request(f"/api/admin/campaigns/{cid}/pause", method="POST")
    print(f"Created {name}: {cid} ({state})")
