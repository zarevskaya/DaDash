PKGS := ./cmd/... ./internal/... ./web/...

.PHONY: vet test test-race build check-js

vet:
	go vet $(PKGS)

test:
	go test $(PKGS) -count=1 -cover

test-race:
	CGO_ENABLED=1 go test $(PKGS) -race -count=1

build:
	go build -trimpath -o /tmp/dashdash ./cmd/server

check-js:
	for f in web/dist/js/*.js; do node --check "$$f" || exit 1; done
