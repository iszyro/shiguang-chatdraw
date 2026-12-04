#!/usr/bin/env python3
"""Render a browser fixture via the real admin renderer, then use the live SDK transport."""
import json
import os
import re
import sys
import urllib.request
import urllib.error

base = os.environ.get("E2E_BASE_URL", "http://127.0.0.1:28080").rstrip("/")
key = os.environ.get("ADMIN_API_KEY", "")
if not key:
    raise SystemExit("Set ADMIN_API_KEY to render H5 browser fixtures")


def request(path, body=None):
    req = urllib.request.Request(
        base + "/api/admin" + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        raise SystemExit(f"Renderer HTTP {error.code}: {error.read().decode()}") from error


fields = {"id", "name", "description", "template_html", "mode", "state", "starts_at", "ends_at", "draw_at", "per_user_limit", "miss_weight", "prizes", "created_at"}
campaign = {k: v for k, v in json.load(sys.stdin).items() if k in fields}
if not campaign.get("template_html"):
    campaign["template_html"] = request("/templates/default")["html"]
html = request("/templates/preview", {"campaign": campaign, "phase": "active", "result": "won"})["html"]
pattern = r'(<script id="chatdraw-bootstrap" type="application/json">)(.*?)(</script>)'


def live_bootstrap(match):
    data = json.loads(match.group(2))
    data["options"] = {"preview": False}
    payload = json.dumps(data, ensure_ascii=False).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    return match.group(1) + payload + match.group(3)


html, replacements = re.subn(pattern, live_bootstrap, html, count=1, flags=re.DOTALL)
if replacements != 1:
    raise SystemExit("Rendered fixture is missing its SDK bootstrap")
html = html.replace('<meta http-equiv="Content-Security-Policy" content="connect-src \'none\'; form-action \'none\'">', "", 1)
sys.stdout.write(html)
