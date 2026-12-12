ARG PYTHON_VERSION
FROM pgraph-nodeserver AS nodeserver
FROM python:${PYTHON_VERSION}-slim

COPY python/runner.sh /
COPY python/line_tracer.py /
COPY --from=nodeserver /app/service /nodeserver
RUN chmod 0755 /runner.sh

ENTRYPOINT ["/nodeserver", "/runner.sh"]
