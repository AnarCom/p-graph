ARG PYTHON_VERSION
FROM python:${PYTHON_VERSION}-slim

COPY runner.sh /usr/local/bin/pgraph-python-runner
RUN chmod 0755 /usr/local/bin/pgraph-python-runner

ENTRYPOINT ["/usr/local/bin/pgraph-python-runner"]
