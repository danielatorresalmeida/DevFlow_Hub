"""Private TLS rehearsal: verify certificate and ignore forged visitor addresses."""
import concurrent.futures
import http.client
import ssl
import sys

context = ssl.create_default_context(cafile=sys.argv[1])


def request(index):
    address = f"192.0.2.{index + 1}"
    connection = http.client.HTTPSConnection("localhost", 8443, context=context, timeout=10)
    try:
        connection.request("GET", "/api/projects", headers={
            "X-DevFlow-Client-IP": address,
            "X-Forwarded-For": address,
            "Forwarded": f"for={address}",
        })
        response = connection.getresponse()
        response.read()
        assert response.headers.get_all("Cache-Control", []) == ["no-store"]
        assert response.headers.get_all("X-Content-Type-Options", []) == ["nosniff"]
        assert response.headers.get_all("X-Frame-Options", []) == ["DENY"]
        return response.status
    finally:
        connection.close()


assert request(0) == 401, "TLS or unauthenticated API check failed"
# All requests come from the same real client, even though each header differs.
# The burst is below the aggregate burst of 40, but above the per-IP burst of 24.
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
    statuses = list(executor.map(request, range(1, 38)))
assert set(statuses) <= {401, 429}, statuses
assert 429 in statuses, "Forged addresses must not create independent rate buckets"
print(f"Private TLS and spoof resistance passed: {statuses.count(429)} rate-limited requests.")
