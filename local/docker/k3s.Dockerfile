# The image of the supervisor pod in a cluster: the engine plus Bun, so the price jobs can run
# their script in the supervisor's own container (`[prices] direct = 1`). A pod has no Docker
# daemon, so the tools image cannot be started from it. The engine image already holds git, gh,
# bash and flock.
#
#   docker build -f local/docker/k3s.Dockerfile --build-arg ENGINE=<engine image> -t <name> local/docker
ARG ENGINE=ghcr.io/hyhilman/doppelganger-supervisor:0.9.0
FROM oven/bun:1.3.0 AS bun
FROM ${ENGINE}
USER root
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
# The checkout sits on a volume another container wrote. Without this, git refuses to work in it.
RUN git config --system --add safe.directory '*'
USER node
