-include .env
export

.PHONY: build test test-integration dev-api dev-web migrate up down demo loadtest
build:
	cd web && pnpm install --frozen-lockfile && pnpm run build
	mkdir -p bin
	go build -buildvcs=false -trimpath -o bin/shiguang-chatdraw ./cmd/server
	go build -buildvcs=false -trimpath -o bin/loadtest ./cmd/loadtest
test:
	go test ./...
test-integration:
	@test -n "$(TEST_DATABASE_URL)" || (echo 'Set TEST_DATABASE_URL to a dedicated PostgreSQL database'; exit 1)
	CGO_ENABLED=1 go test -race ./... -count=1 -v
migrate:
	go run ./cmd/server -migrate-only
dev-api:
	go run ./cmd/server -migrate
dev-web:
	cd web && pnpm run dev
up:
	docker compose up --build -d
down:
	docker compose down
demo:
	python3 scripts/seed_demo.py
loadtest:
	go run ./cmd/loadtest -campaign "$(CAMPAIGN_ID)" -requests 1000 -concurrency 64
