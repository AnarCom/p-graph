ARG PYTHON_VERSION
FROM pgraph-nodeserver AS nodeserver
FROM python:${PYTHON_VERSION}-slim

COPY python/runner.sh /
COPY python/line_tracer.py /opt/pgraph/python/sitecustomize.py
COPY python/node_io.py /
COPY --from=nodeserver /app/service /nodeserver
RUN groupadd --gid 10001 runner \
    && useradd --uid 10001 --gid 10001 --create-home runner \
    && chmod 0755 /runner.sh

USER 10001:10001
ENTRYPOINT ["/nodeserver", "/runner.sh"]
