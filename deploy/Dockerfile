# Stage 1: Build React + Vite + Mantine SPA
FROM node:22-alpine AS web-builder
WORKDIR /src/web
COPY web/package.json web/package-lock.json* ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN mkdir -p /src/internal/webui/dist && npm run build

# Stage 2: Build static Pure-Go single binary (CGO_ENABLED=0)
FROM golang:1.26-bookworm AS go-builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=web-builder /src/internal/webui/dist ./internal/webui/dist
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/proxpanel ./cmd/proxpanel

# Stage 3: Production image with Proxlane CLI pre-installed
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    tzdata \
    && rm -rf /var/lib/apt/lists/*

# Pre-install Proxlane CLI at image build time so no manual download is required
RUN curl -fsSL https://proxlane.com/install.sh | sh

COPY --from=go-builder /out/proxpanel /usr/local/bin/proxpanel
COPY --chmod=0755 deploy/compose-start.sh /usr/local/bin/proxpanel-compose-start

ENV PROXPANEL_DATA_DIR=/var/lib/proxpanel
ENV PROXPANEL_LISTEN=:8080
ENV PROXPANEL_EXTERNAL_LISTEN=127.0.0.1:8081
VOLUME ["/var/lib/proxpanel"]
EXPOSE 8080

ENTRYPOINT ["/usr/local/bin/proxpanel"]
CMD ["all-in-one"]
