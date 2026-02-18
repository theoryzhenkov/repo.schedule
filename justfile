default:
    @just --list

install:
    bun install

dev:
    bun --hot src/index.ts

typecheck:
    tsc --noEmit

get-token:
    bun run scripts/get-token.ts

docker-build:
    docker build -t schedule-theor-net .

docker-run: docker-build
    docker run --rm --env-file .env -p 3000:3000 schedule-theor-net
