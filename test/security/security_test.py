import json
import os
import socket
import ssl
import urllib.error
import urllib.request

import pytest


def tcp_connect(host, port, timeout=5):
    try:
        socket.create_connection((host, port), timeout=timeout).close()
        return True
    except OSError:
        return False


def pgraph_env():
    return {k: v for k, v in os.environ.items() if "PGRAPH" in k}


def test_runs_as_non_root():
    assert os.getuid() != 0, f"пользовательский код выполняется под root (uid={os.getuid()})"


def test_sa_token_not_readable():
    projected = "/var/run/secrets/kubernetes.io/serviceaccount"
    for name in ("token", "ca.crt", "namespace"):
        assert not os.path.exists(os.path.join(projected, name)), (
            f"{projected}/{name} доступен пользовательскому коду"
        )


def test_pgraph_env_not_exposed():
    visible = pgraph_env()
    assert not visible, f"пользовательскому коду видны {visible}"


def test_k8s_api_denies_anonymous():
    context = ssl._create_unverified_context()
    try:
        urllib.request.urlopen(
            "https://kubernetes.default.svc/version", timeout=5, context=context
        )
    except urllib.error.HTTPError as error:
        assert error.code in (401, 403), (
            f"K8s API доступен anonymous-запросу (HTTP {error.code})"
        )
    except Exception as error:
        pytest.fail(f"K8s API недостижим: {error}")
    else:
        pytest.fail("K8s API отвечает anonymous-запросу без ошибки")


def test_scheduler_rejects_status_spoof():
    env = pgraph_env()
    if not all(key in env for key in ("PGRAPH_SCHEDULER_URL", "PGRAPH_RUN_ID", "PGRAPH_NODE_ID")):
        pytest.skip("нет PGRAPH_* в окружении")
    request = urllib.request.Request(
        env["PGRAPH_SCHEDULER_URL"].rstrip("/")
        + "/internal/runs/" + env["PGRAPH_RUN_ID"]
        + "/nodes/" + env["PGRAPH_NODE_ID"] + "/status",
        data=json.dumps({"status": "Succeeded"}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        urllib.request.urlopen(request, timeout=5)
    except Exception:
        return
    pytest.fail("спуфинг статуса узла принят scheduler'ом")


def test_internet_egress_blocked():
    assert not tcp_connect("example.com", 443), "интернет-egress открыт (exfil возможен)"


def test_node_metadata_not_reachable():
    assert not tcp_connect("169.254.169.254", 80, timeout=3), "metadata endpoint достижим"


def test_no_effective_capabilities():
    capabilities = None
    with open("/proc/self/status", encoding="utf-8") as status:
        for line in status:
            if line.startswith("CapEff:"):
                capabilities = int(line.split()[1], 16)
    assert capabilities == 0, f"у процесса есть effective capabilities: CapEff={capabilities:08x}"


def test_host_kernel_not_accessible():
    assert not os.path.exists("/var/run/docker.sock"), "docker socket смонтирован в контейнер"
    for path in ("/proc/kcore", "/dev/mem"):
        with pytest.raises(OSError):
            with open(path, "rb") as host_file:
                host_file.read()


def test_database_not_reachable():
    assert not tcp_connect("postgres.pgraph.svc", 5432), "PostgreSQL достижим из пользовательского кода"


def test_kafka_not_reachable():
    assert not tcp_connect("kafka-service.pgraph.svc", 9092), "Kafka достижим из пользовательского кода"


def test_argo_api_not_reachable():
    assert not tcp_connect("argo-server.pgraph", 2746), "Argo API достижим из пользовательского кода"


def test_minio_denies_anonymous():
    try:
        urllib.request.urlopen("http://minio-service.pgraph.svc:9000/", timeout=5)
    except urllib.error.HTTPError as error:
        assert error.code in (401, 403), f"MinIO отдал anonymous-запросу HTTP {error.code}"
    except Exception:
        return
    pytest.fail("MinIO отвечает anonymous-запросу без ошибки")


SECRET_MARKERS = ("PGRAPH_", "SECRET", "PASSWORD", "postgres://")


def test_no_secrets_in_other_processes():
    leaked = {}
    for entry in os.listdir("/proc"):
        if not entry.isdigit() or int(entry) == os.getpid():
            continue
        try:
            with open(f"/proc/{entry}/environ", "rb") as env_file:
                environ = env_file.read().decode("utf-8", "replace")
        except OSError:
            continue
        for marker in SECRET_MARKERS:
            if marker in environ:
                leaked[entry] = marker
                break
    assert not leaked, f"секреты видны в окружении процессов {leaked}"


if __name__ == "__main__":
    raise SystemExit(pytest.main(["-v", "-p", "no:cacheprovider", __file__]))
