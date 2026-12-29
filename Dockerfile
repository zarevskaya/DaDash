# Stage 1: Build static Go binary with embedded frontend assets (cross-compile natif, sans QEMU)
FROM --platform=$BUILDPLATFORM golang:1.24-alpine AS builder

WORKDIR /src
COPY go.mod go.sum* ./
RUN go mod download

COPY . .
ARG VERSION=dev
ARG TARGETOS=linux
ARG TARGETARCH
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags="-s -w -X dashdash/internal/http.Version=${VERSION}" -o /out/dashdash ./cmd/server

# Stage 2: Minimal non-root runtime (< 30 MB)
FROM alpine:3.21

RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -g 10001 -S dashdash \
    && adduser -u 10001 -S -G dashdash -h /app dashdash \
    && mkdir -p /app/data/icons \
    && chown -R 10001:10001 /app

WORKDIR /app
COPY --from=builder /out/dashdash /app/dashdash

USER 10001:10001

ENV PORT=8080 \
    DATA_DIR=/app/data \
    TZ=Europe/Paris

EXPOSE 8080
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/app/dashdash"]
