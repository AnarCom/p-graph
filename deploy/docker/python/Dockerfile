ARG PYTHON_VERSION
FROM python:${PYTHON_VERSION}-slim

COPY runner.sh runner.py ./
RUN chmod 0755 runner.sh

ENTRYPOINT ["./runner.sh"]
