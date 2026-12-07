.PHONY: spec-gen api-gen api docker-build minikube-start minikube-images-load helm-install test lint db-reset

spec-gen:
	npm --prefix typespec install
	npx --prefix ./typespec --no-install tsp compile ./typespec

api-gen:
	rm -f internal/api/gen/apiserver/models.gen.go internal/api/gen/apiserver/server.gen.go internal/api/gen/apiserver/client.gen.go
	go tool oapi-codegen --config api/oapi-codegen-apiserver.yaml -o internal/api/gen/apiserver/apiserver.gen.go api/openapi-apiserver.yaml
	go tool oapi-codegen --config api/oapi-codegen-scheduler.yaml -o internal/api/gen/scheduler/scheduler.gen.go api/openapi-scheduler.yaml

api: spec-gen api-gen

docker-build:
	docker build -f deploy/docker/go/Dockerfile --build-arg SERVICE=apiserver -t pgraph-apiserver .
	docker build -f deploy/docker/go/Dockerfile --build-arg SERVICE=scheduler -t pgraph-scheduler .
	docker build -f deploy/docker/go/Dockerfile --build-arg SERVICE=migrator -t pgraph-migrator .
	for version in 3.12 3.13 3.14; do docker build -f deploy/docker/python/Dockerfile --build-arg PYTHON_VERSION=$$version -t pgraph-python-runner:$$version deploy/docker/python; done

minikube-start:
	minikube start --driver=docker
	minikube addons enable ingress

minikube-images-load: docker-build
	minikube image load pgraph-apiserver
	minikube image load pgraph-scheduler
	minikube image load pgraph-migrator
	set -e; for version in 3.12 3.13 3.14; do minikube image load pgraph-python-runner:$$version; done

helm-install: minikube-start minikube-images-load
	sleep 10
	helm upgrade --install pgraph deploy/helm/pgraph -n pgraph --create-namespace

db-reset:
	kubectl scale -n pgraph statefulset postgres --replicas=0
	kubectl delete -n pgraph pvc postgres-pvc --ignore-not-found
	helm upgrade --install pgraph deploy/helm/pgraph -n pgraph

lint:
	golangci-lint run

test:
	mkdir -p coverage
	set -a; . ./.env.test; set +a; go test -v -coverpkg=./... -coverprofile=coverage/cover.out -count=1 ./...
	grep -v '\.gen\.go:' coverage/cover.out > coverage/cover.filtered.out
	go tool cover -func coverage/cover.filtered.out | tail -1
