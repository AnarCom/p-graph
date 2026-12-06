FROM golang:1.26-alpine AS builder
WORKDIR /app

COPY go.mod go.sum ./
RUN go mod download

ARG SERVICE
COPY internal/ internal/
COPY cmd/${SERVICE}/ cmd/${SERVICE}/
COPY api/ api/
COPY migrations/ migrations/
RUN CGO_ENABLED=0 go build -o bin/service ./cmd/${SERVICE}

FROM alpine:3.20
WORKDIR /app

COPY --from=builder /app/bin/service /app/service
CMD ["/app/service"]
