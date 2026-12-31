default:
    @just --list

# Create .env and approve .envrc, after cloning
setup:
    [ -f .env ] || cp .env.example .env
    direnv allow .

install:
    bun install

dev:
    bun --hot src/index.ts

typecheck: install
    bun run typecheck

# Everything CI runs
check: typecheck
    nixfmt --check flake.nix

docker-build:
    docker build $(docker-args) -t schedule-theor-net .

docker-run: docker-build
    docker run --rm --env-file .env -p 3000:3000 schedule-theor-net
