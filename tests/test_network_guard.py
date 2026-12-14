"""The tests' own network guard: no proxy variable survives, and only ports this process bound itself can be reached."""
import os
import socket

import pytest
import requests


def test_no_proxy_variable_is_left_in_the_environment():
    assert [k for k in os.environ if k.lower().endswith("_proxy")] == []


def test_a_request_to_a_real_name_raises_without_any_connect_to_an_unrecorded_port(no_real_network):
    with pytest.raises((requests.exceptions.RequestException, OSError)):   # (OSError: an unreadable CA bundle path for another user)
        requests.get("https://example.invalid/", timeout=2)
    assert [a for a in no_real_network.attempted if a not in no_real_network.refused] == []   # nothing was allowed through


def test_a_loopback_proxy_in_the_environment_is_not_reachable(monkeypatch, no_real_network):
    monkeypatch.setenv("HTTPS_PROXY", "http://127.0.0.1:36437")      # what this sandbox sets for every process
    monkeypatch.delenv("REQUESTS_CA_BUNDLE", raising=False)          # (a bundle path another user cannot read would fail first)
    monkeypatch.delenv("CURL_CA_BUNDLE", raising=False)
    monkeypatch.delenv("SSL_CERT_FILE", raising=False)
    with pytest.raises((requests.exceptions.RequestException, OSError)):   # (OSError: an unreadable CA bundle path for another user)
        requests.get("https://example.invalid/", timeout=2)
    assert ("127.0.0.1", 36437) in no_real_network.refused
    assert [a for a in no_real_network.attempted if a not in no_real_network.refused] == []


def test_a_port_bound_by_this_process_is_reachable_and_any_other_loopback_port_is_not(no_real_network):
    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    srv.listen(1)
    port = srv.getsockname()[1]
    try:
        assert port in no_real_network.bound
        socket.create_connection(("127.0.0.1", port), timeout=2).close()
        other = port + 1 if port < 65535 else port - 1
        with pytest.raises(OSError):
            socket.create_connection(("127.0.0.1", other), timeout=2)
        c = socket.socket()
        assert c.connect_ex(("127.0.0.1", 9)) != 0
        c.close()
        assert ("127.0.0.1", 9) in no_real_network.refused
    finally:
        srv.close()
