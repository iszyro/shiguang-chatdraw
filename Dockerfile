FROM node:22-alpine AS web
WORKDIR /src/web
RUN corepack enable
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY web/ ./
RUN pnpm run build

FROM golang:1.25-alpine AS api
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 go build -buildvcs=false -trimpath -ldflags="-s -w" -o /shiguang-chatdraw ./cmd/server

FROM alpine:3.22
RUN addgroup -S shiguang-chatdraw && adduser -S shiguang-chatdraw -G shiguang-chatdraw && apk add --no-cache ca-certificates tzdata
WORKDIR /app
COPY --from=api /shiguang-chatdraw /app/shiguang-chatdraw
COPY --from=web --chown=shiguang-chatdraw:shiguang-chatdraw /src/web/dist /app/web/dist
RUN mkdir -p /app/web/dist/h5/campaigns && chown shiguang-chatdraw:shiguang-chatdraw /app/web/dist/h5/campaigns
USER shiguang-chatdraw
EXPOSE 8080
ENTRYPOINT ["/app/shiguang-chatdraw"]
CMD ["-migrate"]
