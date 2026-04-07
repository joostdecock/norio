#!/usr/bin/env bash

# Run all build commands
to_build=("api" "core" "ui" "tap")
for item in "${to_build[@]}"; do
  npm run build:oci.$item dev
done

