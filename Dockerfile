FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends     libnss3 libatk1.0-0 libatk-bridge2.0-0 libx11-6 libxcomposite1 libxdamage1     libxext6 libxfixes3 libxrandr2 libgbm1 libasound2 libpangocairo-1.0-0     libcairo2 libpango-1.0-0 libgtk-3-0 libxshmfence1 fonts-liberation     && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && playwright install chromium
COPY . .
RUN useradd --create-home --uid 10001 skysource && mkdir -p /app/data && chown -R skysource:skysource /app /ms-playwright
USER skysource
EXPOSE 8000
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
