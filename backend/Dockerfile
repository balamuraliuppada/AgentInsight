FROM python:3.14-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY requirements.txt .
RUN python -m pip install --no-cache-dir -r requirements.txt
COPY app app
COPY alembic alembic
COPY alembic.ini .
COPY scripts scripts
EXPOSE 8000
CMD ["sh", "-ec", "python -m alembic upgrade head && python -m scripts.bootstrap_admin && exec python -m uvicorn app.main:create_app --factory --host 0.0.0.0 --port 8000 --no-access-log"]
