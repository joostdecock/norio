#!/usr/bin/env bash
# Sounce config variables
source config/cli.sh

# Ensure artifacts folder
OUTPUT_DIR="$MORIO_GIT_ROOT/local/artifacts/client/bin"
mkdir -p $OUTPUT_DIR

# Enter client source folder
cd $MORIO_GIT_ROOT/client

echo "Building Morio client:"

# Build for Linux
echo " 1/4 Linux on amd64..."
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build \
  -a -ldflags '-s -w -extldflags "-static"' \
  -o $OUTPUT_DIR/morio.linux-amd64

echo " 2/4 Linux on arm64..."
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build \
  -a -ldflags '-s -w -extldflags "-static"' \
  -o $OUTPUT_DIR/morio.linux-arm64

# Build for MacOS (we only support arm)
echo " 3/4 MacOS on arm64..."
CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 go build \
  -a -ldflags '-s -w -extldflags "-static"' \
  -o $OUTPUT_DIR/morio.macos-arm64

# Build for Windows (no beats for windows on arm)
echo " 4/4 Windows on amd64..."
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build \
  -a -ldflags '-s -w -extldflags "-static"' \
  -o $OUTPUT_DIR/morio.windows-amd64.exe

