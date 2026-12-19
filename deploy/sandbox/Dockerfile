FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN apt-get update && apt-get install -y --no-install-recommends \
    bash ca-certificates curl git nodejs npm python3-venv \
    && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir fastapi==0.115.12 uvicorn[standard]==0.34.0 playwright==1.52.0 \
    && playwright install --with-deps chromium
RUN useradd --create-home --uid 10001 agent \
    && mkdir -p /workspace /opt/skysource-agent \
    && chown -R agent:agent /workspace /opt/skysource-agent
COPY --chown=agent:agent server.py smoke.py /opt/skysource-agent/
USER agent
WORKDIR /workspace
ENV HOME=/workspace/.home
EXPOSE 8765
CMD ["python", "/opt/skysource-agent/server.py"]
