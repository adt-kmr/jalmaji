.PHONY: install train demo api web test lint docker

install:        ## Python package + API + dev tools, and web dependencies
	pip install -e ".[xgboost,api,dev]"
	cd web && npm install

train:          ## Train the chemistry model (writes models/)
	python scripts/train_water_quality.py

demo:           ## Rebuild the Cameroon pilot snapshot (writes data/cameroon/)
	python scripts/build_cameroon_demo.py

api:            ## Intelligence API on :8000
	uvicorn api.main:app --reload --port 8000

web:            ## Web app on :3000
	cd web && npm start

test:           ## All tests
	pytest -q
	cd web && npm test   # set TEST_DATABASE_URL for the database tests

lint:
	ruff check aquora api scripts tests
	cd web && npm run lint

docker:
	docker compose up --build
