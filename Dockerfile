# syntax=docker/dockerfile:1
#
# 龟画 TurtleDraw — 多阶段构建
#   1) node 构建前端静态资源 (web/dist)
#   2) go 构建后端单二进制 (纯 Go SQLite，CGO 关闭)
#   3) 精简的 alpine 运行镜像（非 root + 健康检查）
#
# 构建： docker build -t turtledraw:local .
# 运行： docker run -p 8080:8080 -v turtledraw-data:/data turtledraw:local

# ---------- 1. 前端 ----------
FROM node:24-alpine AS web
WORKDIR /src/web
# 先只拷贝依赖清单，利用层缓存
COPY web/package.json web/package-lock.json ./
RUN npm ci
# COPY web/ 会把源码拷进来（node_modules/dist 由 .dockerignore 排除，保留上一步的依赖）
COPY web/ ./
RUN npm run build

# ---------- 2. 后端 ----------
FROM golang:1.24-alpine AS server
# 可覆盖的 Go 模块代理（默认官方源；网络受限时可 --build-arg GOPROXY=https://goproxy.cn,direct）
ARG GOPROXY=https://proxy.golang.org,direct
ENV GOPROXY=${GOPROXY}
WORKDIR /src/server
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
# modernc.org/sqlite 是纯 Go 实现，CGO 关闭即可。
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/turtledraw ./cmd/turtledraw

# ---------- 3. 运行镜像 ----------
FROM alpine:3.20
# wget 用于 HEALTHCHECK；ca-certificates 便于将来扩展外部请求（当前无外链）。
RUN apk add --no-cache ca-certificates wget \
 && adduser -D -H -u 10001 -s /sbin/nologin turtle
WORKDIR /app
COPY --from=server /out/turtledraw /app/turtledraw
COPY --from=web /src/web/dist /app/web/dist

ENV ADDR=:8080 \
    DATA_DIR=/data \
    WEB_DIR=/app/web/dist

RUN mkdir -p /data && chown -R turtle:turtle /data /app
VOLUME ["/data"]
EXPOSE 8080

USER turtle
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/app/turtledraw"]
