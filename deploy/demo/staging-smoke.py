"""CI-only container staging smoke; never print token or credential contents."""
import json
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:8081"


def verify_response_headers(path, headers):
    if path == "/api" or path.startswith("/api/"):
        assert headers.get_all("Cache-Control", []) == ["no-store"], (
            f"Expected a single no-store policy for {path}"
        )
    assert headers.get_all("X-Content-Type-Options", []) == ["nosniff"], (
        f"Expected exactly one nosniff header for {path}"
    )
    assert headers.get_all("X-Frame-Options", []) == ["DENY"], (
        f"Expected exactly one DENY header for {path}"
    )

def request(path, method="GET", token=None, body=None, confirmation=False):
    headers = {}
    if token:
        headers["Authorization"] = "Bearer " + token
    if confirmation:
        headers["X-DevFlow-Demo"] = "1"
    if body is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(BASE + path, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=15) as response:
            verify_response_headers(path, response.headers)
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        verify_response_headers(path, error.headers)
        return error.code, error.read()

status, html = request("/login")
assert status == 200 and b"DevFlow" in html
a_status, a_json = request("/api/demo/session", "POST", confirmation=True)
b_status, b_json = request("/api/demo/session", "POST", confirmation=True)
assert a_status == b_status == 200, "Both isolated slots must be allocatable"
a, b = json.loads(a_json)["accessToken"], json.loads(b_json)["accessToken"]
assert a != b
for token in (a, b):
    status, body = request("/api/projects", token=token)
    assert status == 200 and b"Product Release" in body and b"Platform Sandbox" not in body
assert request("/api/auth/login", "POST", token=a, body=b"{}")[0] == 403
assert request("/api/tasks", "POST", token=a, body=b"x"*33000)[0] == 413
assert request("/api/demo/session/end", "POST", token=a)[0] == 204
assert request("/api/projects", token=a)[0] == 401
assert request("/api/projects", token=b)[0] == 200
assert request("/api/demo/session/end", "POST", token=b)[0] == 204
print("Container staging smoke passed: isolated allocation, restricted routes, ingress body cap, revocation, response security headers.")
