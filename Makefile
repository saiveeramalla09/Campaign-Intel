.PHONY: dev backend frontend test

dev:
	./dev.sh

backend:
	cd backend/app && ../.venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000

frontend:
	python3 -m http.server 5500 --bind 127.0.0.1 --directory frontend

test:
	backend/.venv/bin/python backend/tests/test_api.py
