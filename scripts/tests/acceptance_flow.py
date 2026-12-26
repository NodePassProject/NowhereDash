#!/usr/bin/env python3
"""Exercise an isolated acceptance panel against its real OpenCtrl runtime."""
import argparse
import json
import os
import secrets
import time
import urllib.error
import urllib.request

parser = argparse.ArgumentParser()
parser.add_argument("--url", required=True)
parser.add_argument("--mode", choices=["local", "direct", "agent"], required=True)
parser.add_argument("--endpoint", type=int)
parser.add_argument("--port", type=int, default=32210)
parser.add_argument("--report", required=True)
args = parser.parse_args()
token = None
checks = []
last_error = None


def call(path, body=None, method=None):
    global last_error
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    request = urllib.request.Request(
        args.url.rstrip("/") + path,
        None if body is None else json.dumps(body).encode(),
        headers=headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            raw = response.read()
            return response.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as error:
        value = json.loads(error.read())
        last_error = value.get("error", "request failed")
        return error.code, value


def check(name, condition):
    if not condition:
        raise AssertionError(name + ": " + str(last_error))
    checks.append(name)
    print("PASS", name, flush=True)


password = os.environ["ACCEPTANCE_PASSWORD"]
code, auth = call("/api/auth/login", {"username": os.environ.get("ACCEPTANCE_USER", "nowhere"), "password": password})
check("login", code == 200 and bool(auth.get("token")))
token = auth["token"]
code, mode = call("/api/management")
check("deployment discovery", code == 200 and mode["mode"] == ("local" if args.mode == "local" else "fleet"))
endpoint = mode["localEndpointId"] if args.mode == "local" else args.endpoint
check("controller selected", bool(endpoint))
if args.mode == "local":
    code, status = call("/api/local/status")
    check("dedicated local overview", code == 200 and status["id"] == endpoint and "apiKey" not in status)
    for method, path in [("POST", "/api/endpoints"), ("POST", "/api/endpoints/registration-token"), ("DELETE", f"/api/endpoints/{endpoint}")]:
        code, _ = call(path, {} if method == "POST" else None, method)
        check("local restriction " + method + " " + path, code == 403)

payload = {
    "name": "Acceptance-" + args.mode + "-" + secrets.token_hex(3),
    "listenHost": "127.0.0.1", "tcpPort": str(args.port), "udpPort": "",
    "tcpFamily": "4", "udpFamily": "any", "network": "tcp",
    "sharedKey": secrets.token_hex(16), "morph": "0", "tlsMode": "1",
    "out": "direct", "dial": "auto", "restart": True, "enableLogStore": True,
}
if args.mode != "local":
    payload["endpointId"] = endpoint
code, created = call("/api/tunnels", payload)
check("create without endpoint selection" if args.mode == "local" else "create", code == 201)
tunnel = created["tunnel"]
identity = tunnel["id"]
check("controller binding", tunnel["endpointId"] == endpoint)


def detail():
    code, value = call(f"/api/tunnels/{identity}/details")
    check("instance detail", code == 200) if code != 200 else None
    return value.get("tunnel", value)


def wait_status(wanted):
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        state = detail()
        if state["status"] == wanted:
            return True
        time.sleep(0.2)
    return False


check("running status synchronized", wait_status("running"))
payload["name"] += "-edited"
payload["tcpPort"] = str(args.port + 1)
code, _ = call(f"/api/tunnels/{identity}", payload, "PUT")
check("edit", code == 200)
updated = detail()
check("edited configuration persisted", updated["name"] == payload["name"] and updated.get("tcpPort") == payload["tcpPort"])
for action, wanted in [("stop", "stopped"), ("start", "running"), ("restart", "running")]:
    code, _ = call(f"/api/tunnels/{identity}/action", {"action": action})
    check(action, code == 200 and wait_status(wanted))
code, _ = call(f"/api/endpoints/{endpoint}/stats")
check("controller statistics", code == 200)
code, _ = call(f"/api/tunnels/{identity}/metrics-trend")
check("instance metrics history", code == 200)
code, dates = call(f"/api/endpoints/{endpoint}/file-logs/dates?instanceId={updated['instanceId']}")
check("saved log dates", code == 200)
if args.mode == "local":
    rejected = dict(payload, endpointId=endpoint + 999)
    code, _ = call("/api/tunnels", rejected)
    check("foreign controller rejected", code == 400)
code, _ = call(f"/api/tunnels/{identity}", method="DELETE")
check("delete", code == 200)
code, _ = call(f"/api/tunnels/{identity}/details")
check("deleted instance absent", code == 404)

# URL import has the same implicit local binding as structured creation.
url_body = {"name": "Acceptance-URL-" + args.mode, "url": "portal://" + secrets.token_hex(16) + f"@127.0.0.1:{args.port + 2}?tls=1&morph=0"}
if args.mode != "local":
    url_body["endpointId"] = endpoint
code, imported = call("/api/tunnels/create_by_url", url_body)
check("URL import", code == 201 and imported["tunnel"]["endpointId"] == endpoint)
code, _ = call("/api/tunnels/" + str(imported["tunnel"]["id"]), method="DELETE")
check("URL import cleanup (HTTP " + str(code) + ")", code == 200)
with open(args.report, "w") as output:
    json.dump({"mode": args.mode, "passed": checks}, output, ensure_ascii=False, indent=2)
